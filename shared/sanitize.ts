/**
 * 輸入清理工具 —— 所有來自 TikTok 的留言、觀眾名稱、YouTube 標題
 * 一律視為不可信資料，進入顯示或語音前必須經過這裡處理。
 */

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export function stripControl(input: string): string {
  return input.replace(CONTROL_CHARS, '');
}

/** 移除 HTML 標籤並轉義，避免 XSS（圖層使用 innerHTML 時的安全防線） */
export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeText(input: unknown, maxLength = 500): string {
  const raw = stripControl(typeof input === 'string' ? input : String(input ?? ''));
  // 移除零寬字元與方向覆寫（常見的假訊息手法）
  const cleaned = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  const trimmed = cleaned.trim().replace(/\s{2,}/g, ' ');
  return trimmed.slice(0, maxLength);
}

/** 只允許安全的暱稱字元，避免偽造系統訊息 */
export function sanitizeNickname(input: unknown): string {
  const text = sanitizeText(input, 40);
  return text.replace(/[\r\n\t]/g, ' ').replace(/^(系統|管理員|小助手|system|admin)[:：]/i, '');
}

export function sanitizeUniqueId(input: unknown): string {
  return sanitizeText(input, 60)
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9._-]/g, '');
}

/** YouTube 影片 ID 驗證（嚴格的 11 碼英數與 -_） */
export function isValidVideoId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
}

export interface ParsedYouTubeUrl {
  kind: 'video' | 'playlist' | 'invalid';
  videoId?: string;
  playlistId?: string;
  startSec?: number;
}

export function parseYouTubeUrl(input: string): ParsedYouTubeUrl {
  const text = sanitizeText(input, 2000);
  if (!text) return { kind: 'invalid' };

  // 純 ID
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return { kind: 'video', videoId: text };

  let url: URL;
  try {
    url = new URL(text.startsWith('http') ? text : `https://${text}`);
  } catch {
    return { kind: 'invalid' };
  }

  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const allowed = ['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'youtube-nocookie.com'];
  if (!allowed.includes(host)) return { kind: 'invalid' };

  const start = url.searchParams.get('t') ?? url.searchParams.get('start');
  const startSec = start ? parseTimeParam(start) : undefined;

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0] ?? '';
    return isValidVideoId(id) ? { kind: 'video', videoId: id, startSec } : { kind: 'invalid' };
  }

  const v = url.searchParams.get('v');
  const list = url.searchParams.get('list');
  if (v && isValidVideoId(v)) return { kind: 'video', videoId: v, playlistId: list ?? undefined, startSec };
  if (list) return { kind: 'playlist', playlistId: list };
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'embed' && isValidVideoId(parts[1])) return { kind: 'video', videoId: parts[1] };
  if (parts[0] === 'shorts' && isValidVideoId(parts[1])) return { kind: 'video', videoId: parts[1] };
  return { kind: 'invalid' };
}

function parseTimeParam(value: string): number | undefined {
  if (/^\d+$/.test(value)) return Number(value);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!m) return undefined;
  const [, h, min, s] = m;
  const total = Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
  return total > 0 ? total : undefined;
}

/** 從留言中找出 YouTube 連結（點歌指令支援網址） */
export function extractYouTubeUrl(comment: string): string | null {
  const m = /(https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be|music\.youtube\.com)\/[^\s]+)/i.exec(comment);
  return m?.[1] ?? null;
}

export function containsProfanity(text: string, words: string[]): boolean {
  const lower = text.toLowerCase();
  return words.some((w) => {
    const word = w.trim().toLowerCase();
    return word.length > 0 && lower.includes(word);
  });
}

/** 髒話/敏感詞遮罩（語音朗讀前使用，避免唸出廣告或辱罵） */
export function maskSensitive(text: string, words: string[]): string {
  let out = text;
  for (const w of words) {
    const word = w.trim();
    if (!word) continue;
    const pattern = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    out = out.replace(pattern, '＊'.repeat(Math.min(word.length, 4)));
  }
  return out;
}

/** 過濾掉「指令型留言」，這類留言不朗讀（避免觀眾用指令洗語音） */
export function isCommandComment(text: string): boolean {
  const t = text.trim();
  if (/^[!！/／]/.test(t)) return true;
  if (/^(點歌|歌單|現在播放|取消點歌|切歌|跳過|暫停|播放|音量|靜音|幫助|指令)(?=$|[\s，,。！!？?])/.test(t)) return true;
  // 純網址或純表情
  if (/^(https?:\/\/\S+)$/.test(t)) return true;
  if (/^[\p{Emoji}\s]+$/u.test(t)) return true;
  return false;
}

/** 素材檔名安全化：防止路徑穿越（../../）與保留字元 */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base
    .replace(/[\u0000-\u001F<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  return cleaned || 'file';
}

/** 檢查解析後路徑是否仍位於允許的根目錄內 */
export function isInsideRoot(root: string, candidate: string): boolean {
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const normCandidate = candidate.replace(/\\/g, '/');
  return normCandidate === normRoot || normCandidate.startsWith(`${normRoot}/`);
}
