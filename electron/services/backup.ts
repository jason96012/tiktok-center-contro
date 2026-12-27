import fs from 'node:fs';
import path from 'node:path';
import { assetsDir, backupsDir, dataRoot, queueFile, settingsFile, assetsIndexFile } from './paths.js';
import { logger } from './logger.js';
import { settings } from './settings.js';

/**
 * 設定與素材索引備份 / 還原
 * 匯出檔為單一 JSON（含設定、佇列、素材索引）＋素材資料夾另存，
 * 方便使用者把整個設定搬到另一台電腦，不需要自己找資料夾。
 */

export interface BackupRecord {
  file: string;
  createdAt: string;
  sizeBytes: number;
  includeAssets: boolean;
}

const PREFIX = 'tla-backup-';

export function createBackup(includeAssets = false): BackupRecord {
  fs.mkdirSync(backupsDir(), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(backupsDir(), `${PREFIX}${stamp}.json`);

  const readOr = (target: string): unknown => {
    try {
      return JSON.parse(fs.readFileSync(target, 'utf8')) as unknown;
    } catch {
      return null;
    }
  };

  const bundle = {
    kind: 'tiktok-live-assistant-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    settings: settings.get(),
    queue: readOr(queueFile()),
    assets: readOr(assetsIndexFile()),
    assetFiles: includeAssets
      ? fs
          .readdirSync(assetsDir())
          .filter((name) => !name.startsWith('.'))
          .map((name) => {
            const full = path.join(assetsDir(), name);
            return { name, base64: fs.readFileSync(full).toString('base64') };
          })
      : []
  };

  fs.writeFileSync(file, JSON.stringify(bundle));
  const stat = fs.statSync(file);
  logger.info('backup', `已建立備份：${path.basename(file)}（${Math.round(stat.size / 1024)} KB）`);
  return { file, createdAt: bundle.createdAt, sizeBytes: stat.size, includeAssets };
}

export function listBackups(): BackupRecord[] {
  try {
    return fs
      .readdirSync(backupsDir())
      .filter((f) => f.startsWith(PREFIX) && f.endsWith('.json'))
      .sort()
      .reverse()
      .map((f) => {
        const full = path.join(backupsDir(), f);
        const stat = fs.statSync(full);
        return {
          file: full,
          createdAt: stat.mtime.toISOString(),
          sizeBytes: stat.size,
          includeAssets: false
        };
      });
  } catch {
    return [];
  }
}

export function restoreBackup(file: string): { ok: boolean; message: string } {
  try {
    const resolved = path.resolve(file);
    // 只允許還原來自分支備份目錄或使用者選定的檔案，且必須存在
    if (!fs.existsSync(resolved)) return { ok: false, message: '找不到備份檔案' };
    const bundle = JSON.parse(fs.readFileSync(resolved, 'utf8')) as {
      kind?: string;
      settings?: unknown;
      queue?: unknown;
      assets?: unknown;
      assetFiles?: Array<{ name: string; base64: string }>;
    };
    if (bundle.kind !== 'tiktok-live-assistant-backup') {
      return { ok: false, message: '這不是本程式的備份檔' };
    }

    // 先備份目前狀態，還原失敗可以退回
    createBackup(false);

    if (bundle.settings) settings.replace(bundle.settings as never);
    if (bundle.queue) fs.writeFileSync(queueFile(), JSON.stringify(bundle.queue));
    if (bundle.assets) fs.writeFileSync(assetsIndexFile(), JSON.stringify(bundle.assets));
    if (bundle.assetFiles?.length) {
      fs.mkdirSync(assetsDir(), { recursive: true });
      for (const asset of bundle.assetFiles) {
        const safe = path.basename(asset.name);
        fs.writeFileSync(path.join(assetsDir(), safe), Buffer.from(asset.base64, 'base64'));
      }
    }
    logger.info('backup', `已還原備份：${path.basename(resolved)}`);
    return { ok: true, message: '設定已還原，請重新啟動程式讓所有設定生效' };
  } catch (err) {
    logger.error('backup', `還原失敗：${String(err)}`);
    return { ok: false, message: '備份檔損壞，無法還原' };
  }
}

export function backupRoot(): string {
  return path.join(dataRoot(), 'backups');
}
