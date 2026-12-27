import fs from 'node:fs';
import path from 'node:path';
import { cacheDir } from './paths.js';
import { logger } from './logger.js';
import { vault } from './vault.js';
import { CircuitBreaker, withRetry } from './retry.js';
import { isValidVideoId, parseYouTubeUrl, sanitizeText } from '../../shared/sanitize.js';
import type { Song } from '../../shared/types.js';

/**
 * YouTube 服務
 * - 遵守平台條款：只使用官方 Data API v3 做搜尋/中繼資料，播放使用官方 IFrame Player API，
 *   不繞過廣告、DRM 或任何存取控制（本系統不支援純音訊抽流，這是刻意的設計）。
 * - 提供配額管理（每日 10,000 單位）、搜尋快取、錯誤處理與熔斷。
 */

const QUOTA_LIMIT = 10_000;
const SEARCH_COST = 100;
const LIST_COST = 1;
const API_BASE = 'https://www.googleapis.com/youtube/v3';

interface CacheEntry {
  at: number;
  songs: Song[];
}

interface QuotaState {
  used: number;
  resetAt: string;
}

export interface SearchResult {
  ok: boolean;
  songs: Song[];
  cached: boolean;
  errorCode?: 'E_YT_NO_API_KEY' | 'E_YT_QUOTA_EXCEEDED' | 'E_YT_KEY_INVALID' | 'E_YT_SEARCH_FAILED';
}

export class YouTubeService {
  private cache = new Map<string, CacheEntry>();
  private quota: QuotaState = { used: 0, resetAt: this.nextResetIso() };
  private breaker = new CircuitBreaker('youtube', 4, 120_000);
  private loaded = false;

  private cacheFile(): string {
    return path.join(cacheDir(), 'youtube-cache.json');
  }
  private quotaFile(): string {
    return path.join(cacheDir(), 'youtube-quota.json');
  }

