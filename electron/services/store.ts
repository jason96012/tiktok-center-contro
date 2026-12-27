import fs from 'node:fs';
import path from 'node:path';
import { backupsDir } from './paths.js';
import { logger } from './logger.js';

/**
 * 原子化 JSON 儲存
 * 選擇 JSON 而非 SQLite 的理由：
 *  1) 避免 better-sqlite3 之類原生模組在 Windows 各版本 / Electron ABI 重新編譯失敗，
 *     這是零技術門檻使用者最容易卡住的環節；
 *  2) 資料量小（設定、VIP、黑名單、佇列、歷史），全部可讀、可直接備份與回滾；
 *  3) 寫入採 tmp + fsync + rename 的原子替換，並保留多份時間戳備份，
 *     損壞時自動回退，可靠性不遜於單檔資料庫。
 */

const MAX_BACKUPS = 20;

export interface ReadResult<T> {
  value: T;
  recovered: boolean;
  source: 'primary' | 'backup' | 'default';
}

function rotateBackup(file: string): void {
  try {
    if (!fs.existsSync(file)) return;
    fs.mkdirSync(backupsDir(), { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(backupsDir(), `${path.basename(file, '.json')}-${stamp}.json`);
    fs.copyFileSync(file, target);
    const all = fs
      .readdirSync(backupsDir())
      .filter((f) => f.startsWith(`${path.basename(file, '.json')}-`))
      .sort();
    while (all.length > MAX_BACKUPS) {
      const oldest = all.shift();
      if (oldest) fs.rmSync(path.join(backupsDir(), oldest), { force: true });
    }
  } catch (err) {
    logger.warn('store', `備份失敗（不影響主流程）：${String(err)}`);
  }
}

/**
 * 故障注入（僅供自動測試使用）
 *
 * 為什麼需要：磁碟空間不足（ENOSPC）無法在一般環境重現，
 * 但這是「資料完整性」最關鍵的情境之一。這裡提供可控的失敗注入，
 * 讓測試能驗證「寫入失敗時舊資料仍然完好」（正式執行時永遠是 null）。
 */
let injectedFault: { kind: 'enospc'; remaining: number } | null = null;

export function injectStoreFault(kind: 'enospc', times = 1): void {
  injectedFault = { kind, remaining: times };
}

export function clearStoreFault(): void {
  injectedFault = null;
}

export function writeJsonAtomic(file: string, value: unknown): boolean {
  const tmp = `${file}.tmp`;
  try {
    if (injectedFault && injectedFault.remaining > 0) {
      injectedFault.remaining -= 1;
      const err = new Error('ENOSPC: no space left on device (故障注入)') as NodeJS.ErrnoException;
      err.code = 'ENOSPC';
      throw err;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    rotateBackup(file);
    const data = JSON.stringify(value, null, 2);
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, data, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    logger.error('store', `寫入 ${path.basename(file)} 失敗：${String(err)}`);
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* noop */
    }
    return false;
  }
}

export function readJson<T>(file: string, fallback: () => T, validate?: (v: unknown) => boolean): ReadResult<T> {
  const tryParse = (candidate: string): T | null => {
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (validate && !validate(parsed)) return null;
      return parsed as T;
    } catch {
      return null;
    }
  };

  const primary = tryParse(file);
  if (primary) return { value: primary, recovered: false, source: 'primary' };

  // 主檔案不存在 → 直接用預設值（第一次啟動）
  if (!fs.existsSync(file)) return { value: fallback(), recovered: false, source: 'default' };

  // 主檔案存在但壞掉 → 找最近備份
  logger.warn('store', `${path.basename(file)} 無法讀取，嘗試從備份還原`);
  const list = backupList(file);
  for (const candidate of list) {
    const value = tryParse(candidate);
    if (value) {
      logger.warn('store', `已從備份還原：${path.basename(candidate)}`);
      writeJsonAtomic(file, value);
      return { value, recovered: true, source: 'backup' };
    }
  }
  logger.error('store', `${path.basename(file)} 與備份都無法使用，改用預設值`);
  return { value: fallback(), recovered: true, source: 'default' };
}

export function backupList(file: string): string[] {
  try {
    const base = path.basename(file, '.json');
    return fs
      .readdirSync(backupsDir())
      .filter((f) => f.startsWith(`${base}-`) && f.endsWith('.json'))
      .sort()
      .reverse()
      .map((f) => path.join(backupsDir(), f));
  } catch {
    return [];
  }
}

/** 深度合併：用於設定檔升級（舊欄位保留、新欄位補上預設值） */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(base) || typeof base !== 'object') return patch as T;
  if (typeof patch !== 'object' || Array.isArray(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const current = (base as Record<string, unknown>)[k];
    out[k] = current && typeof current === 'object' && !Array.isArray(current) ? deepMerge(current, v) : v;
  }
  return out as T;
}
