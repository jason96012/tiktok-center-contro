import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataRoot } from './paths.js';
import { PearPlayerAdapter } from './pear-player.js';
import { logger } from './logger.js';

export const PEAR_PINNED_VERSION = '3.12.1';
export const PEAR_DOWNLOAD_URL =
  'https://github.com/pear-devs/pear-desktop/releases/download/v3.12.1/youtube-music-3.12.1-x64.nsis.7z';

export function pearCacheDir(): string {
  return path.join(dataRoot(), 'pear-desktop');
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
}

export const pearManager = new PearProcessManager();
