/**
 * 前端 API 客戶端
 * 權杖來自網址（首次載入時），之後改用 HttpOnly cookie，前端程式碼不保存金鑰。
 */

export const tokenFromUrl = (): string => {
  try {
    const raw = new URLSearchParams(window.location.search).get('t') ?? '';
    // 從網址複製時可能多帶空白或結尾斜線，統一清掉
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
};

const TOKEN = tokenFromUrl();

let token = TOKEN;

function headers(): Record<string, string> {
  return token ? { 'x-tla-token': token } : {};
}

export interface ApiError {
  ok: false;
  error?: string;
  code?: string;
  message?: string;
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: headers(), credentials: 'same-origin' });
  if (!res.ok) throw new Error(`請求失敗（${res.status}）`);
  return (await res.json()) as T;
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { ...headers(), 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body ?? {})
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `請求失敗（${res.status}）`);
  }
  return (await res.json()) as T;
}

/** 素材上傳：以原始二進位上傳，避免 multipart 解析與檔案偽裝問題 */
export async function uploadAsset(file: File): Promise<{ ok: boolean; asset?: { id: string; name: string }; code?: string; assets?: unknown[] }> {
  if (file.size > 60 * 1024 * 1024) return { ok: false, code: 'E_ASSET_TOO_LARGE' };
  const res = await fetch(`/api/assets/upload?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { ...headers(), 'content-type': 'application/octet-stream' },
    credentials: 'same-origin',
    body: await file.arrayBuffer()
  });
  return (await res.json()) as { ok: boolean; asset?: { id: string; name: string }; code?: string; assets?: unknown[] };
}

export function setToken(next: string): void {
  token = next;
}

export function websocketUrl(role: 'ui' | 'overlay' | 'audio', kind?: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const params = new URLSearchParams({ role, t: token });
  if (kind) params.set('kind', kind);
  return `${proto}://${window.location.host}/ws?${params.toString()}`;
}

declare global {
  interface Window {
    tla?: {
      platform: string;
      isDesktop: boolean;
      openExternal: (url: string) => Promise<void>;
      showItemInFolder: (path: string) => Promise<void>;
      quit: () => Promise<void>;
      getAppInfo: () => Promise<{
        version: string;
        dataDir: string;
        logDir: string;
        backupDir: string;
        platform: string;
        electron: string;
        chrome: string;
      }>;
      setAutoLaunch: (enabled: boolean) => Promise<{ ok: boolean }>;
      chooseFile: (kind: 'import-backup') => Promise<{ ok: boolean; file?: string }>;
      saveTextFile: (payload: { defaultName: string; content: string }) => Promise<{ ok: boolean; file?: string }>;
      checkUpdates: () => Promise<{ ok: boolean; message: string; detail?: string }>;
      restart: () => Promise<void>;
    };
  }
}

export const isDesktop = (): boolean => Boolean(window.tla?.isDesktop);
