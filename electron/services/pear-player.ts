import type { Song } from '../../shared/types.js';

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
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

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
  private token?: string;
  private readonly timeoutMs: number;

  constructor(config: Partial<PearPlayerConfig> = {}) {
    this.baseUrl = validateLoopbackUrl(config.baseUrl ?? DEFAULT_BASE_URL);
    this.token = config.token?.trim() || undefined;
    this.timeoutMs = config.timeoutMs ?? 5000;
  }

  setToken(token: string): void {
    this.token = token;
  }

  private async request<T = unknown>(method: string, route: string, body?: unknown, timeoutMs = this.timeoutMs): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (this.token) headers.authorization = `Bearer ${this.token}`;
      const res = await fetch(new URL(route, this.baseUrl), {
        method,
        redirect: 'error',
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
    if (!res.ok) {
      return { connected: false, isPaused: true, error: res.error ?? '無法連線 Pear Desktop 本機 API' };
    }
    if (!res.data) return { connected: true, isPaused: true };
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
    const res = await this.request('POST', '/api/v1/search', { query: clean }, 15_000);
    return { ok: res.ok, data: res.data, error: res.error };
  }

  async searchSongs(query: string): Promise<Song[]> {
    const result = await this.search(query);
    if (!result.ok) throw new Error(result.error ?? 'Pear API 沒有回應');
    const songs = new Map<string, Song>();
    const pending: unknown[] = [typeof result.data === 'string' ? JSON.parse(result.data) : result.data];
    while (pending.length && songs.size < 30) {
      const entry = pending.pop();
      if (!entry || typeof entry !== 'object') continue;
      const node = entry as Record<string, any>;
      const row = node.musicResponsiveListItemRenderer ?? node.musicTwoRowItemRenderer ?? node.musicCardShelfRenderer;
      if (row) {
        const runs = row.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? row.title?.runs;
        const details = row.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? row.subtitle?.runs;
        const id = row.playlistItemData?.videoId ?? row.navigationEndpoint?.watchEndpoint?.videoId
          ?? row.onTap?.watchEndpoint?.videoId
          ?? row.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId
          ?? runs?.find((run: any) => run.navigationEndpoint?.watchEndpoint)?.navigationEndpoint?.watchEndpoint?.videoId;
        const title = runs?.map((run: any) => run.text ?? '').join('');
        if (typeof id === 'string' && /^[\w-]{11}$/.test(id) && title && !songs.has(id)) {
          const time = [...(details ?? []), ...(row.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs ?? [])]
            .map((run: any) => run.text).find((text: unknown) => typeof text === 'string' && /^\d{1,3}(?::[0-5]\d){1,2}$/.test(text));
          const thumbnails = row.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
            ?? row.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails;
          songs.set(id, {
            id, videoId: id, title, channelTitle: details?.find((run: any) => run.navigationEndpoint?.browseEndpoint)?.text
              ?? details?.[0]?.text ?? '',
            durationSec: time ? time.split(':').reduce((seconds: number, part: string) => seconds * 60 + Number(part), 0) : 0,
            thumbnailUrl: thumbnails?.[0]?.url ?? '', source: 'search', addedAt: Date.now()
          });
        }
      }
      for (const value of Object.values(node).reverse()) pending.push(value);
    }
    return [...songs.values()];
  }

  async selectVideo(videoId: string, signal: AbortSignal): Promise<boolean> {
    if (!await this.pause() || !await this.clearQueue() || signal.aborted) return false;
    if (!await this.enqueueVideo(videoId)) return false;
    for (let attempt = 0; attempt < 10 && !signal.aborted; attempt++) {
      const { data } = await this.request<{ items?: Array<Record<string, any>> }>('GET', '/api/v1/queue');
      if (!data?.items && attempt > 1) return false;
      const index = data?.items?.findIndex((item) =>
        (item.playlistPanelVideoRenderer ?? item.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer)?.videoId === videoId) ?? -1;
      if (signal.aborted) return false;
      if (index >= 0) return (await this.request('PATCH', '/api/v1/queue', { index })).ok;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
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
