import { saveLicensedLyrics } from './lyrics-provider.js';
import { searchMusic } from './music-providers.js';
import type { EffectGroup, TtsEngine, Song } from '../../shared/types.js';
import { traceTikTok } from './tiktok-trace.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import { logger } from './logger.js';
import { songPermissions } from './song-permissions.js';
import { updater } from './updater.js';
import { pearManager } from './pear-manager.js';
import { DEFAULT_SONG_PERMISSION_SETTINGS, type SongAction, type ViewerIdentity } from '../../shared/song-permissions.js';
import { settings } from './settings.js';
import { vault, type SecretName } from './vault.js';
import { runtime } from './runtime.js';
import { songQueue } from './queue.js';
import { assets, MAX_ASSET_BYTES } from './assets.js';
import { youtube } from './youtube.js';
import { tts } from './tts.js';
import { obs } from './obs.js';
import { animations } from './animations.js';
import { buildOverlayLinks } from './overlays.js';
import { runDiagnostics, runRepair, reportToText } from './diagnostics.js';
import { createBackup, listBackups, restoreBackup } from './backup.js';
import { watchdog } from './watchdog.js';
import { simulator } from '../adapters/tiktok-simulator.js';
import { parseYouTubeUrl, sanitizeText, sanitizeUniqueId } from '../../shared/sanitize.js';
import { APP_VERSION, VOICE_CATALOG } from '../../shared/defaults.js';
import { setOverlayToken } from './localtoken.js';
import { soak } from './soak.js';
import { overlayTokenFile } from './paths.js';
import { runAllSelfTests, runOneSelfTest, reportToMarkdown } from './selftest.js';
import type { LiveEvent, LiveEventType, OverlayKind } from '../../shared/types.js';

/**
 * 本機服務（HTTP + WebSocket）
 * 安全設計（需求第 13 點）：
 *  - 只綁定 127.0.0.1，預設不開放公網
 *  - 每次啟動產生隨機權杖，所有 API 與 WebSocket 都需要權杖
 *  - 檢查 Host 標頭，阻擋 DNS rebinding
 *  - 靜態檔案路徑正規化，防止路徑穿越
 *  - 請求內容大小上限，上傳素材另外驗證格式與大小
 *  - 回應加上 CSP / nosniff 等標頭
 */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
};

type Role = 'ui' | 'overlay' | 'audio';

interface Client {
  socket: WebSocket;
  role: Role;
  overlayKind?: OverlayKind;
}

export interface ServerHandle {
  port: number;
  /** 控制台權杖（每次啟動更換，可操作所有 API） */
  token: string;
  /** 圖層權杖（固定不變，只能讀取圖層頁面與素材，不能呼叫 API） */
  overlayToken: string;
  /** 音訊主機權杖（每次啟動更換，只能載入音訊主機頁面與回報播放狀態） */
  audioToken: string;
  broadcast(target: 'ui' | 'overlay' | 'audio', type: string, data?: unknown): void;
  clientCount(): { ui: number; overlay: number; audio: number };
  close(): Promise<void>;
}

export interface ServerOptions {
  webRoot: string;
  preferredPort: number;
  /** 固定的圖層權杖（從資料夾讀取，重啟後不變，LIVE Studio / OBS 的網址才不會失效） */
  overlayToken?: string;
  onLog?: (line: unknown) => void;
}

