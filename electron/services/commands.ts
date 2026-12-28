import { extractYouTubeUrl, isCommandComment, parseYouTubeUrl, sanitizeText } from '../../shared/sanitize.js';
import type { LiveEvent, QueueItem, Song } from '../../shared/types.js';

/**
 * 留言指令處理（純邏輯，方便單元測試）
 * 支援：點歌 / 點歌 YouTube 網址 / 歌單 / 現在播放 / 取消點歌 / 切歌（管理員）
 */

export interface CommandDeps {
  searchSongs(query: string): Promise<Song[]>;
  lookupVideo(videoId: string): Promise<Song | null>;
  addToQueue(song: Song): { ok: boolean; message: string; needsApproval?: boolean };
  listQueue(limit: number): QueueItem[];
  currentItem(): QueueItem | null;
  cancelMyRequest(uniqueId: string): QueueItem | null;
  skipCurrent(byUniqueId: string): { ok: boolean; message: string };
  isAdmin(uniqueId: string): boolean;
  isBlacklisted(uniqueId: string): boolean;
  reply(text: string): void;
  feed(text: string): void;
}

export interface ParsedCommand {
  kind: 'request' | 'list' | 'now' | 'cancel' | 'skip' | 'none';
  argument: string;
}

export function parseCommand(comment: string): ParsedCommand {
  const hashtag = /^[#＃]\s*(.+)$/u.exec(comment.trim());
  if (hashtag) return { kind: 'request', argument: hashtag[1]!.trim() };
  const text = comment.trim().replace(/^[!！/／]+/, '').trim();
  if (/^(?:點歌|sr)(?=$|[\s，,。！!？?])/i.test(text)) return { kind: 'request', argument: text.replace(/^(?:點歌|sr)[\s，,]*/i, '').trim() };
  if (/^(歌單|點歌清單|待播清單)(?=$|[\s，,。！!？?])/.test(text)) return { kind: 'list', argument: '' };
  if (/^(現在播放|正在播放|目前歌曲|nowplaying)(?=$|[\s，,。！!？?])/i.test(text)) return { kind: 'now', argument: '' };
  if (/^取消點歌(?=$|[\s，,。！!？?])/.test(text)) return { kind: 'cancel', argument: '' };
  if (/^(切歌|跳過|下一首|skip)(?=$|[\s，,。！!？?])/i.test(text)) return { kind: 'skip', argument: '' };
  return { kind: 'none', argument: '' };
}

export const COMMAND_HELP =
  '點歌 歌名、點歌 YouTube 網址、歌單、現在播放、取消點歌；管理員可用：切歌';

export async function handleCommentCommand(event: LiveEvent, deps: CommandDeps): Promise<boolean> {
  const comment = sanitizeText(event.comment ?? '', 500);
  if (!comment) return false;
  const command = parseCommand(comment);
  if (command.kind === 'none') return false;

  const viewer = event.viewer;

  if (command.kind === 'skip') {
    if (!viewer || !deps.isAdmin(viewer.uniqueId)) {
      deps.reply(`${viewer?.nickname ?? '觀眾'}，切歌只有管理員可以使用喔`);
      return true;
    }
    const result = deps.skipCurrent(viewer.uniqueId);
    deps.reply(result.message);
    return true;
  }

  // 黑名單：任何指令都不回應
  if (viewer && deps.isBlacklisted(viewer.uniqueId)) return true;

  switch (command.kind) {
    case 'list': {
      const items = deps.listQueue(5);
      if (items.length === 0) {
        deps.reply('目前歌單是空的，可以說「點歌 歌名」來點歌');
        return true;
      }
      const lines = items.map((item, index) => `${index + 1}. ${item.title}`).join('、');
      deps.reply(`目前待播 ${items.length} 首：${lines}`);
      return true;
    }
    case 'now': {
      const current = deps.currentItem();
      if (!current) {
        deps.reply('現在沒有播放歌曲');
        return true;
      }
      const by = current.requestedBy ? `，由 ${current.requestedBy.nickname} 點播` : '';
      deps.reply(`現在播放：${current.title}${by}`);
      return true;
    }
    case 'cancel': {
      if (!viewer) return true;
      const removed = deps.cancelMyRequest(viewer.uniqueId);
      deps.reply(removed ? `已取消你的點歌：${removed.title}` : '你目前沒有可以取消的點歌');
      return true;
    }
    case 'request': {
      const argument = command.argument;
      if (!argument) {
        deps.reply('請說「點歌 歌名」，例如：點歌 晴天');
        return true;
      }

      const url = extractYouTubeUrl(argument);
      const parsed = parseYouTubeUrl(url ?? argument);
      let songs: Song[] = [];
      if (url || parsed.kind !== 'invalid') {
        if (parsed.kind === 'video' && parsed.videoId) {
          const song = await deps.lookupVideo(parsed.videoId);
          if (song) songs = [song];
        } else if (parsed.kind === 'playlist') {
          deps.reply('這是播放清單連結，請指定其中一首歌曲的網址喔');
          return true;
        }
        if (songs.length === 0) {
          deps.reply('這個 YouTube 網址我看不懂，請貼「影片」的網址');
          return true;
        }
      } else {
        songs = await deps.searchSongs(argument);
        if (songs.length === 0) {
          deps.reply(`找不到「${sanitizeText(argument, 40)}」，可以到 YouTube 搜尋後貼上影片網址或 ID。`);
          return true;
        }
      }

      const song = songs[0]!;
      const withRequester: Song = {
        ...song,
        alternatives: songs.slice(1).filter((candidate) => !candidate.assetId).slice(0, 4).map(({ videoId, title, channelTitle, durationSec, thumbnailUrl }) => ({ videoId, title, channelTitle, durationSec, thumbnailUrl })),
        requestedBy: viewer
          ? { uniqueId: viewer.uniqueId, nickname: viewer.nickname, isVip: Boolean(viewer.isVip) }
          : undefined,
        source: song.assetId ? 'local' : parsed.kind === 'video' ? 'url' : 'search'
      };
      const result = deps.addToQueue(withRequester);
      deps.reply(result.message);
      return true;
    }
    default:
      return false;
  }
}

/** 判斷這則留言是否應被朗讀（指令型留言不朗讀，避免洗版） */
export function shouldReadAloud(comment: string, skipCommands: boolean): boolean {
  if (!comment.trim()) return false;
  if (skipCommands && (isCommandComment(comment) || parseCommand(comment).kind !== 'none')) return false;
  return true;
}
