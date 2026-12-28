import fs from 'node:fs';
import path from 'node:path';
import { logsDir } from './paths.js';
import type { LogLine } from '../../shared/types.js';

const MAX_MEMORY_LINES = 500;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** 敏感字樣自動遮蔽（金鑰、密碼、session、cookie） */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/("?(?:apiKey|api_key|key|password|passwd|secret|token|sessionid|session_id|cookie|authorization)"?\s*[:=]\s*)("[^"]{4,}"|'[^']{4,}'|[A-Za-z0-9\-_.~+/=]{6,})/gi, '$1"***已遮蔽***"'],
  [/(Bearer\s+)[A-Za-z0-9\-_.~+/=]{6,}/gi, '$1***'],
  [/(AIza[0-9A-Za-z_-]{10,})/g, 'AIza***已遮蔽***'],
  [/(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,})/g, '***JWT 已遮蔽***']
];

export function redact(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

class Logger {
  private buffer: LogLine[] = [];
  private listeners = new Set<(line: LogLine) => void>();
  private fileReady = false;
  private filePath = '';
  private bytes = 0;

  private ensureFile(): void {
    const stamp = new Date().toISOString().slice(0, 10);
    if (this.fileReady && this.filePath.endsWith(`app-${stamp}.log`)) return;
    try {
      fs.mkdirSync(logsDir(), { recursive: true });
      this.filePath = path.join(logsDir(), `app-${stamp}.log`);
      const stat = fs.existsSync(this.filePath) ? fs.statSync(this.filePath) : null;
      this.bytes = stat?.size ?? 0;
      if (this.bytes > MAX_FILE_BYTES) {
        fs.renameSync(this.filePath, `${this.filePath}.1`);
        this.bytes = 0;
      }
      this.fileReady = true;
    } catch {
      // 日誌寫入失敗不能影響主流程
      this.fileReady = false;
    }
  }

  private write(level: LogLine['level'], scope: string, message: string): void {
    const safe = redact(message);
    const line: LogLine = { ts: Date.now(), level, scope, message: safe };
    this.buffer.push(line);
    if (this.buffer.length > MAX_MEMORY_LINES) this.buffer.shift();
    for (const listener of this.listeners) {
      try {
        listener(line);
      } catch {
        /* noop */
      }
    }
    this.ensureFile();
    if (this.fileReady) {
      try {
        const payload = `${new Date(line.ts).toISOString()} [${level}] [${scope}] ${safe}\n`;
        const length = Buffer.byteLength(payload);
        if (this.bytes > 0 && this.bytes + length > MAX_FILE_BYTES) {
          fs.renameSync(this.filePath, `${this.filePath}.1`);
          this.bytes = 0;
        }
        fs.appendFileSync(this.filePath, payload);
        this.bytes += length;
      } catch {
        this.fileReady = false;
      }
    }
    if (process.env.TLA_VERBOSE === '1') {
      const prefix = `[${level}] [${scope}]`;
      if (level === 'error') console.error(prefix, safe);
      else console.log(prefix, safe);
    }
  }

  info(scope: string, message: string): void {
    this.write('info', scope, message);
  }
  warn(scope: string, message: string): void {
    this.write('warn', scope, message);
  }
  error(scope: string, message: string): void {
    this.write('error', scope, message);
  }
  debug(scope: string, message: string): void {
    this.write('debug', scope, message);
  }

  lines(): LogLine[] {
    return [...this.buffer];
  }

  onLine(listener: (line: LogLine) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  fileLocation(): string {
    this.ensureFile();
    return this.filePath;
  }
}

export const logger = new Logger();
