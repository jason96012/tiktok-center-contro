import { sanitizeText } from '../../shared/sanitize.js';
import type { Song } from '../../shared/types.js';
import { assets } from './assets.js';
import { pearManager } from './pear-manager.js';

export interface MusicSearchResult {
  ok: boolean;
  songs: Song[];
  error?: string;
}

export interface MusicProvider {
  search(query: string): Promise<MusicSearchResult>;
}

const remote: MusicProvider = { search: (query) => pearManager.searchSongs(query) };

export function normalizeMusicQuery(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();
}

function localSong(asset: ReturnType<typeof assets.list>[number]): Song {
  return {
    id: `local-${asset.id}`, videoId: '', assetId: asset.id, title: asset.name,
    channelTitle: '本機素材庫', durationSec: 0, thumbnailUrl: '', source: 'local', addedAt: Date.now()
  };
}

export function localFallbackSongs(ids: string[]): Song[] {
  return ids.flatMap((id) => {
    const asset = assets.get(id);
    return asset?.mime.startsWith('audio/') ? [localSong(asset)] : [];
  });
}

const local: MusicProvider = {
  async search(query) {
    const terms = normalizeMusicQuery(query).split(' ').filter(Boolean);
    const songs = assets.list().filter((asset) =>
      asset.mime.startsWith('audio/') && terms.every((term) => normalizeMusicQuery(asset.name).includes(term))
    ).slice(0, 20).map(localSong);
    return { ok: true, songs };
  }
};

export async function searchMusic(value: unknown, source: 'auto' | 'local' | 'request' = 'auto'): Promise<MusicSearchResult> {
  const query = sanitizeText(value, 200);
  if (!normalizeMusicQuery(query)) return { ok: false, songs: [], error: '請輸入歌名或歌手' };
  const localResult = await local.search(query);
  if (source === 'local') return localResult;
  if (source === 'request') {
    const exact = localResult.songs.find((song) => normalizeMusicQuery(song.title) === normalizeMusicQuery(query));
    if (exact) return { ok: true, songs: [exact] };
  }
  const result = await remote.search(query);
  return localResult.songs.length ? { ok: true, songs: [...result.songs, ...localResult.songs] } : result;
}

export function eligibleRemoteCandidates(songs: Song[], maxDuration: number): Song[] {
  return songs.filter((song) => song.assetId ||
    (maxDuration <= 0 || song.durationSec <= maxDuration) &&
    !/整張專輯|全集|\b(?:full album|nonstop mix)\b/i.test(song.title));
}
