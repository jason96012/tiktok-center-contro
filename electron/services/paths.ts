import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/**
 * 資料目錄解析：Electron 內使用 userData，無頭模式（測試 / 開發）使用
 * ~/.tiktok-live-assistant，確保同一份程式在兩種模式都能運作。
 */

let cachedRoot: string | null = null;

export function setDataRoot(root: string): void {
  cachedRoot = root;
  ensureDirs();
}

export function dataRoot(): string {
  if (cachedRoot) return cachedRoot;
  const envRoot = process.env.TLA_DATA_DIR;
  if (envRoot) {
    cachedRoot = path.resolve(envRoot);
  } else if (process.env.TLA_HEADLESS === '1') {
    cachedRoot = path.join(os.homedir(), '.tiktok-live-assistant');
  } else {
    // Electron 會在 main.ts 呼叫 setDataRoot(app.getPath('userData'))
    cachedRoot = path.join(os.homedir(), '.tiktok-live-assistant');
  }
  return cachedRoot;
}

export function ensureDirs(): void {
  for (const dir of [
    dataRoot(),
    assetsDir(),
    logsDir(),
    backupsDir(),
    runtimeDir(),
    cacheDir()
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export const settingsFile = (): string => path.join(dataRoot(), 'settings.json');
export const secretsFile = (): string => path.join(dataRoot(), 'secrets.bin');
export const queueFile = (): string => path.join(dataRoot(), 'queue.json');
export const assetsIndexFile = (): string => path.join(dataRoot(), 'assets.json');
export const assetsDir = (): string => path.join(dataRoot(), 'assets');
export const logsDir = (): string => path.join(dataRoot(), 'logs');
export const backupsDir = (): string => path.join(dataRoot(), 'backups');
export const runtimeDir = (): string => path.join(dataRoot(), 'runtime');
export const cacheDir = (): string => path.join(dataRoot(), 'cache');
export const sessionFile = (): string => path.join(dataRoot(), 'runtime', 'session.json');
export const diagnosticsFile = (): string => path.join(runtimeDir(), 'last-diagnostics.txt');
export const overlayTokenFile = (): string => path.join(dataRoot(), 'overlay-token.txt');
