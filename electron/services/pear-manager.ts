import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataRoot } from './paths.js';
import { PearPlayerAdapter } from './pear-player.js';
import { logger } from './logger.js';

export const PEAR_PINNED_VERSION = '3.12.1';
export const PEAR_DOWNLOAD_URL =
  'https://github.com/pear-devs/pear-desktop/releases/download/v3.12.1/youtube-music-3.12.1-x64.nsis.7z';

export interface PearDownloadState {
  phase: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'ready' | 'error';
  percent: number;
  bytesReceived: number;
  totalBytes: number;
  version: string;
  error?: string;
}

export function pearCacheDir(): string {
  return path.join(dataRoot(), 'pear-desktop');
}

export function ensurePearApiServerConfig(): string | undefined {
  const appData = process.env.APPDATA || path.join(process.env.HOME || process.cwd(), '.config');
  const cfgDir = path.join(appData, 'YouTube Music');
  const cfgFile = path.join(cfgDir, 'config.json');
  const tokenFile = path.join(dataRoot(), 'pear-api-token.json');
  let token = '';
  try {
    if (fs.existsSync(tokenFile)) {
      const saved = JSON.parse(fs.readFileSync(tokenFile, 'utf8')) as { token?: string };
      if (typeof saved.token === 'string' && saved.token.length >= 16) token = saved.token;
    }
    if (!token) {
      token = crypto.randomBytes(24).toString('hex');
      fs.mkdirSync(dataRoot(), { recursive: true });
      fs.writeFileSync(tokenFile, JSON.stringify({ token, createdAt: Date.now() }, null, 2), 'utf8');
    }
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(cfgFile)) {
      existing = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as Record<string, unknown>;
    }
    const plugins = (existing.plugins && typeof existing.plugins === 'object' ? existing.plugins : {}) as Record<string, unknown>;
    const apiPlugin = (plugins['api-server'] && typeof plugins['api-server'] === 'object' ? plugins['api-server'] : {}) as Record<string, unknown>;
    plugins['api-server'] = {
      ...apiPlugin,
      enabled: true,
      hostname: '127.0.0.1',
      port: 26538,
      authStrategy: 'AUTH_AT_FIRST',
      secret: token
    };
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(cfgFile, JSON.stringify({ ...existing, plugins }, null, 2), 'utf8');
    return token;
  } catch (err) {
    logger.warn('pear', `自動寫入 Pear Desktop API 設定失敗：${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

/**
 * Pear Desktop（MIT）程序生命週期管理器
 * 負責：
 *  - 自動尋找隨包附帶的 Pear Desktop Windows 執行檔
 *  - 自動啟動並等待本機 127.0.0.1 API 就緒
 *  - 定期健康檢查與異常重啟（含重試上限，避免無限迴圈）
 *  - 主程式退出時安全關閉子程序
 */

export interface PearManagerStatus {
  available: boolean;
  running: boolean;
  connected: boolean;
  executablePath: string | null;
  restarts: number;
  lastError?: string;
}

const MAX_RESTARTS = 3;
const HEALTH_INTERVAL_MS = 10_000;

export class PearProcessManager {
  readonly adapter: PearPlayerAdapter;
  private child: ChildProcess | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private restarts = 0;
  private connected = false;
  private lastError?: string;
  private stopping = false;
  private downloadAbort: AbortController | null = null;
  private downloadState: PearDownloadState = {
    phase: 'idle',
    percent: 0,
    bytesReceived: 0,
    totalBytes: 0,
    version: PEAR_PINNED_VERSION
  };

  getDownloadState(): PearDownloadState {
    return { ...this.downloadState };
  }

  cancelDownload(): void {
    this.downloadAbort?.abort();
    this.downloadAbort = null;
    if (this.downloadState.phase === 'downloading') {
      this.downloadState = { ...this.downloadState, phase: 'idle', error: '已取消下載' };
    }
  }

  async ensureInstalled(): Promise<{ ok: boolean; skipped?: boolean; sha256?: string; error?: string }> {
    const dir = pearCacheDir();
    const metaPath = path.join(dir, 'meta.json');
    if (this.resolveExecutable() && fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { version?: string; sha256?: string };
        if (meta.version === PEAR_PINNED_VERSION) {
          this.downloadState = { ...this.downloadState, phase: 'ready', percent: 100 };
          return { ok: true, skipped: true, sha256: meta.sha256 };
        }
      } catch {
        // meta corrupt -> re-download
      }
    }
    fs.mkdirSync(dir, { recursive: true });
    const archivePath = path.join(dir, `pear-desktop-${PEAR_PINNED_VERSION}.nsis.7z`);
    this.downloadAbort = new AbortController();
    this.downloadState = { phase: 'downloading', percent: 0, bytesReceived: 0, totalBytes: 0, version: PEAR_PINNED_VERSION };
    try {
      const res = await fetch(PEAR_DOWNLOAD_URL, { signal: this.downloadAbort.signal });
      if (!res.ok) throw new Error(`下載失敗（HTTP ${res.status}）`);
      const total = Number(res.headers.get('content-length') ?? 0);
      this.downloadState.totalBytes = total;
      const chunks: Buffer[] = [];
      let received = 0;
      const reader = res.body?.getReader();
      if (!reader) throw new Error('回應串流不可用');
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        chunks.push(buf);
        received += buf.length;
        this.downloadState.bytesReceived = received;
        this.downloadState.percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
      }
      const data = Buffer.concat(chunks);
      this.downloadState.phase = 'verifying';
      if (data.length < 1024 * 1024) throw new Error('下載檔案過小，可能已損毀');
      const sha256 = crypto.createHash('sha256').update(data).digest('hex');
      fs.writeFileSync(archivePath, data);
      this.downloadState.phase = 'extracting';
      try {
        execFileSync('7z', ['x', archivePath, `-o${dir}`, '-y'], { stdio: 'ignore' });
      } catch {
        execFileSync('tar', ['-xf', archivePath, '-C', dir], { stdio: 'ignore' });
      }
      if (!this.resolveExecutable()) {
        throw new Error('解壓縮後找不到 Pear Desktop 執行檔');
      }
      fs.writeFileSync(metaPath, JSON.stringify({ version: PEAR_PINNED_VERSION, sha256, downloadedAt: Date.now() }, null, 2));
      this.downloadState = { ...this.downloadState, phase: 'ready', percent: 100 };
      return { ok: true, skipped: false, sha256 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.downloadState = { ...this.downloadState, phase: 'error', error: msg };
      logger.warn('pear', `自動下載 Pear Desktop 失敗：${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.downloadAbort = null;
    }
  }

  constructor(baseUrl = 'http://127.0.0.1:26538', token?: string) {
    this.adapter = new PearPlayerAdapter({ baseUrl, token });
  }

  resolveExecutable(): string | null {
    const cacheDir = pearCacheDir();
    const candidates = [
      process.env.TLA_PEAR_EXE,
      path.join(cacheDir, 'YouTube Music.exe'),
      path.join(cacheDir, 'Pear Desktop.exe'),
      path.join(process.resourcesPath ?? '', 'pear-desktop', 'YouTube Music.exe'),
      path.join(process.resourcesPath ?? '', 'pear-desktop', 'Pear Desktop.exe'),
      path.join(process.cwd(), 'resources', 'pear-desktop', 'YouTube Music.exe'),
      path.join(process.cwd(), 'resources', 'pear-desktop', 'Pear Desktop.exe')
    ].filter((p): p is string => Boolean(p));
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  status(): PearManagerStatus {
    const exe = this.resolveExecutable();
    return {
      available: Boolean(exe),
      running: Boolean(this.child && this.child.exitCode === null),
      connected: this.connected,
      executablePath: exe,
      restarts: this.restarts,
      lastError: this.lastError
    };
  }

  async start(): Promise<boolean> {
    this.stopping = false;
    ensurePearApiServerConfig();
    const state = await this.adapter.getState();
    if (state.connected) {
      this.connected = true;
      this.startHealthCheck();
      return true;
    }
    const exe = this.resolveExecutable();
    if (!exe) {
      this.lastError = '找不到隨包附帶的 Pear Desktop 執行檔';
      return false;
    }
    try {
      this.child = spawn(exe, [], { stdio: 'ignore', windowsHide: false });
      this.child.once('exit', (code) => {
        this.child = null;
        this.connected = false;
        if (!this.stopping && this.restarts < MAX_RESTARTS) {
          this.restarts += 1;
          logger.warn('pear', `Pear Desktop 意外結束（code=${code}），正在第 ${this.restarts} 次重啟`);
          setTimeout(() => void this.start(), 2000);
        }
      });
      this.startHealthCheck();
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      logger.error('pear', `無法啟動 Pear Desktop：${this.lastError}`);
      return false;
    }
  }

  private startHealthCheck(): void {
    if (this.healthTimer) return;
    this.healthTimer = setInterval(() => {
      if (this.stopping) return;
      void this.adapter.getState().then((s) => {
        this.connected = s.connected;
        if (!s.connected && s.error) this.lastError = s.error;
      });
    }, HEALTH_INTERVAL_MS);
  }

  stop(): void {
    this.stopping = true;
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    if (this.child && this.child.exitCode === null) {
      this.child.kill('SIGTERM');
    }
    this.child = null;
    this.connected = false;
  }

  /** 一鍵修復 Pear Desktop：重建 API 設定、重設異常狀態並嘗試重新啟動 */
  async repair(): Promise<{ ok: boolean; status: PearManagerStatus; message: string }> {
    this.stop();
    this.restarts = 0;
    this.lastError = undefined;
    ensurePearApiServerConfig();
    if (!this.resolveExecutable()) {
      const dl = await this.ensureInstalled();
      if (!dl.ok) {
        return { ok: false, status: this.status(), message: `自動下載失敗：${dl.error ?? '未知錯誤'}` };
      }
    }
    const started = await this.start();
    return {
      ok: started,
      status: this.status(),
      message: started ? '已完成修復並重新啟動 Pear Desktop' : (this.lastError ?? '無法啟動 Pear Desktop')
    };
  }
}

export const pearManager = new PearProcessManager();
