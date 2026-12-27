import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataRoot, overlayTokenFile, secretsFile, settingsFile } from './paths.js';
import { logger } from './logger.js';

/**
 * 密鑰保險箱
 * - 資料使用 AES-256-GCM 加密後寫入 secrets.bin
 * - 主金鑰在 Electron 內以 Windows DPAPI（safeStorage）保護
 * - 沒有系統憑證保護（非 Windows 或停用）時，金鑰只存在記憶體、**絕不以明文寫入磁碟**，
 *   機密只在本次執行有效，介面會明確告知使用者（不假裝同等安全）
 * - 任何情況下金鑰都不會出現在設定檔、前端、日誌或診斷報告
 */

type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(buf: Buffer): string;
};

export type SecretName =
  | 'youtubeApiKey'
  | 'googleTtsApiKey'
  | 'azureTtsKey'
  | 'azureTtsRegion'
  | 'obsPassword'
  | 'tiktokSessionId'
  | 'tiktokSessionToken';

class Vault {
  private key: Buffer | null = null;
  /** 金鑰是否已安全保存到磁碟（沒有系統憑證保護時為 false） */
  private keyPersisted = true;
  private safeStorage: SafeStorageLike | null = null;
  private cache = new Map<string, string>();
  private loaded = false;

  init(safeStorage?: SafeStorageLike): void {
    this.keyPersisted = true;
    this.safeStorage = safeStorage ?? null;
    this.key = this.loadOrCreateKey();
    this.load();
  }

  private keyPath(): string {
    return path.join(dataRoot(), 'master.key');
  }

  private loadOrCreateKey(): Buffer {
    const keyPath = this.keyPath();
    try {
      if (fs.existsSync(keyPath)) {
        const raw = fs.readFileSync(keyPath);
        if (this.safeStorage?.isEncryptionAvailable()) {
          // 判斷是否為 DPAPI 包裹格式（'DPAPI' 長度為 5 bytes）
          if (raw.subarray(0, 5).toString('utf8') === 'DPAPI') {
            return Buffer.from(this.safeStorage.decryptString(raw.subarray(5)), 'base64');
          }
          // 舊版明文金鑰 → 立刻升級為 DPAPI 包裹
          const upgraded = Buffer.concat([
            Buffer.from('DPAPI', 'utf8'),
            this.safeStorage.encryptString(raw.toString('base64'))
          ]);
          fs.writeFileSync(keyPath, upgraded, { mode: 0o600 });
          return raw;
        }
        // 沒有系統憑證保護時，舊的明文金鑰檔一律忽略（不使用、不刪除）
        this.keyPersisted = false;
        logger.warn('vault', '偵測到未受保護的金鑰檔，因環境不支援系統憑證保護而忽略（金鑰只在本次執行有效）');
        return crypto.randomBytes(32);
      }
      const fresh = crypto.randomBytes(32);
      if (this.safeStorage?.isEncryptionAvailable()) {
        const wrapped = Buffer.concat([
          Buffer.from('DPAPI', 'utf8'),
          this.safeStorage.encryptString(fresh.toString('base64'))
        ]);
        fs.writeFileSync(keyPath, wrapped, { mode: 0o600 });
      } else {
        /**
         * 安全要求：不得在沒有系統憑證保護的環境退回明文金鑰。
         * 因此這裡「不寫入磁碟」，金鑰只存在本次執行的記憶體中：
         *  - 已存的機密檔案因金鑰不同而無法解讀（等同失效，不會洩漏）
         *  - 使用者會看到「此環境無法加密保存金鑰，重開程式需重新輸入」的提示
         */
        this.keyPersisted = false;
        logger.warn('vault', '此環境沒有系統憑證保護（safeStorage 不可用）：金鑰僅保存在記憶體，不會以明文寫入磁碟');
      }
      return fresh;
    } catch (err) {
      this.keyPersisted = false;
      logger.error('vault', `主金鑰處理失敗，改用本次執行專用金鑰：${String(err)}`);
      return crypto.randomBytes(32);
    }
  }

