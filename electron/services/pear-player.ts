/**
 * Pear Desktop（pear-devs/pear-desktop, MIT）本機 API 轉接器
 *
 * 安全性與合規原則：
 *  - 僅連線本機 127.0.0.1（禁止外網穿透）
 *  - 支援 Bearer Token 授權（若使用者於 Pear Desktop API 外掛啟用驗證）
 *  - 所有請求皆含逾時保護與錯誤降級，不得造成主程序崩潰
 *  - 不繞過平台授權、廣告或播放限制
 */

export interface PearPlayerConfig {
  /** 本機 API 端點，預設 http://127.0.0.1:26538 */
  baseUrl: string;
  /** 可選的 Bearer Token */
  token?: string;
  /** 請求逾時毫秒數（預設 5000ms） */
  timeoutMs?: number;
}

export interface PearPlaybackState {
  connected: boolean;
  isPaused: boolean;
  title?: string;
  artist?: string;
  videoId?: string;
  elapsedSeconds?: number;
  songDuration?: number;
  volume?: number;
  error?: string;
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:26538';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function validateLoopbackUrl(raw: string): URL {
  const url = new URL(raw || DEFAULT_BASE_URL);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Pear Desktop API 僅支援 HTTP/HTTPS 本機連線');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`安全限制：Pear Desktop API 僅允許連線本機 loopback 位址（目前為 ${url.hostname}）`);
  }
  return url;
}

export class PearPlayerAdapter {
  private readonly baseUrl: URL;
  private readonly token?: string;
  private readonly timeoutMs: number;

  constructor(config: Partial<PearPlayerConfig> = {}) {
    this.baseUrl = validateLoopbackUrl(config.baseUrl ?? DEFAULT_BASE_URL);
    this.token = config.token?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 5000;
  }

  private async request<T = unknown>(method: string, route: string, body?: unknown): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (this.token) headers.authorization = `Bearer ${this.token}`;
      const res = await fetch(new URL(route, this.baseUrl), {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      if (!res.ok) {
        return { ok: false, status: res.status, error: `HTTP ${res.status}` };
      }
      const text = await res.text();
      const data = text ? (JSON.parse(text) as T) : undefined;
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async getState(): Promise<PearPlaybackState> {
    const res = await this.request<Record<string, unknown>>('GET', '/api/v1/song');
    if (!res.ok || !res.data) {
      return { connected: false, isPaused: true, error: res.error ?? '無法連線 Pear Desktop 本機 API' };
    }
    return {
      connected: true,
      isPaused: Boolean(res.data.isPaused),
      title: typeof res.data.title === 'string' ? res.data.title : undefined,
      artist: typeof res.data.artist === 'string' ? res.data.artist : undefined,
      videoId: typeof res.data.videoId === 'string' ? res.data.videoId : undefined,
      elapsedSeconds: typeof res.data.elapsedSeconds === 'number' ? res.data.elapsedSeconds : undefined,
      songDuration: typeof res.data.songDuration === 'number' ? res.data.songDuration : undefined
    };
  }

  async play(): Promise<boolean> {
    return (await this.request('POST', '/api/v1/play')).ok;
  }

  async pause(): Promise<boolean> {
    return (await this.request('POST', '/api/v1/pause')).ok;
  }

  async togglePlay(): Promise<boolean> {
    return (await this.request('POST', '/api/v1/toggle-play')).ok;
  }

  async search(query: string): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    const clean = query.trim();
    if (!clean) return { ok: false, error: '搜尋關鍵字不得為空' };
    const res = await this.request('POST', '/api/v1/search', { query: clean });
    return { ok: res.ok, data: res.data, error: res.error };
  }

  async next(): Promise<boolean> {
    return (await this.request('POST', '/api/v1/next')).ok;
  }

  async previous(): Promise<boolean> {
    return (await this.request('POST', '/api/v1/previous')).ok;
  }

  async setVolume(volume: number): Promise<boolean> {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    return (await this.request('POST', '/api/v1/volume', { volume: clamped })).ok;
  }

  async enqueueVideo(videoId: string, insertPosition: 'INSERT_AT_END' | 'INSERT_AFTER_CURRENT_VIDEO' = 'INSERT_AT_END'): Promise<boolean> {
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return false;
    return (await this.request('POST', '/api/v1/queue', { videoId, insertPosition })).ok;
  }

  async clearQueue(): Promise<boolean> {
    return (await this.request('DELETE', '/api/v1/queue')).ok;
  }
}