export async function startServer(options: ServerOptions): Promise<ServerHandle> {
  const token = crypto.randomBytes(24).toString('base64url');
  const overlayToken = options.overlayToken ?? token;
  const audioToken = crypto.randomBytes(24).toString('base64url');

  /**
   * 權杖權限分級（安全需求：圖層權杖不得取得管理員操作權限）
   *   api      → 可呼叫所有 /api/*、也可載入圖層與音訊主機頁面
   *   overlay  → 只能載入 /overlay/*、/assets/*、/media/*，不能呼叫 /api/*
   *   audio    → 只能載入音訊主機頁面，並透過 WebSocket 回報播放狀態
   */
  const isApiToken = (v: string | null | undefined): boolean => normalizeToken(v) === token;
  const isOverlayToken = (v: string | null | undefined): boolean => isApiToken(v) || normalizeToken(v) === overlayToken;
  const isAudioToken = (v: string | null | undefined): boolean => isApiToken(v) || normalizeToken(v) === audioToken;

  const clients = new Set<Client>();

  /**
   * 預覽模式（TLA_PREVIEW=1）
   * ⚠️ 僅用於「在瀏覽器中預覽控制台」的開發／示範環境，讓反向代理的 Host 可以通過檢查。
   * 正式桌面版（electron/main.ts）永遠不會設定這個變數，
   * 因此打包後的程式仍然只接受 127.0.0.1 / localhost，且只綁定本機介面。
   */
  setOverlayToken(overlayToken);
  const previewMode = process.env.TLA_PREVIEW === '1';
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
  if (previewMode) {
    logger.warn('server', '預覽模式已啟用：允許代理主機並綁定 0.0.0.0（僅限開發預覽，正式版不會啟用）');
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!checkHost(req.headers.host)) {
      socket.destroy();
      return;
    }
    const role = (['ui', 'overlay', 'audio'].includes(url.searchParams.get('role') ?? '') ? url.searchParams.get('role') : 'ui') as Role;
    const wsToken = url.searchParams.get('t');
    const allowed =
      role === 'ui' ? isApiToken(wsToken) : role === 'overlay' ? isOverlayToken(wsToken) : isAudioToken(wsToken);
    if (!allowed) {
      logger.warn('server', `WebSocket 權杖權限不足（role=${role}），已拒絕`);
      socket.destroy();
      return;
    }
    if (role === 'audio' && [...clients].some((client) => client.role === 'audio' && client.socket.readyState === 1)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client: Client = { socket: ws, role };
      const kind = url.searchParams.get('kind');
      if (kind) client.overlayKind = kind as OverlayKind;
      clients.add(client);
      logger.info('server', `WebSocket 連線（${client.role}${client.overlayKind ? `/${client.overlayKind}` : ''}），目前 ${clients.size} 個`);
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as { type?: string; data?: unknown };
          if (!msg.type) return;
          handleClientMessage(client, msg.type, msg.data);
        } catch {
          /* 忽略格式錯誤的訊息（外部輸入一律視為不可信） */
        }
      });
      if (client.role === 'audio') runtime.setAudioHostConnected(true);
      runtime.setOverlayClients(Array.from(clients).filter((c) => c.role === 'overlay').length);
      ws.on('close', () => {
        clients.delete(client);
        if (client.role === 'audio') {
          const stillConnected = Array.from(clients).some((c) => c.role === 'audio');
          runtime.setAudioHostConnected(stillConnected);
        }
        runtime.setOverlayClients(Array.from(clients).filter((c) => c.role === 'overlay').length);
      });
      ws.on('error', () => {
        clients.delete(client);
        if (client.role === 'audio') runtime.setAudioHostConnected(Array.from(clients).some((c) => c.role === 'audio'));
        runtime.setOverlayClients(Array.from(clients).filter((c) => c.role === 'overlay').length);
      });
      ws.send(JSON.stringify({ type: 'hello', data: { role: client.role, version: APP_VERSION } }));
      if (client.role === 'audio') ws.send(JSON.stringify({ type: 'audio.output', data: settings.get().audio.outputDeviceId ?? '' }));
      // 連線後立即補上目前狀態，圖層不需要等下一次事件
      if (client.role === 'ui' || client.role === 'overlay') {
        ws.send(JSON.stringify({ type: 'status', data: runtime.status() }));
        ws.send(JSON.stringify({ type: 'nowplaying', data: runtime.nowPlayingState() }));
        if (client.role === 'ui') {
          ws.send(JSON.stringify({ type: 'events.snapshot', data: runtime.recentEvents(100) }));
          ws.send(JSON.stringify({ type: 'queue.snapshot', data: songQueue.snapshot() }));
        }
        if (client.role === 'overlay') {
          ws.send(JSON.stringify({ type: 'settings', data: { overlays: settings.get().overlays } }));
          ws.send(JSON.stringify({ type: 'music.queue', data: publicMusicQueue() }));
        }
      }
    });
  });

  function checkHost(hostHeader: string | undefined): boolean {
    if (!hostHeader) return previewMode;
    const host = hostHeader.split(':')[0] ?? '';
    if (allowedHosts.has(host) || allowedHosts.has(host.replace(/^\[|\]$/g, ''))) return true;
    if (!previewMode) return false;
    // 預覽模式的代理主機（例如 *.e2b.app）僅在開發預覽時放行
    return /(^|\.)e2b\.app$/.test(host) || /(^|\.)arena\./i.test(host) || host === '0.0.0.0';
  }

  function publicMusicQueue() {
    return songQueue.snapshot().items.filter((item) => item.status === 'queued')
      .map(({ id, title }) => ({ id, title }));
  }
  const publishMusicQueue = () => {
    broadcast('overlay', 'music.queue', publicMusicQueue());
    broadcast('ui', 'queue.snapshot', songQueue.snapshot());
  };
  songQueue.on('changed', publishMusicQueue);

  function broadcast(target: 'ui' | 'overlay' | 'audio', type: string, data?: unknown): void {
    const payload = JSON.stringify({ type, data });
    let delivered = 0;
    for (const client of clients) {
      if (client.role !== target) continue;
      if (client.socket.readyState === 1) {
        client.socket.send(payload);
        delivered += 1;
      }
    }
    if (target === 'ui' && type === 'event') {
      const event = data as { source?: string; type: string };
      if (event.source === 'tiktok') traceTikTok(delivered ? 'ws.sent' : 'ws.no-client', event.type);
    }
  }

  /**
   * 測試中心用的事件等待器
   * 只等待「客戶端實際回報」的事件，因此可以證明音訊主機／圖層真的有反應，
   * 而不是只看程式有沒有呼叫到某個函式。
   */
  const eventWaiters: Array<{
    types: string[];
    resolve: (m: { type: string; data?: unknown }) => void;
    match?: (data: unknown) => boolean;
  }> = [];

  function notifyWaiters(type: string, data: unknown): void {
    for (let i = eventWaiters.length - 1; i >= 0; i -= 1) {
      const waiter = eventWaiters[i]!;
      if (!waiter.types.includes(type)) continue;
      if (waiter.match && !waiter.match(data)) continue;
      {
        eventWaiters.splice(i, 1);
        waiter.resolve({ type, data });
      }
    }
  }

  /**
   * 等待某個角色的客戶端回報事件。
   * match 用來比對「是不是同一件事」——例如帶唯一 id 的動畫生命週期事件，
   * 避免把其他動畫或其他測試的事件誤判成通過（這正是舊版誤判 REAL_PASS 的根因）。
   */
  function waitForClientEvent(
    types: string[],
    timeoutMs: number,
    match?: (data: unknown) => boolean
  ): Promise<{ type: string; data?: unknown } | null> {
    return new Promise((resolve) => {
      const waiter = { types, resolve, match };
      eventWaiters.push(waiter);
      setTimeout(() => {
        const index = eventWaiters.indexOf(waiter);
        if (index >= 0) {
          eventWaiters.splice(index, 1);
          resolve(null);
        }
      }, timeoutMs);
    });
  }

  function selfTestContext() {
    return {
      platform: process.platform,
      port,
      overlayToken,
      overlayUrl: `http://127.0.0.1:${port}/overlay/view.html?t=${overlayToken}&type=entry`,
      clientCount: () => {
        const counts = { ui: 0, overlay: 0, audio: 0 };
        for (const client of clients) counts[client.role] += 1;
        return counts;
      },
      waitForAudioEvent: (types: string[], timeoutMs: number, match?: (data: unknown) => boolean) =>
        waitForClientEvent(types, timeoutMs, match),
      waitForOverlayEvent: (types: string[], timeoutMs: number, match?: (data: unknown) => boolean) =>
        waitForClientEvent(types, timeoutMs, match),
      emit: (target: 'ui' | 'overlay' | 'audio', type: string, data?: unknown) => {
        if (target === 'audio') {
          for (const client of clients) {
            if (client.role === 'audio' && client.socket.readyState === 1) client.socket.send(JSON.stringify({ type, data }));
          }
          return;
        }
        broadcast(target, type, data);
      }
    };
  }

  function handleClientMessage(client: Client, type: string, data: unknown): void {
    notifyWaiters(type, data);
    if (client.role === 'audio') {
      runtime.onAudioHostMessage(type, data);
      return;
    }
    if (client.role === 'overlay') {
      if (type === 'animation.ended') {
        animations.finish(String((data as { id?: string })?.id ?? ''), 'ended');
      }
      return;
    }
    // UI 端只允許送出「要求重新同步」這類唯讀訊息
    if (type === 'sync.request') {
      client.socket.send(JSON.stringify({ type: 'status', data: runtime.status() }));
      client.socket.send(JSON.stringify({ type: 'nowplaying', data: runtime.nowPlayingState() }));
    }
  }

  /* ----------------------------- HTTP 路由 ----------------------------- */

  async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    setSecurityHeaders(res);
    if (!checkHost(req.headers.host)) {
      res.writeHead(421).end('不允許的來源');
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);

    try {
      // 圖層與音訊主機頁面：以網址權杖驗證（OBS 瀏覽器來源無法帶自訂標頭）
      if (pathname.startsWith('/overlay/')) {
        if (!isOverlayToken(url.searchParams.get('t'))) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('連結已失效，請從控制台重新複製圖層網址');
          return;
        }
        await serveStatic(res, pathname);
        return;
      }

      if (pathname === '/audio-host.html') {
        res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
        if (!isAudioToken(url.searchParams.get('t'))) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('音訊主機連結無效');
          return;
        }
        await serveStatic(res, pathname);
        return;
      }

      // 前端程式與樣式（JS/CSS/圖示）不含任何資料，公開提供即可；
      // 真正的資料一律經由帶權杖的 WebSocket 與 /api 傳遞
      if (pathname.startsWith('/assets/') || pathname === '/favicon.ico' || pathname === '/icon.png') {
        await serveStatic(res, pathname);
        return;
      }

      if (pathname.startsWith('/media/')) {
        const headerToken = req.headers['x-tla-token'];
        const cookieToken = parseCookie(req.headers.cookie ?? '').token;
        const provided = url.searchParams.get('t') ?? (typeof headerToken === 'string' ? headerToken : cookieToken);
        // 圖層與「音訊主機」都需要讀素材（音效、本機音樂），控制台權杖亦可
        if (!isOverlayToken(provided) && !isAudioToken(provided)) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('權杖無效');
          return;
        }
        const id = pathname.slice('/media/'.length);
        const file = assets.filePath(id);
        if (!file) {
          res.writeHead(404).end('not found');
          return;
        }
        const record = assets.get(id);
        res.writeHead(200, {
          'content-type': record?.mime ?? 'application/octet-stream',
          'cache-control': 'public, max-age=3600'
        });
        fs.createReadStream(file).pipe(res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        // 主控台 API 一律需要權杖
        const headerToken = req.headers['x-tla-token'];
        const cookie = parseCookie(req.headers.cookie ?? '');
        const provided = typeof headerToken === 'string' ? headerToken : (cookie.token ?? '');
        // 只有控制台權杖（api）可以呼叫管理 API；圖層權杖一律拒絕
        if (!isApiToken(provided)) {
          res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ ok: false, error: '未授權' }));
          return;
        }
        await handleApi(req, res, pathname, url);
        return;
      }

      if (previewMode && req.method === 'GET' && pathname === '/' && !url.searchParams.get('t')) {
        // 使用相對路徑，讓反向代理（預覽）也能正確導向
        res.writeHead(302, { location: `/?t=${encodeURIComponent(token)}` }).end();
        return;
      }

      // 主控台頁面：先驗證權杖並寫入 cookie，之後前端 fetch 會自動帶上
      if (isApiToken(url.searchParams.get('t'))) {
        res.setHeader('set-cookie', `token=${token}; Path=/; HttpOnly; SameSite=Strict`);
      }
      await serveStatic(res, pathname === '/' ? '/index.html' : pathname);
    } catch (err) {
      const tooLarge = String((err as Error)?.message ?? '').includes('太大') || String((err as Error)?.message ?? '').includes('過大');
      logger.warn('server', `請求未完成（${pathname}）：${String((err as Error)?.message ?? err)}`);
      // 超過大小上限時必須關閉連線，否則未讀取的內容會佔住連線
      res.setHeader('connection', 'close');
      if (!res.headersSent) {
        res.writeHead(tooLarge ? 413 : 500, { 'content-type': 'application/json; charset=utf-8' });
      }
      res.end(
        JSON.stringify({
          ok: false,
          code: tooLarge ? 'E_ASSET_TOO_LARGE' : 'E_UNKNOWN',
          error: tooLarge ? '檔案太大（上限 60 MB）' : '系統發生錯誤，請按「一鍵修復」'
        })
      );
      req.destroy();
    }
  }

  /** 使用者從網址複製時偶爾會多帶空白或結尾斜線，這裡統一清掉（不放寬權杖比對） */
  function normalizeToken(value: string | null | undefined): string {
    return (value ?? '').trim().replace(/\/+$/, '');
  }

  async function serveStatic(res: http.ServerResponse, pathname: string): Promise<void> {
    const root = path.resolve(options.webRoot);
    const candidate = path.resolve(root, `.${pathname}`);
    if (!candidate.startsWith(root)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    let target = candidate;
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      target = path.join(root, 'index.html');
    }
    if (!fs.existsSync(target)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('找不到頁面');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=300'
    });
    fs.createReadStream(target).pipe(res);
  }


  /**
   * LIVE Studio 一鍵檢查（給沒有工程背景的使用者）
   * 每一項都基於真實訊號：本機服務是否回應、圖層是否真的連上、音訊主機是否在線、權杖是否固定。
   * 無法在本機驗證的部分（例如 LIVE Studio 畫面是否真的透明）會明確標成「需人工確認」，不會假裝通過。
   */
  async function liveStudioCheck(): Promise<{
    ok: boolean;
    verdict: 'ready' | 'action_needed';
    items: Array<{ id: string; title: string; state: 'pass' | 'action' | 'manual'; detail: string; howTo?: string }>;
  }> {
    const items: Array<{ id: string; title: string; state: 'pass' | 'action' | 'manual'; detail: string; howTo?: string }> = [];
    const counts = runtime.status().serviceStates ?? {};

    // 1. 本機服務（固定網址的基礎）
    try {
      const res = await fetch(`http://127.0.0.1:${port}/overlay/view.html?t=${encodeURIComponent(overlayToken)}&type=entry`);
      const text = await res.text();
      const ok = res.ok && text.includes('id="stage"');
      items.push({
        id: 'overlay.page',
        title: '本機圖層網址可以開啟',
        state: ok ? 'pass' : 'action',
        detail: ok ? `已回應 ${res.status}，頁面含圖層舞台（${text.length} bytes）` : `回應 ${res.status}，頁面內容不完整`,
        howTo: ok ? undefined : '請重新啟動直播助手，然後回到「直播圖層管理」重新複製網址'
      });
    } catch (err) {
      items.push({
        id: 'overlay.page',
        title: '本機圖層網址可以開啟',
        state: 'action',
        detail: `無法連線：${String((err as Error)?.message ?? err)}`,
        howTo: '請確認直播助手還在執行（右下角系統匣圖示）'
      });
    }

    // 2. 權杖固定（LIVE Studio 記住的網址不會失效）
    const tokenFile = overlayTokenFile();
    const stable = fs.existsSync(tokenFile);
    items.push({
      id: 'overlay.token',
      title: '圖層網址固定不變（重開程式也不用重貼）',
      state: stable ? 'pass' : 'action',
      detail: stable ? '圖層權杖已存在資料夾，重啟後網址不變' : '找不到圖層權杖檔，網址可能在重啟後改變',
      howTo: stable ? undefined : '請按「直播圖層管理 → 重新整理圖層」'
    });

    // 3. 圖層是否真的連上（LIVE Studio 或瀏覽器）
    const overlayState = counts.overlays;
    const connected = overlayState?.state8 === 'running';
    items.push({
      id: 'overlay.connected',
      title: '有圖層正在接收（LIVE Studio 或瀏覽器）',
      state: connected ? 'pass' : 'action',
      detail: connected ? overlayState?.evidence ?? '已連線' : overlayState?.evidence ?? '目前沒有圖層連線',
      howTo: connected ? undefined : '在 LIVE Studio 新增「瀏覽器」來源，貼上圖層網址（寬 1080、高 1920）'
    });

    // 4. 音訊主機（觀眾聽得到聲音的前提）
    const audioState = counts.audio;
    items.push({
      id: 'audio.host',
      title: '音樂播放器（音訊主機）正在執行',
      state: audioState?.state8 === 'running' ? 'pass' : 'action',
      detail: audioState?.evidence ?? '音訊主機未連線',
      howTo: audioState?.state8 === 'running' ? undefined : '桌面版會自動開啟「音樂播放器」視窗，請不要關掉它'
    });

    // 5. 透明背景與動畫：可以在瀏覽器客觀確認，但 LIVE Studio 畫面仍需人工看一眼
    items.push({
      id: 'overlay.transparency',
      title: '透明背景與動畫（需人工看一眼）',
      state: 'manual',
      detail: '圖層頁面本身是透明背景、只畫動畫；LIVE Studio 是否把它疊在畫面上，只有你看得到',
      howTo: '到「動畫特效管理」按「進場」預覽，確認 LIVE Studio 畫面出現動畫且沒有人工黑底'
    });

    // 6. 聲音進直播
    items.push({
      id: 'audio.capture',
      title: '直播軟體有沒有收到助手的聲音（需人工確認）',
      state: 'manual',
      detail: '助手聲音來自「音樂播放器」視窗；LIVE Studio 需要在音訊來源加入桌面音訊或該應用程式音訊',
      howTo: 'LIVE Studio → 新增來源 → 音訊 → 選擇「桌面音訊」或「應用程式音訊（直播助手）」，再用「語音朗讀 → 試聽」確認'
    });

    const actionNeeded = items.some((item) => item.state === 'action');
    return { ok: !actionNeeded, verdict: actionNeeded ? 'action_needed' : 'ready', items };
  }

  async function handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    url: URL
  ): Promise<void> {
    const json = (status: number, payload: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(payload));
    };

    if (req.method === 'GET') {
      switch (pathname) {
        case '/api/song-permissions':
          json(200, { ok: true, settings: songPermissions.getSettings(), auditLog: songPermissions.getAuditLog(100) });
          return;
        case '/api/updater':
          json(200, { ok: true, state: updater.getState() });
          return;
        case '/api/pear/status':
          json(200, { ok: true, status: pearManager.status(), download: pearManager.getDownloadState(), busy: pearManager.busy });
          return;
        case '/api/bootstrap':
          json(200, {
            ok: true,
            version: APP_VERSION,
            settings: settings.get(),
            vault: vault.summary(),
            status: runtime.status(),
            nowPlaying: runtime.nowPlayingState(),
            queue: songQueue.snapshot(),
            overlays: buildOverlayLinks(port, overlayToken, settings.get()),
            voices: VOICE_CATALOG,
            assets: assets.list(),
            watchdog: watchdog.current(),
            events: runtime.recentEvents(60),
            notifications: runtime.recentNotifications(),
            simulator: settings.get().tiktok.adapter === 'simulator'
          });
          return;
        case '/api/status':
          json(200, { ok: true, status: runtime.status(), nowPlaying: runtime.nowPlayingState() });
          return;
        case '/api/animation/status':
          json(200, { ok: true, stats: animations.stats() });
          return;
        case '/api/queue':
          json(200, { ok: true, queue: songQueue.snapshot() });
          return;
        case '/api/events':
          json(200, { ok: true, events: runtime.recentEvents(100) });
          return;
        case '/api/logs':
          json(200, { ok: true, lines: logger.lines().slice(-200) });
          return;
        case '/api/backups':
          json(200, { ok: true, backups: listBackups() });
          return;
        case '/api/livestudio/check': {
          const result = await liveStudioCheck();
          json(200, { ...result, ok: result.ok });
          return;
        }
        case '/api/soak/status': {
          json(200, { ok: true, status: soak.status(), lastReport: soak.lastReport() });
          return;
        }
        case '/api/selftest': {
          const report = await runAllSelfTests(selfTestContext());
          json(200, { ok: true, report });
          return;
        }
        case '/api/soak/report': {
          const report = soak.lastReport();
          if (!report) {
            json(200, { ok: false, message: '還沒有任何穩定度測試報告' });
            return;
          }
          json(200, { ok: true, report, markdown: soak.reportMarkdown(report) });
          return;
        }
        case '/api/diagnostics':
          json(200, { ok: true, report: await runDiagnostics(port) });
          return;
        default:
          json(404, { ok: false, error: '找不到這個功能' });
          return;
      }
    }

    if (req.method === 'POST') {
      // 素材上傳走原始二進位（不解析 multipart，降低攻擊面）
      if (pathname === '/api/assets/upload') {
        const name = url.searchParams.get('name') ?? 'asset';
        const buffer = await readRaw(req, MAX_ASSET_BYTES);
        const result = assets.save(name, buffer);
        if (!result.ok) {
          json(400, { ok: false, code: result.code });
          return;
        }
        json(200, { ok: true, asset: result.asset, assets: assets.list() });
        return;
      }

      const body = await readJson(req);
      switch (pathname) {
        case '/api/settings': {
          const next = settings.patch(body);
          if (next.audio) {
            runtime.onAudioHostMessage('settings.applied', null);
            broadcast('audio', 'audio.output', next.audio.outputDeviceId ?? '');
          }
          broadcast('ui', 'settings', next);
          broadcast('overlay', 'settings', { overlays: next.overlays });
          json(200, { ok: true, settings: next });
          return;
        }
        case '/api/settings/reset': {
          const { createDefaultSettings } = await import('../../shared/defaults.js');
          const next = settings.replace(createDefaultSettings());
          json(200, { ok: true, settings: next });
          return;
        }
        case '/api/song-permissions': {
          const next = songPermissions.updateSettings(body as Record<string, unknown>);
          broadcast('ui', 'song-permissions', next);
          json(200, { ok: true, settings: next, auditLog: songPermissions.getAuditLog(100) });
          return;
        }
        case '/api/song-permissions/reset': {
          const next = songPermissions.updateSettings(DEFAULT_SONG_PERMISSION_SETTINGS);
          broadcast('ui', 'song-permissions', next);
          json(200, { ok: true, settings: next, auditLog: songPermissions.getAuditLog(100) });
          return;
        }
        case '/api/song-permissions/simulate': {
          const payload = body as { identity?: ViewerIdentity; action?: SongAction };
          if (!payload?.identity || !payload?.action) {
            json(400, { ok: false, error: '缺少模擬身分或操作參數' });
            return;
          }
          const decision = songPermissions.checkPermission(payload.identity, payload.action, { recordAudit: true });
          json(200, { ok: true, decision, auditLog: songPermissions.getAuditLog(100) });
          return;
        }
        case '/api/updater/check': {
          const state = await updater.checkForUpdates();
          broadcast('ui', 'updater', state);
          json(200, { ok: true, state });
          return;
        }
        case '/api/updater/configure': {
          const state = updater.configure(body as { channel?: 'stable' | 'beta'; autoCheck?: boolean; autoDownload?: boolean });
          broadcast('ui', 'updater', state);
          json(200, { ok: true, state });
          return;
        }
        case '/api/updater/download': {
          json(200, { state: await updater.downloadUpdate() });
          return;
        }
        case '/api/updater/install': {
          const result = updater.installUpdateNow();
          json(result.ok ? 200 : 409, { ...result, state: updater.getState() });
          return;
        }
        case '/api/updater/restart-check': {
          json(200, { ok: true, ...updater.canRestartToInstall(), state: updater.getState() });
          return;
        }
        case '/api/pear/repair': {
          const accepted = pearManager.repair((body as { force?: boolean })?.force === true);
          json(202, { ok: true, accepted, busy: pearManager.busy });
          return;
        }
        case '/api/pear/cancel': {
          pearManager.cancelDownload();
          json(200, { ok: true });
          return;
        }
        case '/api/music/lyrics': {
          const { trackId, text, authorized } = body as { trackId?: string; text?: unknown; authorized?: boolean };
          const song = runtime.nowPlayingState().item;
          const ok = Boolean(song && song.id === trackId && typeof text === 'string' && text.length <= 60_000 &&
            (!text.trim() || authorized === true) && saveLicensedLyrics(song, text));
          if (ok) {
            const data = runtime.nowPlayingState();
            broadcast('ui', 'nowplaying', data);
            broadcast('overlay', 'nowplaying', data);
          }
          json(200, { ok, message: ok ? '歌詞已更新' : '請確認曲目、LRC 時間標記與直播顯示授權' });
          return;
        }
        case '/api/music/search': {
          const query = sanitizeText((body as { query?: unknown })?.query, 200);
          if (!query) {
            json(400, { ok: false, error: '搜尋關鍵字不得為空' });
            return;
          }
          const source = (body as { source?: unknown })?.source === 'local' ? 'local' : 'auto';
          const result = await searchMusic(query, source);
          json(200, { ...result, source: source === 'local' ? 'local' : 'pear' });
          return;
        }
        case '/api/assistant/start': {
          const result = await runtime.start();
          json(200, { ok: result.ok, messages: result.messages, status: runtime.status() });
          return;
        }
        case '/api/assistant/stop': {
          await runtime.stop();
          json(200, { ok: true, status: runtime.status() });
          return;
        }
        case '/api/queue/skip': {
          runtime.skipCurrent('控制台操作');
          json(200, { ok: true, queue: songQueue.snapshot(), nowPlaying: runtime.nowPlayingState() });
          return;
        }
        case '/api/queue/previous': {
          const ok = runtime.replayPrevious();
          json(200, { ok, message: ok ? '正在重播上一首' : '沒有可重播的上一首，或佇列已滿',
            queue: songQueue.snapshot(), nowPlaying: runtime.nowPlayingState() });
          return;
        }
        case '/api/queue/pause': {
          runtime.pauseMusic();
          json(200, { ok: true, nowPlaying: runtime.nowPlayingState() });
          return;
        }
        case '/api/queue/resume': {
          runtime.resumeMusic();
          json(200, { ok: true, nowPlaying: runtime.nowPlayingState() });
          return;
        }
        case '/api/queue/volume': {
          const volume = Number((body as { volume?: number })?.volume ?? 70);
          runtime.setMusicVolume(volume);
          json(200, { ok: true, volume });
          return;
        }
        case '/api/queue/add': {
          const { query, url: videoUrl, assetId, uniqueId, nickname, mode, selection } = body as {
            query?: string;
            url?: string;
            assetId?: string;
            uniqueId?: string;
            nickname?: string;
            mode?: 'now' | 'next' | 'queue';
            selection?: Pick<Song, 'videoId' | 'title' | 'channelTitle' | 'durationSec' | 'thumbnailUrl'>;
          };
          let songs: Awaited<ReturnType<typeof youtube.search>>['songs'] = [];
          if (assetId) {
            // 本機音樂：使用者自己的授權音樂檔，不經 YouTube（合規的純背景音樂方案）
            const asset = assets.get(assetId);
            if (!asset || !String(asset.mime).startsWith('audio/')) {
              json(200, { ok: false, message: '這個素材不是音樂檔（支援 mp3／wav／m4a）' });
              return;
            }
            songs = [
              {
                id: `local-${asset.id}`,
                videoId: '',
                assetId: asset.id,
                title: asset.name,
                channelTitle: '本機音樂（已授權素材）',
                durationSec: 0,
                thumbnailUrl: '',
                source: 'local',
                addedAt: Date.now()
              } as unknown as Awaited<ReturnType<typeof youtube.search>>['songs'][number]
            ];
          } else if (selection && typeof selection.videoId === 'string' && /^[\w-]{11}$/.test(selection.videoId)) {
            songs = [{
              id: selection.videoId, videoId: selection.videoId,
              title: sanitizeText(selection.title, 200) || selection.videoId,
              channelTitle: sanitizeText(selection.channelTitle, 100),
              durationSec: Number.isFinite(selection.durationSec) ? Math.max(0, selection.durationSec) : 0,
              thumbnailUrl: typeof selection.thumbnailUrl === 'string' && /^https:\/\//i.test(selection.thumbnailUrl) ? selection.thumbnailUrl : '',
              source: 'search', addedAt: Date.now()
            }];
          } else if (videoUrl || query) {
            const input = videoUrl || query || '';
            const parsed = parseYouTubeUrl(input);
            if (parsed.kind === 'video' && parsed.videoId) {
              const song = await youtube.lookupVideo(parsed.videoId);
              if (song) songs = [song];
            } else if (!videoUrl && parsed.kind !== 'playlist' && !/^https?:\/\//i.test(input.trim())) {
              const result = await searchMusic(input);
              songs = result.songs;
              if (!songs.length) {
                json(200, { ok: false, manualSearch: true, message: result.error ?? 'Pear 找不到符合的歌曲。你也可以貼上影片網址或 ID。' });
                return;
              }
            }
          }
          if (!songs.length) {
            json(200, { ok: false, message: '找不到符合的歌曲' });
            return;
          }

          const s = settings.get();
          const result = songQueue.add(
            {
              ...songs[0]!,
              alternatives: songs.slice(1, 5).map(({ videoId, title, channelTitle, durationSec, thumbnailUrl }) => ({ videoId, title, channelTitle, durationSec, thumbnailUrl })),
              requestedBy: uniqueId
                ? {
                    uniqueId: sanitizeUniqueId(uniqueId),
                    nickname: sanitizeText(nickname ?? uniqueId, 40),
                    isVip: settings.isVip(uniqueId)
                  }
                : undefined
            },
            {
              autoApprove: selection && !uniqueId ? true : s.youtube.autoApprove,
              vipPriority: s.youtube.vipPriority,
              maxPerUser: s.youtube.maxPerUser,
              maxDurationSec: s.youtube.maxDurationSec,
              duplicateFilter: s.youtube.duplicateFilter,
              blacklistKeywords: s.youtube.blacklistKeywords,
              cooldownSec: s.youtube.cooldownSec,
              profanityWords: s.profanityWords,
              isVip: (id) => settings.isVip(id),
              isBlacklisted: (id) => settings.isBlacklisted(id)
            }
          );
          if (result.ok && !result.needsApproval) {
            if (mode === 'now' || mode === 'next') songQueue.playNext(result.item.id);
            if (mode === 'now' && runtime.nowPlayingState().item) runtime.skipCurrent('主播立即播放');
            else if (!runtime.nowPlayingState().item) runtime.playNext();
          }
          json(200, { ok: result.ok, message: result.ok ? result.message : result.reason, queue: songQueue.snapshot() });
          return;
        }
        case '/api/queue/remove': {
          const id = String((body as { id?: string })?.id ?? '');
          if (id && runtime.nowPlayingState().item?.id === id) {
            runtime.skipCurrent('主播移除目前歌曲');
            json(200, { ok: true, queue: songQueue.snapshot() });
          } else json(200, { ok: songQueue.remove(id), queue: songQueue.snapshot() });
          return;
        }
        case '/api/queue/approve': {
          const id = String((body as { id?: string })?.id ?? '');
          const approved = songQueue.approve(id);
          if (approved && !runtime.nowPlayingState().item) runtime.playNext();
          json(200, { ok: approved, queue: songQueue.snapshot() });
          return;
        }
        case '/api/queue/reject': {
          const id = String((body as { id?: string })?.id ?? '');
          json(200, { ok: songQueue.reject(id), queue: songQueue.snapshot() });
          return;
        }
        case '/api/queue/reorder': {
          const ids = (body as { ids?: string[] })?.ids ?? [];
          json(200, { ok: songQueue.reorder(ids.map(String)), queue: songQueue.snapshot() });
          return;
        }
        case '/api/queue/clear': {
          songQueue.clearQueue(true);
          if ((body as { waitingOnly?: boolean })?.waitingOnly === true) {
            json(200, { ok: true, queue: songQueue.snapshot() });
            return;
          }
          // 清空歌單時也要停止目前播放，否則會停在舊歌、新點的歌不會開始
          runtime.skipCurrent('清空歌單', false);
          json(200, { ok: true, queue: songQueue.snapshot() });
          return;
        }
        case '/api/tts/test': {
          const text = sanitizeText((body as { text?: string })?.text ?? '語音朗讀測試', 120);
          runtime.testVoice(text);
          json(200, { ok: true });
          return;
        }
        case '/api/tts/preview': {
          const { engine, voiceId, text } = body as { engine?: string; voiceId?: string; text?: string };
          const id = runtime.speak(sanitizeText(text ?? '你好，這是語音試聽', 120), 'test', {}, {
            ...(typeof engine === 'string' && ['edge', 'google', 'azure', 'windows', 'webspeech'].includes(engine)
              ? { engine: engine as TtsEngine } : {}),
            ...(typeof voiceId === 'string' ? { voiceId } : {})
          });
          json(200, { ok: Boolean(id), id });
          return;
        }
        case '/api/animation/trigger': {
          const { trigger, uniqueId, nickname, ruleId } = body as { trigger?: string; uniqueId?: string; nickname?: string; ruleId?: string };
          const id = runtime.testAnimation(
            trigger ?? 'member',
            uniqueId ? { uniqueId: sanitizeUniqueId(uniqueId), nickname: sanitizeText(nickname ?? uniqueId, 40) } : undefined,
            ruleId
          );
          json(200, { ok: Boolean(id), id, message: id ? '已送出一次特效' : '特效已停用或佇列已滿' });
          return;
        }
        case '/api/animation/stop-test': {
          if (soak.isRunning()) soak.stop('已停止測試');
          if (settings.get().tiktok.adapter === 'simulator') await simulator.disconnect();
          animations.clearAll(true);
          json(200, { ok: true, stats: animations.stats() });
          return;
        }
        case '/api/animation/clear': {
          animations.clearAll();
          json(200, { ok: true, stats: animations.stats() });
          return;
        }
        case '/api/effect/preview': {
          const { group, ruleId } = body as { group: EffectGroup; ruleId?: string };
          const ok = ['member','vip_member','gift'].includes(group) && runtime.testEffect(group, ruleId);
          json(200, { ok, message: ok ? '已送出試聽' : !runtime.isAudioHostConnected() ? '音訊主機未連線' : '該音效已停用或找不到素材' });
          return;
        }
        case '/api/animation/rules': {
          const rules = (body as { rules?: unknown })?.rules;
          const next = settings.patch({ animations: rules });
          json(200, { ok: true, animations: next.animations });
          return;
        }
        case '/api/assets/remove': {
          const id = String((body as { id?: string })?.id ?? '');
          json(200, { ok: assets.remove(id), assets: assets.list() });
          return;
        }
        case '/api/obs/connect': {
          const result = await obs.connect(settings.get().obs);
          json(200, result);
          return;
        }
        case '/api/obs/test': {
          const { password } = body as { password?: string };
          const result = await obs.testConnection(settings.get().obs, password);
          json(200, result);
          return;
        }
        case '/api/obs/sync': {
          const links = buildOverlayLinks(port, overlayToken, settings.get());
          obs.setOverlayUrls(Object.fromEntries(links.map((l) => [l.kind, l.url])) as never);
          const result = await obs.syncOverlays();
          json(200, result);
          return;
        }
        case '/api/obs/refresh': {
          json(200, { ok: await obs.refreshOverlays() });
          return;
        }
        case '/api/secrets': {
          const { name, value } = body as { name?: string; value?: string };
          const allowed: SecretName[] = [
            'youtubeApiKey',
            'googleTtsApiKey',
            'azureTtsKey',
            'azureTtsRegion',
            'obsPassword',
            'tiktokSessionId'
          ];
          if (!name || !allowed.includes(name as SecretName)) {
            json(400, { ok: false, error: '不支援的欄位' });
            return;
          }
          vault.set(name as SecretName, String(value ?? ''));
          json(200, { ok: true, vault: vault.summary(), settings: settings.patch({}) });
          return;
        }
        case '/api/youtube/test-key': {
          const { key } = body as { key?: string };
          const result = await youtube.testApiKey(String(key ?? vault.get('youtubeApiKey')));
          if (result.ok && key) vault.set('youtubeApiKey', key);
          json(200, result);
          return;
        }
        case '/api/youtube/import-playlist': {
          const { url: playlistUrl } = body as { url?: string };
          const songs = await youtube.importPlaylist(String(playlistUrl ?? ''));
          json(200, { ok: songs.length > 0, songs });
          return;
        }
        case '/api/vip/add':
        case '/api/vip/remove': {
          const uniqueId = sanitizeUniqueId((body as { uniqueId?: string })?.uniqueId ?? '');
          const next =
            pathname === '/api/vip/add' ? settings.addVip(uniqueId) : settings.removeVip(uniqueId);
          json(200, { ok: true, settings: next });
          return;
        }
        case '/api/blacklist/add':
        case '/api/blacklist/remove': {
          const uniqueId = sanitizeUniqueId((body as { uniqueId?: string })?.uniqueId ?? '');
          const list = pathname.endsWith('/add')
            ? Array.from(new Set([...settings.get().blacklistViewers, uniqueId])).filter(Boolean)
            : settings.get().blacklistViewers.filter((v) => v !== uniqueId);
          const next = settings.patch({ blacklistViewers: list });
          json(200, { ok: true, settings: next });
          return;
        }
        case '/api/admin/add':
        case '/api/admin/remove': {
          const uniqueId = sanitizeUniqueId((body as { uniqueId?: string })?.uniqueId ?? '');
          const list = pathname.endsWith('/add')
            ? Array.from(new Set([...settings.get().adminViewers, uniqueId])).filter(Boolean)
            : settings.get().adminViewers.filter((v) => v !== uniqueId);
          const next = settings.patch({ adminViewers: list });
          json(200, { ok: true, settings: next });
          return;
        }
        case '/api/tiktok/probe': {
          const username = sanitizeUniqueId((body as { username?: string })?.username ?? settings.get().tiktok.username);
          const { TikTokConnectorAdapter } = await import('../adapters/tiktok-connector.js');
          const probe = await new TikTokConnectorAdapter().probe(username);
          json(200, { ok: true, ...probe });
          return;
        }
        case '/api/simulate': {
          if (runtime.isRunning() && settings.get().tiktok.adapter !== 'simulator') {
            json(409, { ok: false, message: '正式直播執行中，請先停止助手並切換到模擬模式' });
            return;
          }
          const { type, comment, uniqueId, nickname, giftName, count } = body as {
            type?: LiveEventType;
            comment?: string;
            uniqueId?: string;
            nickname?: string;
            giftName?: string;
            count?: number;
          };
          if ((type as string) === 'burst') {
            const accepted = simulator.burst(Number(count ?? 100));
            json(200, { ok: true, accepted, stats: (await import('./bus.js')).bus.stats() });
            return;
          }
          const { accepted, ...event } = simulator.emit(type ?? 'comment', {
            comment: comment ?? '模擬留言：主播好',
            giftName: giftName ?? '熊貓',
            comboCount: Number(count ?? 1),
            viewer: {
              uniqueId: uniqueId ?? 'sim_tester',
              nickname: nickname ?? '模擬觀眾'
            }
          });
          json(200, { ok: accepted, accepted, event });
          return;
        }
        case '/api/selftest/run': {
          const id = String((body as { id?: string })?.id ?? '');
          const check = await runOneSelfTest(id, selfTestContext());
          json(200, { ok: check.status !== 'FAIL', check });
          return;
        }
        case '/api/start-all': {
          const s = settings.get();
          const notes: Array<{ level: 'ok' | 'warn' | 'blocked'; text: string }> = [];
          // 真的啟動執行流程（事件 → 動畫／語音／點歌）
          if (!runtime.isRunning()) await runtime.start();
          notes.push({ level: 'ok', text: '直播助手已啟動（事件處理、動畫、語音、點歌都會運作）' });

          if (s.tiktok.adapter === 'simulator') {
            notes.push({ level: 'warn', text: '目前是模擬直播模式：所有事件都是系統產生的，不代表真實 TikTok 連線' });
          } else if (!s.tiktok.username) {
            notes.push({ level: 'blocked', text: '尚未設定 TikTok 帳號，真實事件不會進來（可先用模擬模式預覽）' });
          } else {
            const tiktok = runtime.status().tiktok;
            notes.push({ level: tiktok.state === 'connected' ? 'ok' : 'warn',
              text: tiktok.state === 'connected' ? `TikTok 已連線：@${s.tiktok.username}`
                : `TikTok 尚未連線：${tiktok.detail}` });

          }

          if (!s.tts.enabled) {
            notes.push({ level: 'warn', text: '語音朗讀目前關閉：留言不會被唸出來，可在「語音朗讀」頁開啟' });
          } else if (!runtime.isAudioHostConnected()) {
            notes.push({ level: 'warn', text: '音訊主機（音樂播放器視窗）沒有連上，語音與音樂不會有聲音' });
          } else {
            notes.push({ level: 'ok', text: `語音朗讀已啟用（引擎：${tts.stats().activeEngine}）` });
          }

          if (!s.youtube.enabled) {
            notes.push({ level: 'warn', text: '音樂播放目前關閉，可在系統設定開啟' });
          } else if (pearManager.status().connected) {
            notes.push({ level: 'ok', text: 'Pear Desktop 已連線，可免金鑰搜尋歌曲' });
          } else {
            notes.push({ level: 'warn', text: pearManager.status().lastError ??
              (pearManager.busy ? 'Pear Desktop 正在初始化，可到音樂播放器查看進度' : 'Pear 尚未連線，可到音樂播放器執行修復') });
          }

          if ((runtime.status().serviceStates?.overlays?.state8 ?? '') !== 'running') {
            notes.push({ level: 'blocked', text: '還沒有圖層連線：請把圖層網址貼到 LIVE Studio（「直播圖層管理」有 4 步教學）' });
          } else {
            notes.push({ level: 'ok', text: `圖層已連線：${runtime.status().overlays.connectedClients} 個` });
          }

          runtime.pushStatus();
          json(200, { ok: true, notes, status: runtime.status() });
          return;
        }
        case '/api/soak/start': {
          const { hours } = body as { hours?: number };
          const result = soak.start(Number(hours ?? 1));
          json(200, { ok: result.ok, message: result.message, status: result.status });
          return;
        }
        case '/api/soak/stop': {
          const report = soak.stop('使用者按下停止');
          json(200, { ok: true, report, markdown: soak.reportMarkdown(report) });
          return;
        }
        case '/api/selftest/report': {
          const report = await runAllSelfTests(selfTestContext());
          json(200, { ok: true, text: reportToMarkdown(report), report });
          return;
        }
        case '/api/diagnostics/repair': {
          const result = await runRepair();
          json(200, { ok: result.ok, actions: result.actions, report: await runDiagnostics(port) });
          return;
        }
        case '/api/diagnostics/report': {
          const report = await runDiagnostics(port);
          json(200, { ok: true, text: reportToText(report), report });
          return;
        }
        case '/api/backup/create': {
          const includeAssets = Boolean((body as { includeAssets?: boolean })?.includeAssets);
          json(200, { ok: true, backup: createBackup(includeAssets), backups: listBackups() });
          return;
        }
        case '/api/backup/restore': {
          const file = String((body as { file?: string })?.file ?? '');
          const result = restoreBackup(file);
          json(200, { ...result, settings: settings.get() });
          return;
        }
        case '/api/wizard/complete': {
          const next = settings.patch({ wizardCompleted: true, ...(body as object) });
          json(200, { ok: true, settings: next });
          return;
        }
        case '/api/app/quit': {
          json(200, { ok: true });
          process.emit('tla:quit' as never, undefined as never);
          return;
        }
        case '/api/audio/mix': {
          const mix = (await import('./audio.js')).audioRouter.mix();
          json(200, { ok: true, mix });
          return;
        }
        default:
          json(404, { ok: false, error: '找不到這個功能' });
          return;
      }
    }

    json(405, { ok: false, error: '不支援的請求方式' });
  }

  /* ----------------------------- 啟動 ----------------------------- */

  const port = await listenWithFallback(server, options.preferredPort, previewMode);
  logger.info('server', `本機服務已啟動：http://127.0.0.1:${port}`);

  runtime.on('message', (message: { target: 'ui' | 'overlay' | 'audio'; type: string; data?: unknown }) => {
    broadcast(message.target, message.type, message.data);
  });

  return {
    port,
    token,
    overlayToken,
    audioToken,
    broadcast,
    clientCount: () => {
      const count = { ui: 0, overlay: 0, audio: 0 };
      for (const client of clients) count[client.role] += 1;
      return count;
    },
    close: async () => {
      songQueue.off('changed', publishMusicQueue);
      for (const client of clients) client.socket.close();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}

function setSecurityHeaders(res: http.ServerResponse): void {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  res.setHeader(
    'content-security-policy',
    "default-src 'self'; img-src 'self' data: https:; media-src 'self' data: blob: https:; " +
      "script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com; " +
      "frame-src https://www.youtube.com https://www.youtube-nocookie.com; " +
      "style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* https:; " +
      "font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'"
  );
}

function parseCookie(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key) out[key] = rest.join('=');
  }
  return out;
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 2 * 1024 * 1024) throw new Error('請求內容過大');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return {};
  }
}

async function readRaw(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('檔案太大');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function listenWithFallback(server: http.Server, preferred: number, bindAll = false): Promise<number> {
  const tryPort = (port: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const address = server.address();
        resolve(typeof address === 'object' && address ? address.port : port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, bindAll ? '0.0.0.0' : '127.0.0.1');
    });

  return (async () => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        return await tryPort(preferred + attempt);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
        logger.warn('server', `連接埠 ${preferred + attempt} 被占用，自動改用下一個`);
      }
    }
    return tryPort(0); // 由系統自動配發
  })();
}
