import { logger } from './logger.js';

/**
 * 重試工具：指數退避 + 抖動 + 次數上限 + 熔斷（circuit breaker）。
 * 需求明訂不得無限重試造成資源耗盡。
 */

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  factor?: number;
  jitterRatio?: number;
  label?: string;
  shouldRetry?: (err: unknown) => boolean;
  onRetry?: (attempt: number, err: unknown, delayMs: number) => void;
}

export class CircuitOpenError extends Error {
  constructor(public readonly label: string, public readonly reopenAt: number) {
    super(`熔斷中：${label} 暫時停止嘗試`);
    this.name = 'CircuitOpenError';
  }
}

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const {
    attempts = 3,
    baseDelayMs = 500,
    maxDelayMs = 15_000,
    factor = 2,
    jitterRatio = 0.2,
    label = 'operation',
    shouldRetry = () => true,
    onRetry
  } = options;

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === attempts || !shouldRetry(err)) break;
      const raw = Math.min(maxDelayMs, baseDelayMs * factor ** (attempt - 1));
      const jitter = raw * jitterRatio * (Math.random() * 2 - 1);
      const delay = Math.max(0, Math.round(raw + jitter));
      logger.warn(label, `第 ${attempt} 次嘗試失敗，${delay}ms 後重試：${String((err as Error)?.message ?? err)}`);
      onRetry?.(attempt, err, delay);
      await sleep(delay);
    }
  }
  throw lastError;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 熔斷器：連續失敗達門檻即暫停呼叫一段時間，避免拖垮整個系統 */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly label: string,
    private readonly threshold = 5,
    private readonly cooldownMs = 60_000
  ) {}

  get isOpen(): boolean {
    return Date.now() < this.openUntil;
  }

  get retryAfterMs(): number {
    return Math.max(0, this.openUntil - Date.now());
  }

  assertClosed(): void {
    if (this.isOpen) throw new CircuitOpenError(this.label, this.openUntil);
  }

  success(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  failure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) {
      this.openUntil = Date.now() + this.cooldownMs;
      this.failures = 0;
      logger.warn(this.label, `連續失敗達 ${this.threshold} 次，暫停 ${Math.round(this.cooldownMs / 1000)} 秒後再試`);
    }
  }

  reset(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  snapshot(): { open: boolean; retryAfterMs: number } {
    return { open: this.isOpen, retryAfterMs: this.retryAfterMs };
  }
}
