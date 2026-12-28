import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { pearDisk } from './pear-install.js';

type Progress = { bytesReceived: number; percent: number; bytesPerSecond: number; etaSeconds?: number };
export type ArchiveFetch = (url: string, init: RequestInit) => Promise<Response>;

class RetryableDownloadError extends Error {}

export async function downloadVerifiedArchive(options: {
  fetch: ArchiveFetch;
  http1Fetch?: ArchiveFetch;
  url: string;
  file: string;
  bytes: number;
  sha256: string;
  signal: AbortSignal;
  progress: (progress: Progress) => void;
  verifying: () => void;
  retry: (attempt: number, reason: string) => void;
  retryDelayMs?: number;
}): Promise<void> {
  const { fetch, file, bytes, sha256, signal, progress, verifying, retry } = options;
  const fs = pearDisk.promises;
  let transport = fetch;
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const idle = new AbortController();
    const transfer = AbortSignal.any([signal, idle.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rearm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => idle.abort(new Error('下載連續 30 秒未收到資料')), 30_000);
    };
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      rearm();
      const start = Date.now();
      const response = await transport(options.url, { signal: transfer }).catch((error: unknown) => {
        signal.throwIfAborted();
        throw new RetryableDownloadError(idle.signal.aborted ? String(idle.signal.reason) : String(error));
      });
      if ([408, 429, 500, 502, 503, 504].includes(response.status)) throw new RetryableDownloadError(`HTTP ${response.status}`);
      if (!response.ok || !response.body) throw new Error(`下載失敗（HTTP ${response.status}）`);
      const hash = createHash('sha256');
      let received = 0;
      reader = response.body.getReader();
      const handle = await fs.open(file, 'w');
      try {
        for (;;) {
          const chunk = await reader.read().catch((error: unknown) => {
            signal.throwIfAborted();
            throw new RetryableDownloadError(idle.signal.aborted ? String(idle.signal.reason) : String(error));
          });
          if (chunk.done) break;
          rearm();
          transfer.throwIfAborted();
          received += chunk.value.length;
          if (received > bytes) throw new Error('Pear 安裝檔大小超出預期');
          hash.update(chunk.value);
          await handle.writeFile(chunk.value);
          const speed = Math.round(received * 1000 / Math.max(1000, Date.now() - start));
          progress({ bytesReceived: received, percent: Math.min(99, Math.floor(received * 100 / bytes)),
            bytesPerSecond: speed, etaSeconds: speed ? Math.ceil((bytes - received) / speed) : undefined });
        }
      } finally {
        await handle.close();
      }
      clearTimeout(timer);
      signal.throwIfAborted();
      verifying();
      if (received !== bytes || hash.digest('hex') !== sha256) throw new Error('Pear 安裝檔大小或 SHA256 驗證失敗');
      return;
    } catch (error) {
      if (!(error instanceof RetryableDownloadError) || attempt >= 3 || signal.aborted) throw error;
      if (options.http1Fetch && error.message.includes('ERR_HTTP2_PROTOCOL_ERROR')) transport = options.http1Fetch;
      retry(attempt + 1, error.message);
    } finally {
      clearTimeout(timer);
      idle.abort();
      await reader?.cancel().catch(() => undefined);
    }
    await wait((options.retryDelayMs ?? 1000) * attempt, undefined, { signal });
  }
}
