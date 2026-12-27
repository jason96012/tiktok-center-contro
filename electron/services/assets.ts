import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assetsDir, assetsIndexFile } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';
import { logger } from './logger.js';
import { isInsideRoot, safeFileName, sanitizeText } from '../../shared/sanitize.js';
import type { AssetRecord } from '../../shared/types.js';

/**
 * 素材管理：進場動畫、送禮特效、音效
 * 安全重點：
 *  - 檔案大小上限 60MB
 *  - 只接受白名單格式，並以「魔術位元組」驗證真實格式（避免改副檔名上傳執行檔）
 *  - 檔名一律重新產生，不使用使用者提供的路徑，防止路徑穿越
 *  - 讀取時再次確認解析後路徑仍在素材目錄內
 */

export const MAX_ASSET_BYTES = 60 * 1024 * 1024;

interface AllowedType {
  kind: AssetRecord['kind'];
  ext: string;
  mime: string;
  verify: (buf: Buffer) => boolean;
}

const ALLOWED: AllowedType[] = [
  { kind: 'video', ext: '.mp4', mime: 'video/mp4', verify: (b) => b.length > 12 && b.subarray(4, 8).toString('ascii') === 'ftyp' },
  { kind: 'video', ext: '.webm', mime: 'video/webm', verify: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 },
  { kind: 'image', ext: '.gif', mime: 'image/gif', verify: (b) => b.subarray(0, 6).toString('ascii') === 'GIF89a' || b.subarray(0, 6).toString('ascii') === 'GIF87a' },
  { kind: 'image', ext: '.png', mime: 'image/png', verify: (b) => b.subarray(1, 4).toString('ascii') === 'PNG' },
  { kind: 'image', ext: '.jpg', mime: 'image/jpeg', verify: (b) => b.subarray(0, 2).toString('hex') === 'ffd8' },
  { kind: 'audio', ext: '.ogg', mime: 'audio/ogg', verify: (b) => b.subarray(0, 4).toString('ascii') === 'OggS' },
  { kind: 'audio', ext: '.mp3', mime: 'audio/mpeg', verify: (b) => b.subarray(0, 3).toString('ascii') === 'ID3' || b[0] === 0xff },
  { kind: 'audio', ext: '.wav', mime: 'audio/wav', verify: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' },
  { kind: 'audio', ext: '.m4a', mime: 'audio/mp4', verify: (b) => b.length > 12 && b.subarray(4, 8).toString('ascii') === 'ftyp' },
  { kind: 'lottie', ext: '.json', mime: 'application/json', verify: (b) => b.subarray(0, 200).toString('utf8').includes('"v"') }
];

export class AssetService {
  private index: AssetRecord[] = [];
  private loaded = false;

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    const result = readJson<AssetRecord[]>(
      assetsIndexFile(),
      () => [],
      (v) => Array.isArray(v)
    );
    this.index = result.value.filter((a) => a && typeof a.fileName === 'string');
    // 清除索引中存在但檔案已遺失的項目
    const existing = this.index.filter((a) => fs.existsSync(path.join(assetsDir(), a.fileName)));
    if (existing.length !== this.index.length) {
      logger.warn('assets', `有 ${this.index.length - existing.length} 個素材檔案遺失，已從索引移除`);
      this.index = existing;
      this.saveIndex();
    }
  }

  private saveIndex(): void {
    writeJsonAtomic(assetsIndexFile(), this.index);
  }

  list(): AssetRecord[] {
    this.load();
    return [...this.index];
  }

  get(id: string): AssetRecord | null {
    this.load();
    return this.index.find((a) => a.id === id) ?? null;
  }

  filePath(id: string): string | null {
    const record = this.get(id);
    if (!record) return null;
    const full = path.resolve(assetsDir(), record.fileName);
    if (!isInsideRoot(path.resolve(assetsDir()), full)) {
      logger.error('assets', '偵測到不合法素材路徑，已拒絕存取');
      return null;
    }
    return fs.existsSync(full) ? full : null;
  }

  /** 儲存上傳素材；回傳錯誤代碼讓上層轉成中文說明 */
  save(
    originalName: string,
    buffer: Buffer
  ): { ok: true; asset: AssetRecord } | { ok: false; code: 'E_ASSET_TOO_LARGE' | 'E_ASSET_TYPE_UNSUPPORTED' } {
    this.load();
    if (buffer.length > MAX_ASSET_BYTES) return { ok: false, code: 'E_ASSET_TOO_LARGE' };
    if (buffer.length === 0) return { ok: false, code: 'E_ASSET_TYPE_UNSUPPORTED' };

    const safeName = safeFileName(originalName);
    const ext = path.extname(safeName).toLowerCase();
    const type = ALLOWED.find((t) => t.ext === ext);
    if (!type || !type.verify(buffer)) {
      return { ok: false, code: 'E_ASSET_TYPE_UNSUPPORTED' };
    }

    const id = `asset-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const fileName = `${id}${type.ext}`;
    const target = path.join(assetsDir(), fileName);
    try {
      fs.mkdirSync(assetsDir(), { recursive: true });
      fs.writeFileSync(target, buffer, { mode: 0o600 });
    } catch (err) {
      logger.error('assets', `素材寫入失敗：${String(err)}`);
      return { ok: false, code: 'E_ASSET_TYPE_UNSUPPORTED' };
    }

    const asset: AssetRecord = {
      id,
      name: sanitizeText(safeName.replace(/\.[^.]+$/, ''), 60) || '未命名素材',
      kind: type.kind,
      fileName,
      mime: type.mime,
      sizeBytes: buffer.length,
      createdAt: Date.now()
    };
    this.index.push(asset);
    this.saveIndex();
    logger.info('assets', `已加入素材：${asset.name} (${asset.kind})`);
    return { ok: true, asset };
  }

  remove(id: string): boolean {
    this.load();
    const record = this.get(id);
    if (!record) return false;
    const full = this.filePath(id);
    if (full) {
      try {
        fs.rmSync(full, { force: true });
      } catch (err) {
        logger.warn('assets', `素材刪除失敗：${String(err)}`);
      }
    }
    this.index = this.index.filter((a) => a.id !== id);
    this.saveIndex();
    return true;
  }

  totalBytes(): number {
    this.load();
    return this.index.reduce((sum, a) => sum + a.sizeBytes, 0);
  }
}

export const assets = new AssetService();
