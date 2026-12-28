import path from 'node:path';
import { sanitizeText } from '../../shared/sanitize.js';
import type { Song } from '../../shared/types.js';
import { dataRoot } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';

interface LyricCue { seconds: number; text: string }

export interface LyricsProvider {
  line(song: Song, seconds: number): string | undefined;
}

let catalogFile = '';
let catalog: Record<string, LyricCue[]> = {};

function loadCatalog(): void {
  const file = path.join(dataRoot(), 'licensed-lyrics.json');
  if (catalogFile === file) return;
  catalogFile = file;
  catalog = readJson<Record<string, LyricCue[]>>(file, () => ({})).value;
}

function trackKey(song: Song): string {
  return song.assetId ? `local:${song.assetId}` : `remote:${song.videoId}`;
}

export function parseTimedLyrics(text: string): LyricCue[] {
  const cues: LyricCue[] = [];
  for (const line of text.split(/\r?\n/).slice(0, 800)) {
    const cue = /^\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]\s*(.*)$/.exec(line);
    if (!cue) continue;
    const seconds = Number(cue[1]) * 60 + Number(cue[2]) + Number(`0.${cue[3] ?? '0'}`);
    cues.push({ seconds, text: sanitizeText(cue[4], 260) });
  }
  return cues.sort((a, b) => a.seconds - b.seconds);
}

export function saveLicensedLyrics(song: Song, text: string): boolean {
  loadCatalog();
  const key = trackKey(song);
  const next = { ...catalog };
  if (text.trim()) {
    const cues = parseTimedLyrics(text);
    if (!cues.length || (!next[key] && Object.keys(next).length >= 300)) return false;
    next[key] = cues;
  } else delete next[key];
  if (!writeJsonAtomic(catalogFile, next)) return false;
  catalog = next;
  return true;
}

export const lyricsProvider: LyricsProvider = {
  line(song, seconds) {
    loadCatalog();
    const cues = catalog[trackKey(song)];
    if (!Array.isArray(cues)) return;
    for (let i = cues.length - 1; i >= 0; i--) {
      const cue = cues[i]!;
      if (cue.seconds <= seconds) return cue.text || undefined;
    }
  }
};