  private nextResetIso(): string {
    // YouTube 配額以太平洋時間午夜重置
    const now = new Date();
    const ptOffsetHours = -8;
    const ptNow = new Date(now.getTime() + ptOffsetHours * 3600 * 1000);
    const next = new Date(Date.UTC(ptNow.getUTCFullYear(), ptNow.getUTCMonth(), ptNow.getUTCDate() + 1, 8, 0, 0));
    return next.toISOString();
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (fs.existsSync(this.cacheFile())) {
        const parsed = JSON.parse(fs.readFileSync(this.cacheFile(), 'utf8')) as Record<string, CacheEntry>;
        for (const [k, v] of Object.entries(parsed)) this.cache.set(k, v);
      }
      if (fs.existsSync(this.quotaFile())) {
        const parsed = JSON.parse(fs.readFileSync(this.quotaFile(), 'utf8')) as QuotaState;
        if (parsed.resetAt && new Date(parsed.resetAt).getTime() > Date.now()) this.quota = parsed;
        else this.quota = { used: 0, resetAt: this.nextResetIso() };
      }
    } catch (err) {
      logger.warn('youtube', `快取/配額檔讀取失敗，已重置：${String(err)}`);
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(cacheDir(), { recursive: true });
      const now = Date.now();
      const ttlMs = 7 * 24 * 3600 * 1000;
      const entries = Array.from(this.cache.entries()).filter(([, v]) => now - v.at < ttlMs).slice(-400);
      fs.writeFileSync(this.cacheFile(), JSON.stringify(Object.fromEntries(entries)));
      fs.writeFileSync(this.quotaFile(), JSON.stringify(this.quota));
    } catch (err) {
      logger.warn('youtube', `快取寫入失敗：${String(err)}`);
    }
  }

  hasApiKey(): boolean {
    return vault.has('youtubeApiKey');
  }

  quotaSnapshot(): { used: number; limit: number; resetAt: string } {
    this.load();
    this.rolloverIfNeeded();
    return { used: this.quota.used, limit: QUOTA_LIMIT, resetAt: this.quota.resetAt };
  }

  private rolloverIfNeeded(): void {
    if (new Date(this.quota.resetAt).getTime() <= Date.now()) {
      this.quota = { used: 0, resetAt: this.nextResetIso() };
      this.breaker.reset();
      this.save();
    }
  }

  private async consume(cost: number): Promise<boolean> {
    this.load();
    this.rolloverIfNeeded();
    if (this.quota.used + cost > QUOTA_LIMIT) return false;
    this.quota.used += cost;
    this.save();
    return true;
  }

  /** 依關鍵字搜尋（消耗 100 單位），含 12 小時快取 */
  async search(query: string, ttlHours = 12): Promise<SearchResult> {
    const q = sanitizeText(query, 120).trim();
    if (!q) return { ok: false, songs: [], cached: false, errorCode: 'E_YT_SEARCH_FAILED' };
    if (!this.hasApiKey()) return { ok: false, songs: [], cached: false, errorCode: 'E_YT_NO_API_KEY' };

    this.load();
    const key = q.toLowerCase();
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < ttlHours * 3600 * 1000) {
      return { ok: true, songs: cached.songs, cached: true };
    }

    try {
      this.breaker.assertClosed();
      if (!(await this.consume(SEARCH_COST))) {
        return { ok: false, songs: [], cached: false, errorCode: 'E_YT_QUOTA_EXCEEDED' };
      }
      const url = new URL(`${API_BASE}/search`);
      url.searchParams.set('part', 'snippet');
      url.searchParams.set('type', 'video');
      url.searchParams.set('videoEmbeddable', 'true');
      url.searchParams.set('maxResults', '5');
      url.searchParams.set('q', q);
      url.searchParams.set('key', vault.get('youtubeApiKey'));

      const res = await withRetry(() => fetchJson(url.toString()), { attempts: 2, label: 'youtube' });
      if (!res.ok) {
        this.breaker.failure();
        const code = res.status === 403 ? 'E_YT_QUOTA_EXCEEDED' : 'E_YT_KEY_INVALID';
        return { ok: false, songs: [], cached: false, errorCode: code };
      }
      const items = (res.data.items ?? []) as Array<Record<string, unknown>>;
      const baseSongs: Song[] = items
        .map((item): Song | null => {
          const snippet = (item.snippet ?? {}) as Record<string, unknown>;
          const id = (item.id as Record<string, unknown> | undefined)?.videoId;
          if (!isValidVideoId(id)) return null;
          const thumbs = (snippet.thumbnails ?? {}) as Record<string, { url?: string }>;
          return {
            id: `yt-${id}`,
            videoId: id,
            title: sanitizeText(snippet.title, 200),
            channelTitle: sanitizeText(snippet.channelTitle, 120),
            durationSec: 0,
            thumbnailUrl: thumbs.medium?.url ?? thumbs.default?.url ?? '',
            source: 'search' as const,
            addedAt: Date.now()
          };
        })
        .filter((s): s is Song => s !== null);

      const withDurations = await this.fillDurations(baseSongs);
      this.breaker.success();
      this.cache.set(key, { at: Date.now(), songs: withDurations });
      this.save();
      return { ok: true, songs: withDurations, cached: false };
    } catch (err) {
      this.breaker.failure();
      logger.warn('youtube', `搜尋失敗：${String((err as Error)?.message ?? err)}`);
      return { ok: false, songs: [], cached: false, errorCode: 'E_YT_SEARCH_FAILED' };
    }
  }

  /** 補齊影片長度（1 單位 / 次，最多 50 支） */
  async fillDurations(songs: Song[]): Promise<Song[]> {
    if (!songs.length || !this.hasApiKey()) return songs;
    try {
      if (!(await this.consume(LIST_COST))) return songs;
      const url = new URL(`${API_BASE}/videos`);
      url.searchParams.set('part', 'contentDetails,snippet');
      url.searchParams.set('id', songs.map((s) => s.videoId).join(','));
      url.searchParams.set('key', vault.get('youtubeApiKey'));
      const res = await fetchJson(url.toString());
      if (!res.ok) return songs;
      const map = new Map<string, number>();
      for (const item of (res.data.items ?? []) as Array<Record<string, unknown>>) {
        const id = item.id;
        const details = (item.contentDetails ?? {}) as Record<string, string>;
        if (typeof id !== 'string') continue;
        map.set(id, parseIsoDuration(details.duration ?? ''));
      }
      return songs.map((s) => ({ ...s, durationSec: map.get(s.videoId) ?? s.durationSec }));
    } catch {
      return songs;
    }
  }

  /** 取得單一影片資訊（貼網址點歌用，走官方 oEmbed，不消耗配額） */
  async lookupVideo(videoId: string): Promise<Song | null> {
    if (!isValidVideoId(videoId)) return null;
    try {
      const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`;
      const res = await fetchJson(url, 6000);
      if (!res.ok) return fallbackSong(videoId);
      const data = res.data as Record<string, unknown>;
      const song: Song = {
        id: `yt-${videoId}`,
        videoId,
        title: sanitizeText(data.title ?? `YouTube 影片 ${videoId}`, 200),
        channelTitle: sanitizeText(data.author_name ?? '', 120),
        durationSec: 0,
        thumbnailUrl: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : '',
        source: 'url',
        addedAt: Date.now()
      };
      const [withDuration] = await this.fillDurations([song]);
      return withDuration ?? song;
    } catch {
      return fallbackSong(videoId);
    }
  }

  /** 匯入播放清單（作為無人點歌時的預設歌單） */
  async importPlaylist(playlistUrl: string): Promise<Song[]> {
    const parsed = parseYouTubeUrl(playlistUrl);
    if (parsed.kind !== 'playlist' || !parsed.playlistId) return [];
    if (!this.hasApiKey()) return [];
    try {
      if (!(await this.consume(LIST_COST))) return [];
      const url = new URL(`${API_BASE}/playlistItems`);
      url.searchParams.set('part', 'snippet,contentDetails');
      url.searchParams.set('maxResults', '30');
      url.searchParams.set('playlistId', parsed.playlistId);
      url.searchParams.set('key', vault.get('youtubeApiKey'));
      const res = await fetchJson(url.toString());
      if (!res.ok) return [];
      const songs: Song[] = [];
      for (const item of (res.data.items ?? []) as Array<Record<string, unknown>>) {
        const snippet = (item.snippet ?? {}) as Record<string, unknown>;
        const details = (item.contentDetails ?? {}) as Record<string, unknown>;
        const videoId = details.videoId;
        if (!isValidVideoId(videoId)) continue;
        const thumbs = (snippet.thumbnails ?? {}) as Record<string, { url?: string }>;
        songs.push({
          id: `yt-${videoId}`,
          videoId,
          title: sanitizeText(snippet.title, 200),
          channelTitle: sanitizeText(snippet.videoOwnerChannelTitle ?? '', 120),
          durationSec: 0,
          thumbnailUrl: thumbs.medium?.url ?? '',
          source: 'playlist',
          addedAt: Date.now()
        });
      }
      return this.fillDurations(songs);
    } catch (err) {
      logger.warn('youtube', `播放清單匯入失敗：${String(err)}`);
      return [];
    }
  }

  /** 驗證金鑰是否可用（用最便宜的呼叫） */
  async testApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
    const trimmed = apiKey.trim();
    if (!trimmed) return { ok: false, message: '請先貼上 API Key' };
    try {
      const url = `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(trimmed)}`;
      const res = await fetchJson(url, 8000);
      if (res.ok) return { ok: true, message: '金鑰可用' };
      if (res.status === 400) return { ok: false, message: '金鑰格式不正確或 API 未啟用' };
      if (res.status === 403) return { ok: false, message: '這組金鑰的配額已用完或被限制' };
      return { ok: false, message: `Google 回覆狀態 ${res.status}` };
    } catch {
      return { ok: false, message: '無法連線到 Google，請檢查網路' };
    }
  }

  clearCache(): void {
    this.cache.clear();
    this.save();
  }
}

function fallbackSong(videoId: string): Song {
  return {
    id: `yt-${videoId}`,
    videoId,
    title: `YouTube 影片 ${videoId}`,
    channelTitle: '',
    durationSec: 0,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    source: 'url',
    addedAt: Date.now()
  };
}

export function parseIsoDuration(iso: string): number {
  const m = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
  if (!m) return 0;
  const [, d, h, min, s] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
}

async function fetchJson(
  url: string,
  timeoutMs = 10_000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export const youtube = new YouTubeService();
