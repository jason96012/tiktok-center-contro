import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { extractPearArchive, installInventory, PEAR_ARCHIVE_BYTES, PEAR_ARCHIVE_SHA256, PEAR_EXECUTABLE } from './pear-install.js';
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

function pearProfileDir(): string {
  return path.join(dataRoot(), 'pear-profile', 'YouTube Music');
}

export function ensurePearApiServerConfig(videoId?: string): string | undefined {
  const cfgDir = pearProfileDir();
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
    for (const plugin of ['adblocker', 'do-not-track', 'sponsorblock', 'downloader']) {
      plugins[plugin] = { enabled: false };
    }
    plugins['api-server'] = {
      ...apiPlugin,
      enabled: true,
      hostname: '127.0.0.1',
      port: 26538,
      authStrategy: 'AUTH_AT_FIRST',
      secret: token,
      authorizedClients: ['tiktok-live-assistant'],
      useHttps: false
    };
    fs.mkdirSync(cfgDir, { recursive: true });
    const url = videoId ? `https://music.youtube.com/watch?v=${videoId}` : 'https://music.youtube.com/';
    fs.writeFileSync(cfgFile, JSON.stringify({
      ...existing, url,
      options: { ...(existing.options as object), resumeOnStart: Boolean(videoId), autoUpdates: false },
      plugins
    }, null, 2), 'utf8');
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const payload = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ id: 'tiktok-live-assistant', iat: Math.floor(Date.now() / 1000) })}`;
    return `${payload}.${crypto.createHmac('sha256', token).update(payload).digest('base64url')}`;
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

  private installation?: Promise<{ ok: boolean; skipped?: boolean; sha256?: string; error?: string }>;
  private verifiedExecutable: string | null = null;

  ensureInstalled(): Promise<{ ok: boolean; skipped?: boolean; sha256?: string; error?: string }> {
    return this.installation ??= this.install().finally(() => { this.installation = undefined; });
  }

  private async install(): Promise<{ ok: boolean; skipped?: boolean; sha256?: string; error?: string }> {
    if (process.platform !== 'win32' || process.arch !== 'x64') {
      return { ok: false, error: '自動安裝 Pear Desktop 需要 Windows x64' };
    }
    this.verifiedExecutable = null;
    const root = pearCacheDir();
    const target = path.join(root, PEAR_PINNED_VERSION);
    const executable = path.join(target, 'app', PEAR_EXECUTABLE);
    const controller = new AbortController();
    this.downloadAbort = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
    let staging: string | undefined;
    try {
      try {
        const metadata = JSON.parse(await fsp.readFile(path.join(target, 'meta.json'), 'utf8'));
        const actual = await installInventory(path.join(target, 'app'));
        if (metadata.sha256 === PEAR_ARCHIVE_SHA256 && actual[PEAR_EXECUTABLE] &&
          Object.keys(actual).length === Object.keys(metadata.files).length &&
          Object.entries(actual).every(([file, hash]) => metadata.files[file] === hash)) {
          this.verifiedExecutable = executable;
          this.downloadState = { ...this.downloadState, phase: 'ready', percent: 100, error: undefined };
          return { ok: true, skipped: true, sha256: PEAR_ARCHIVE_SHA256 };
        }
      } catch {
        // Missing or damaged cache is rebuilt in a separate directory.
      }
      await fsp.mkdir(root, { recursive: true });
      staging = await fsp.mkdtemp(path.join(root, 'install-'));
      const archive = path.join(staging, 'player.7z');
      this.downloadState = { phase: 'downloading', percent: 0, bytesReceived: 0, totalBytes: PEAR_ARCHIVE_BYTES, version: PEAR_PINNED_VERSION };
      const res = await fetch(PEAR_DOWNLOAD_URL, { signal });
      if (!res.ok || !res.body) throw new Error(`下載失敗（HTTP ${res.status}）`);
      const hash = crypto.createHash('sha256');
      let size = 0;
      const output = await fsp.open(archive, 'wx');
      try {
        for await (const data of res.body as unknown as AsyncIterable<Uint8Array>) {
          size += data.length;
          if (size > PEAR_ARCHIVE_BYTES) throw new Error('Pear 安裝檔大小超出預期');
          hash.update(data);
          await output.writeFile(data);
          this.downloadState.bytesReceived = size;
          this.downloadState.percent = Math.min(99, Math.floor(size * 100 / PEAR_ARCHIVE_BYTES));
        }
      } finally {
        await output.close();
      }
      this.downloadState.phase = 'verifying';
      if (size !== PEAR_ARCHIVE_BYTES || hash.digest('hex') !== PEAR_ARCHIVE_SHA256) {
        throw new Error('Pear 安裝檔大小或 SHA256 驗證失敗');
      }
      signal.throwIfAborted();
      this.downloadState.phase = 'extracting';
      const destination = path.join(staging, 'app');
      await extractPearArchive(archive, destination, signal);
      const files = await installInventory(destination);
      if (!files[PEAR_EXECUTABLE] || !files[path.join('resources', 'app.asar')]) {
        throw new Error('Pear Desktop 安裝檔案不完整');
      }
      signal.throwIfAborted();
      await fsp.unlink(archive);
      await fsp.writeFile(path.join(staging, 'meta.json'), JSON.stringify({ sha256: PEAR_ARCHIVE_SHA256, files }));
      await fsp.rm(target, { recursive: true, force: true });
      await fsp.rename(staging, target);
      this.verifiedExecutable = executable;
      this.downloadState = { ...this.downloadState, phase: 'ready', percent: 100 };
      return { ok: true, sha256: PEAR_ARCHIVE_SHA256 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.downloadState = { ...this.downloadState, phase: controller.signal.aborted ? 'idle' : 'error', error: msg };
      logger.warn('pear', `自動安裝 Pear Desktop 失敗：${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.downloadAbort = null;
      if (staging) await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  }

  constructor(baseUrl = 'http://127.0.0.1:26538', token?: string) {
    this.adapter = new PearPlayerAdapter({ baseUrl, token });
  }

  resolveExecutable(): string | null {
    const candidates = [process.env.TLA_PEAR_EXE, this.verifiedExecutable]
      .filter((p): p is string => Boolean(p));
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

  private startup?: Promise<boolean>;

  start(videoId?: string): Promise<boolean> {
    this.stopping = false;
    return this.startup ??= this.launch(videoId).finally(() => { this.startup = undefined; });
  }

  private async launch(videoId?: string): Promise<boolean> {
    if (!process.env.TLA_PEAR_EXE && (process.platform !== 'win32' || !process.versions.electron)) return false;
    const credential = ensurePearApiServerConfig(videoId);
    if (!credential) {
      this.lastError = '無法建立 Pear Desktop API 授權';
      return false;
    }
    this.adapter.setToken(credential);
    const state = await this.adapter.getState();
    if (this.stopping) return false;
    if (state.connected) {
      this.connected = true;
      this.startHealthCheck();
      return true;
    }
    if (this.child && this.child.exitCode === null) return false;
    if (!this.resolveExecutable()) {
      const result = await this.ensureInstalled();
      if (!result.ok) this.lastError = result.error;
    }
    const exe = this.resolveExecutable();
    if (!exe || this.stopping) return false;
    try {
      const child = spawn(exe, [`--user-data-dir=${pearProfileDir()}`], {
        stdio: 'ignore', windowsHide: true
      });
      this.child = child;
      child.once('error', (error) => {
        if (this.child !== child) return;
        this.child = null;
        this.connected = false;
        this.lastError = error.message;
      });
      child.once('exit', (code) => {
        if (this.child !== child) return;
        this.child = null;
        this.connected = false;
        if (!this.stopping && this.restarts < MAX_RESTARTS) {
          this.restarts += 1;
          logger.warn('pear', `Pear Desktop 意外結束（code=${code}），正在第 ${this.restarts} 次重啟`);
          setTimeout(() => { if (!this.stopping) void this.start(); }, 2000);
        }
      });
      for (let attempt = 0; attempt < 30 && !this.stopping && this.child === child; attempt++) {
        const state = await this.adapter.getState();
        if (state.connected && !this.stopping && this.child === child) {
          this.connected = true;
          this.lastError = undefined;
          this.startHealthCheck();
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      this.lastError ??= 'Pear Desktop 未在期限內完成 API 連線';
      this.startHealthCheck();
      return false;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      logger.error('pear', `無法啟動 Pear Desktop：${this.lastError}`);
      return false;
    }
  }

  async openVideo(videoId: string, signal: AbortSignal): Promise<boolean> {
    if (!/^[\w-]{11}$/.test(videoId) || signal.aborted || !this.child) return false;
    if (!await this.stopAndWait()) return false;
    if (signal.aborted) return false;
    const cancel = () => this.stop();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      return await this.start(videoId);
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  private async stopAndWait(): Promise<boolean> {
    const child = this.child;
    const startup = this.startup;
    const exited = !child || child.exitCode !== null ? Promise.resolve(true) : new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        child.off('exit', onExit);
        resolve(false);
      }, 3000);
      function onExit() {
        clearTimeout(timer);
        resolve(true);
      }
      child.once('exit', onExit);
    });
    this.stop();
    const closed = await exited;
    await startup;
    return closed;
  }

  private startHealthCheck(): void {
    if (this.healthTimer) return;
    this.healthTimer = setInterval(() => {
      if (this.stopping) return;
      void this.adapter.getState().then((s) => {
        if (this.stopping) return;
        this.connected = s.connected;
        if (s.connected) this.lastError = undefined;
        if (!s.connected && s.error) this.lastError = s.error;
      });
    }, HEALTH_INTERVAL_MS);
  }

  stop(): void {
    this.stopping = true;
    this.cancelDownload();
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
    if (!await this.stopAndWait()) {
      return { ok: false, status: this.status(), message: '等待舊播放器結束逾時，請稍後再試' };
    }
    this.restarts = 0;
    this.lastError = undefined;
    this.verifiedExecutable = null;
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