  private load(): void {
    this.loaded = true;
    this.cache.clear();
    try {
      if (!fs.existsSync(secretsFile())) return;
      const blob = fs.readFileSync(secretsFile());
      if (blob.length < 28) return;
      const iv = blob.subarray(0, 12);
      const tag = blob.subarray(12, 28);
      const data = blob.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key!, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain) as Record<string, string>;
      for (const [k, v] of Object.entries(parsed)) this.cache.set(k, v);
    } catch (err) {
      logger.error('vault', `密鑰檔無法解讀，已忽略（相關功能需重新輸入金鑰）：${String(err)}`);
      this.cache.clear();
    }
  }

  private persist(): void {
    if (!this.keyPersisted) {
      logger.warn('vault', '金鑰無法安全保存，機密僅存在記憶體（重新啟動需重新輸入）');
      return;
    }
    try {
      const plain = JSON.stringify(Object.fromEntries(this.cache));
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', this.key!, iv);
      const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      const out = Buffer.concat([iv, cipher.getAuthTag(), enc]);
      const tmp = `${secretsFile()}.tmp`;
      fs.writeFileSync(tmp, out, { mode: 0o600 });
      fs.renameSync(tmp, secretsFile());
    } catch (err) {
      logger.error('vault', `密鑰儲存失敗：${String(err)}`);
    }
  }

  get(name: SecretName): string {
    if (!this.loaded) this.load();
    return this.cache.get(name) ?? '';
  }

  set(name: SecretName, value: string): void {
    if (!this.loaded) this.load();
    const trimmed = (value ?? '').trim();
    if (!trimmed) this.cache.delete(name);
    else this.cache.set(name, trimmed);
    this.persist();
  }

  has(name: SecretName): boolean {
    return this.get(name).length > 0;
  }

  clear(name: SecretName): void {
    this.set(name, '');
  }

  /** 金鑰是否受系統憑證（Windows DPAPI）保護 */
  get encrypted(): boolean {
    return Boolean(this.safeStorage?.isEncryptionAvailable()) && this.keyPersisted;
  }

  verifyProtectedKey(): boolean {
    if (!this.encrypted || !this.key || !this.safeStorage) return false;
    try {
      const raw = fs.readFileSync(this.keyPath());
      if (raw.subarray(0, 5).toString('utf8') !== 'DPAPI') return false;
      const decoded = Buffer.from(this.safeStorage.decryptString(raw.subarray(5)), 'base64');
      return this.key.equals(decoded);
    } catch {
      return false;
    }
  }

  /**
   * 掃描資料夾內是否出現「明文金鑰樣式」
   * 這是安全需求「不得在不支援安全儲存的環境退回明文」的自動檢查依據。
   */
  scanForPlaintextLeaks(): number {
    const patterns = [
      /AIza[0-9A-Za-z_-]{35}/g, // Google API Key
      /sk-[A-Za-z0-9]{20,}/g, // 常見 API 金鑰格式
      /Ocp-Apim-Subscription-Key"?\s*[:=]\s*"[^"]{10,}"/g
    ];
    let hits = 0;
    const targets: string[] = [secretsFile(), settingsFile(), overlayTokenFile()];
    for (const file of targets) {
      try {
        if (!fs.existsSync(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        for (const pattern of patterns) hits += (text.match(pattern) ?? []).length;
      } catch {
        /* 讀不到就跳過 */
      }
    }
    return hits;
  }

  /** 給介面用的安全摘要（只顯示是否已設定，永不回傳內容） */
  summary(): Record<string, boolean> {
    const names: SecretName[] = [
      'youtubeApiKey',
      'googleTtsApiKey',
      'azureTtsKey',
      'obsPassword',
      'tiktokSessionId'
    ];
    return Object.fromEntries(names.map((n) => [n, this.has(n)]));
  }
}

export const vault = new Vault();
