/**
 * 圖層權杖的共用存取點
 *
 * 為什麼需要這個模組：圖層（LIVE Studio／OBS 的瀏覽器來源）載入圖片或影片素材時，
 * 是 <img>/<video> 直接抓 `/media/xxx`，無法帶自訂標頭。因此素材網址必須自帶圖層權杖。
 * 權杖在啟動時由 bootstrap 讀取（固定不變），其他服務透過這裡取得。
 */
let overlayToken = '';

export function setOverlayToken(token: string): void {
  overlayToken = token;
}

export function getOverlayToken(): string {
  return overlayToken;
}

/** 產生給圖層用的素材網址（含權杖） */
export function mediaUrl(id: string): string {
  return `/media/${encodeURIComponent(id)}?t=${encodeURIComponent(overlayToken)}`;
}
