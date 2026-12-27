import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AppSettings, OverlayKind } from '../../shared/types.js';
import { ensureDirs, overlayTokenFile } from './paths.js';
import { logger } from './logger.js';

/**
 * 圖層網址管理
 * 圖層是獨立的透明網頁，OBS 用「瀏覽器來源」載入；TikTok LIVE Studio 需要
 * 手動貼上（該軟體沒有對外自動化介面），系統會提供一鍵複製。
 */

export const OVERLAY_LABELS: Record<OverlayKind, string> = {
  entry: '進場動畫',
  gift: '送禮特效',
  nowplaying: '目前播放歌曲',
  queue: '待播歌單',
  comments: '即時留言',
  notifications: '直播通知'
};

export interface OverlayLink {
  kind: OverlayKind;
  label: string;
  url: string;
  width: number;
  height: number;
  enabled: boolean;
}

export function buildOverlayLinks(port: number, token: string, settings: AppSettings): OverlayLink[] {
  const kinds = Object.keys(OVERLAY_LABELS) as OverlayKind[];
  const base = `http://127.0.0.1:${port}`;
  return kinds.map((kind) => {
    const o = settings.overlays[kind];
    return {
      kind,
      label: OVERLAY_LABELS[kind],
      url: `${base}/overlay/view.html?type=${kind}&t=${encodeURIComponent(token)}&theme=${o.theme}&scale=${o.fontScale}&avatar=${o.showAvatar ? 1 : 0}`,
      width: o.w,
      height: o.h,
      enabled: o.enabled
    };
  });
}

/** 提供給 OBS 的來源尺寸建議（依直播方向） */
export function recommendedCanvas(settings: AppSettings): { width: number; height: number } {
  return settings.aspect === 'landscape' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
}

export function overlayUrlFor(links: OverlayLink[], kind: OverlayKind): string {
  return links.find((l) => l.kind === kind)?.url ?? '';
}


/**
 * 固定的圖層權杖
 *
 * LIVE Studio／OBS 的瀏覽器來源會「記住」網址，如果每次啟動都換權杖，
 * 使用者的圖層就會變成 403（也就是「昨天還好好的，今天全黑」）。
 * 因此圖層權杖只產生一次並存在資料夾內（僅本機可讀），之後固定不變。
 * 使用者仍可在「直播圖層管理」按「重新產生圖層網址」手動更換。
 */
export function getOrCreateOverlayToken(rotate = false): string {
  const file = overlayTokenFile();
  try {
    if (!rotate && fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (/^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
    }
  } catch {
    /* 讀取失敗就重新產生 */
  }
  const token = crypto.randomBytes(24).toString('base64url');
  try {
    ensureDirs();
    fs.writeFileSync(file, token, { mode: 0o600 });
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* Windows 上 chmod 無效，忽略 */
    }
  } catch (err) {
    logger.warn('overlays', `無法寫入圖層權杖檔：${String(err)}`);
  }
  return token;
}
