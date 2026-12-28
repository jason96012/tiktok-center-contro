/**
 * 直播圖層（透明背景）
 * 由 OBS「瀏覽器來源」或 TikTok LIVE Studio 載入，只負責「顯示」，不播放聲音，
 * 聲音統一由音訊主機處理，避免雙重播音造成回音。
 *
 * 安全性：所有外部資料（暱稱、禮物名稱、標題）一律以 textContent 寫入，
 * 不使用 innerHTML，天然阻擋 XSS。
 */

type OverlayKind = 'entry' | 'gift' | 'nowplaying' | 'queue' | 'comments' | 'notifications';

const params = new URLSearchParams(window.location.search);
const token = params.get('t') ?? '';
const kind = (params.get('type') ?? 'entry') as OverlayKind;
const theme = params.get('theme') ?? 'dark';
const fontScale = Number(params.get('scale') ?? 100) / 100;
const showAvatar = params.get('avatar') !== '0';

import './style.css';

const stage = document.getElementById('stage')!;
stage.className = `stage theme-${theme}`;
stage.style.setProperty('--font-scale', String(fontScale));

let socket: WebSocket | null = null;
let reconnectDelay = 1000;

interface AnimationPayload {
  id: string;
  ruleName: string;
  test?: boolean;
  assetKind: string;
  builtin: string | null;
  url: string | null;
  position: string;
  scale: number;
  durationSec: number;
  text: string;
  viewer?: { nickname: string; avatarUrl?: string };
}

interface NowPlaying {
  item: { title: string; channelTitle: string; thumbnailUrl?: string; requestedBy?: { nickname: string } } | null;
  status: string;
  positionSec: number;
  durationSec: number;
  volume: number;
  lyric?: string;
}

const state = {
  nowPlaying: null as NowPlaying | null,
  queue: [] as Array<{ id: string; title: string; requestedBy?: { nickname: string } }>,
  comments: [] as Array<{ nickname: string; text: string; type: string }>,
  notifications: [] as Array<{ id: string; kind: string; text: string }>,
  settings: null as { overlays: Record<string, { theme: string; fontScale: number; showAvatar: boolean; enabled?: boolean; transparentMusic?: boolean; musicColor?: string; musicFont?: string; queueCount?: number }> } | null,
  rules: [] as Array<{ assetId: string; name: string }>
};

/* ------------------------------ WebSocket ------------------------------ */

function connect(): void {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${proto}://${window.location.host}/ws?role=overlay&kind=${kind}&t=${encodeURIComponent(token)}`);

  socket.onopen = () => {
    reconnectDelay = 1000;
  };

  socket.onmessage = (event) => {
    let message: { type?: string; data?: unknown };
    try {
      message = JSON.parse(String(event.data)) as { type?: string; data?: unknown };
    } catch {
      return;
    }
    handle(message.type, message.data);
  };

  socket.onclose = () => {
    setTimeout(connect, Math.min(10_000, reconnectDelay));
    reconnectDelay = Math.min(10_000, reconnectDelay * 1.8);
  };
}

function send(type: string, data?: unknown): void {
  if (socket?.readyState === 1) socket.send(JSON.stringify({ type, data }));
}

function handle(type: string | undefined, data: unknown): void {
  switch (type) {
    case 'settings':
      state.settings = data as typeof state.settings;
      applySettings();
      break;
    case 'animation':
      if (kind === 'entry' || kind === 'gift') playAnimation(data as AnimationPayload);
      break;
    case 'animation.remove':
      removeAnimation((data as { id: string }).id);
      break;
    case 'animation.clear': {
      const clear = data as { ids: string[]; testOnly: boolean };
      for (const [id, layer] of animationLayers) {
        if (!clear.testOnly || layer.dataset.test === 'true' || clear.ids.includes(id)) removeAnimation(id);
      }
      break;
    }
    case 'music.queue':
      state.queue = data as typeof state.queue;
      if (kind === 'queue' || kind === 'nowplaying') renderMusic();
      break;
    case 'nowplaying':
      state.nowPlaying = data as NowPlaying;
      if (kind === 'nowplaying') renderNowPlaying();
      break;
    case 'notification':
      state.notifications.push(data as { id: string; kind: string; text: string });
      if (kind === 'notifications') renderNotifications();
      break;
    case 'event': {
      const event = data as { type: string; viewer?: { nickname: string }; comment?: string; gift?: { name: string; comboCount: number } };
      if (kind === 'comments') {
        if (event.type === 'comment' && event.comment) {
          state.comments.push({ nickname: event.viewer?.nickname ?? '觀眾', text: event.comment, type: 'comment' });
        } else if (event.type === 'member') {
          state.comments.push({ nickname: event.viewer?.nickname ?? '觀眾', text: '進入了直播間', type: 'member' });
        } else if (event.type === 'gift' && event.gift) {
          state.comments.push({
            nickname: event.viewer?.nickname ?? '觀眾',
            text: `送出 ${event.gift.name} ×${event.gift.comboCount}`,
            type: 'gift'
          });
        }
        state.comments = state.comments.slice(-12);
        renderComments();
      }
      // 送禮動畫統一由後端 animation 規則透過 `case 'animation'` 派送，避免重複播放
      break;
    }
    case 'status':
      break;
    case 'hello':
      requestSync();
      break;
    default:
      break;
  }
}

function requestSync(): void {
  send('sync.request');
}

function applySettings(): void {
  const overlay = state.settings?.overlays?.[kind];
  if (!overlay) return;
  stage.className = `stage theme-${overlay.theme}`;
  stage.style.setProperty('--font-scale', String(overlay.fontScale / 100));
  stage.hidden = overlay.enabled === false;
  if (kind === 'queue' || kind === 'nowplaying') {
    stage.classList.toggle('music-clear', Boolean(overlay.transparentMusic));
    stage.style.setProperty('--music-text', overlay.musicColor ?? '');
    stage.style.fontFamily = overlay.musicFont === 'serif' ? 'serif' : overlay.musicFont === 'mono' ? 'monospace' : '';
    renderMusic();
  }
}

/* ------------------------------ 動畫播放 ------------------------------ */

const animationTimers = new Map<string, ReturnType<typeof setTimeout>>();
const animationLayers = new Map<string, HTMLElement>();
const seenAnimations = new Set<string>();

function removeAnimation(id: string): void {
  clearTimeout(animationTimers.get(id));
  animationTimers.delete(id);
  const layer = animationLayers.get(id);
  if (!layer) return;
  layer.querySelector('video')?.pause();
  layer.remove();
  animationLayers.delete(id);
  reportStage(id, 'cleaned', { removed: true });
}

/**
 * 動畫生命週期回報（供「圖層實際渲染」驗證使用）
 * 每個階段都帶同一個 id，主程式必須收到完整順序才算通過：
 *   received → started → ended → cleaned
 */
function reportStage(id: string, stage: string, extra?: Record<string, unknown>): void {
  send('animation.lifecycle', {
    id,
    stage,
    kind,
    at: Date.now(),
    /** 這次動畫自己的圖層數（清理後應為 0） */
    ownLayers: document.querySelectorAll(`.anim-layer[data-anim-id="${CSS.escape(id)}"]`).length,
    /** 整個舞台目前的圖層數（供除錯參考，可能包含其他動畫） */
    totalLayers: document.querySelectorAll('.anim-layer').length,
    ...extra
  });
}

function playAnimation(animation: AnimationPayload): void {
  if (seenAnimations.has(animation.id) || animationLayers.has(animation.id)) return;
  seenAnimations.add(animation.id);
  if (seenAnimations.size > 1000) {
    const oldest = seenAnimations.values().next().value;
    if (oldest) seenAnimations.delete(oldest);
  }
  reportStage(animation.id, 'received', { assetKind: animation.assetKind, builtin: animation.builtin ?? null });
  const layer = document.createElement('div');
  layer.className = `anim-layer pos-${animation.position}`;
  layer.dataset.animId = animation.id;
  layer.dataset.test = String(Boolean(animation.test));
  layer.style.setProperty('--anim-scale', String(animation.scale / 100));

  const media = document.createElement('div');
  media.className = 'anim-media';

  if (animation.url && (animation.assetKind === 'video' || animation.assetKind === 'image')) {
    if (animation.assetKind === 'video') {
      const video = document.createElement('video');
      video.src = animation.url;
      video.autoplay = true;
      video.muted = true; // 聲音由音訊主機負責，避免重複
      video.playsInline = true;
      video.className = 'anim-asset';
      media.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = animation.url;
      img.alt = '';
      img.className = 'anim-asset';
      media.appendChild(img);
    }
  } else {
    media.appendChild(builtinVisual(animation.builtin ?? 'sparkle-ring'));
  }

  const caption = document.createElement('div');
  caption.className = 'anim-caption';
  caption.textContent = animation.text;
  layer.append(media, caption);
  stage.appendChild(layer);
  animationLayers.set(animation.id, layer);

  requestAnimationFrame(() => layer.classList.add('anim-in'));

  // 「真的載入且開始播放」才回報 started：
  // 影片要 canplay，圖片要 load，內建動畫（純 CSS/SVG）在下一幀即可
  const videoEl = media.querySelector('video');
  const imgEl = media.querySelector('img');
  let started = false;
  const markStarted = (how: string): void => {
    if (started || !layer.isConnected) return;
    started = true;
    reportStage(animation.id, 'started', { how });
  };
  if (videoEl) {
    videoEl.addEventListener('canplay', () => markStarted('video.canplay'), { once: true });
    void videoEl.play().then(() => markStarted('video.playing')).catch(() => undefined);
  } else if (imgEl) {
    imgEl.addEventListener('load', () => markStarted('image.load'), { once: true });
    if (imgEl.complete) markStarted('image.cached');
  } else {
    requestAnimationFrame(() => markStarted('builtin.css'));
  }

  // 每個動畫各自計時，避免同時多個動畫時「只有最後一個被收掉」留下殘影
  animationTimers.set(
    animation.id,
    setTimeout(() => {
      animationTimers.delete(animation.id);
      layer.classList.add('anim-out');
      reportStage(animation.id, 'ended', { durationSec: animation.durationSec });
      send('animation.ended', { id: animation.id });
      removeAnimation(animation.id);
    }, Math.max(100, animation.durationSec * 1000))
  );
}

/** 內建原創動畫（純 CSS/SVG 繪製，無需素材、授權乾淨） */
function builtinVisual(name: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `builtin builtin-${name}`;

  const svg = (paths: string): HTMLElement => {
    const holder = document.createElement('div');
    holder.innerHTML = paths; // 靜態字串，非使用者輸入
    return holder.firstElementChild as HTMLElement;
  };

  switch (name) {
    case 'royal-crown':
      wrap.appendChild(
        svg(
          `<svg viewBox="0 0 200 140" class="glyph"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#ffb648"/></linearGradient></defs><path d="M20 110 L30 40 L70 75 L100 25 L130 75 L170 40 L180 110 Z" fill="url(#g1)" stroke="#fff3c4" stroke-width="3"/><circle cx="100" cy="30" r="7" fill="#fff3c4"/><rect x="20" y="110" width="160" height="14" rx="7" fill="url(#g1)"/></svg>`
        )
      );
      break;
    case 'gift-burst':
      wrap.appendChild(sparkles());
      wrap.appendChild(svg(`<svg viewBox="0 0 200 200" class="glyph"><rect x="40" y="80" width="120" height="100" rx="12" fill="#ff5f7a"/><rect x="30" y="60" width="140" height="30" rx="10" fill="#ff8ba0"/><rect x="92" y="60" width="16" height="120" fill="#ffd166"/><path d="M100 60 C70 60 60 30 85 26 C100 24 100 50 100 60 C100 50 100 24 115 26 C140 30 130 60 100 60" fill="#ffd166"/></svg>`));
      break;
    case 'heart-float':
      wrap.appendChild(svg(`<svg viewBox="0 0 200 200" class="glyph"><path d="M100 172 C40 130 16 100 16 72 C16 44 40 28 62 28 C80 28 94 40 100 52 C106 40 120 28 138 28 C160 28 184 44 184 72 C184 100 160 130 100 172 Z" fill="#ff5f7a"/></svg>`));
      break;
    case 'share-wave':
      wrap.appendChild(svg(`<svg viewBox="0 0 200 200" class="glyph"><circle cx="100" cy="100" r="70" fill="none" stroke="#25e0b0" stroke-width="6" opacity="0.5"/><circle cx="100" cy="100" r="46" fill="none" stroke="#25e0b0" stroke-width="6" opacity="0.75"/><path d="M70 100 L130 70 L115 130 L100 108 Z" fill="#25e0b0"/></svg>`));
      break;
    case 'star-shower':
      wrap.appendChild(sparkles());
      wrap.appendChild(svg(`<svg viewBox="0 0 200 200" class="glyph"><path d="M100 20 L120 78 L182 78 L132 116 L150 176 L100 140 L50 176 L68 116 L18 78 L80 78 Z" fill="#ffb648"/></svg>`));
      break;
    case 'thumb-pop':
      wrap.appendChild(svg(`<svg viewBox="0 0 200 200" class="glyph"><circle cx="100" cy="100" r="76" fill="#5a80fb"/><path d="M70 92 h16 v52 h-16 z M92 90 l26 -34 c6 -8 18 -4 18 6 v20 h24 c8 0 12 8 10 14 l-10 34 c-2 6 -8 10 -14 10 h-44 c-6 0 -10 -4 -10 -10 z" fill="#eef4ff"/></svg>`));
      break;
    default:
      wrap.appendChild(svg(`<svg viewBox="0 0 200 200" class="glyph"><circle cx="100" cy="100" r="66" fill="none" stroke="#8babff" stroke-width="8" opacity="0.9"/><circle cx="100" cy="100" r="46" fill="none" stroke="#25e0b0" stroke-width="6" opacity="0.7"/><circle cx="100" cy="100" r="18" fill="#eef4ff"/></svg>`));
      wrap.appendChild(sparkles());
  }
  return wrap;
}

function sparkles(): HTMLElement {
  const holder = document.createElement('div');
  holder.className = 'sparkles';
  for (let index = 0; index < 14; index += 1) {
    const dot = document.createElement('span');
    dot.style.left = `${Math.random() * 100}%`;
    dot.style.top = `${Math.random() * 100}%`;
    dot.style.animationDelay = `${Math.random() * 1.2}s`;
    dot.style.setProperty('--size', `${4 + Math.random() * 8}px`);
    holder.appendChild(dot);
  }
  return holder;
}

/* ------------------------------ 各圖層畫面 ------------------------------ */

function renderMusic(): void {
  if (kind === 'queue') renderQueue();
  else renderNowPlaying();
}

function renderNowPlaying(): void {
  const data = state.nowPlaying;
  stage.replaceChildren();
  if (!data?.item) {
    stage.appendChild(emptyHint('等待音樂播放'));
    return;
  }
  const card = document.createElement('div');
  card.className = 'np-card';

  const title = document.createElement('div');
  title.className = 'np-title';
  title.textContent = data.item.title;

  const meta = document.createElement('div');
  meta.className = 'np-meta';
  meta.textContent = [data.item.channelTitle, data.item.requestedBy && `${data.item.requestedBy.nickname} 點播`].filter(Boolean).join(' · ');

  const bar = document.createElement('div');
  bar.className = 'np-bar';
  const fill = document.createElement('div');
  fill.className = 'np-fill';
  fill.style.width = `${Math.min(100, (data.positionSec / Math.max(1, data.durationSec)) * 100)}%`;
  bar.appendChild(fill);

  if (data.item.thumbnailUrl?.startsWith('https://')) {
    const cover = document.createElement('img');
    cover.className = 'music-cover';
    cover.alt = '';
    cover.referrerPolicy = 'no-referrer';
    cover.src = data.item.thumbnailUrl;
    card.appendChild(cover);
  }
  card.append(title, meta, bar);
  if (data.lyric) {
    const lyric = document.createElement('p');
    lyric.className = 'music-lyric';
    lyric.textContent = data.lyric;
    card.appendChild(lyric);
  }
  const upcoming = state.queue.slice(0, state.settings?.overlays?.[kind]?.queueCount ?? 3);
  if (upcoming.length) {
    const list = document.createElement('ol');
    for (const item of upcoming) {
      const row = document.createElement('li');
      row.textContent = item.title;
      list.appendChild(row);
    }
    card.appendChild(list);
  }
  stage.appendChild(card);
}

function renderQueue(): void {
  stage.replaceChildren();
  const list = document.createElement('div');
  list.className = 'queue-list';
  const head = document.createElement('div');
  head.className = 'queue-head';
  head.textContent = '待播歌單';
  list.appendChild(head);

  if (state.queue.length === 0) {
    list.appendChild(emptyHint('目前沒有待播歌曲'));
  } else {
    state.queue.slice(0, state.settings?.overlays?.[kind]?.queueCount ?? 6).forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'queue-row';
      const no = document.createElement('span');
      no.className = 'queue-no';
      no.textContent = String(index + 1);
      const text = document.createElement('span');
      text.className = 'queue-title';
      text.textContent = item.title;
      row.append(no, text);
      list.appendChild(row);
    });
  }
  stage.appendChild(list);
}

function renderComments(): void {
  const list = document.createElement('div');
  list.className = 'comments-list';
  for (const comment of state.comments) {
    const row = document.createElement('div');
    row.className = `comment-row comment-${comment.type}`;
    const name = document.createElement('span');
    name.className = 'comment-name';
    name.textContent = comment.nickname;
    const text = document.createElement('span');
    text.className = 'comment-text';
    text.textContent = comment.text;
    row.append(name, text);
    list.appendChild(row);
  }
  stage.replaceChildren(list);
}

function renderNotifications(): void {
  const wrap = document.createElement('div');
  wrap.className = 'notif-stack';
  for (const item of state.notifications.slice(-4)) {
    const card = document.createElement('div');
    card.className = 'notif-card';
    const tag = document.createElement('span');
    tag.className = 'notif-tag';
    tag.textContent = item.kind;
    const text = document.createElement('span');
    text.className = 'notif-text';
    text.textContent = item.text;
    card.append(tag, text);
    wrap.appendChild(card);
  }
  if (!state.notifications.length) {
    wrap.appendChild(emptyHint('直播通知會顯示在這裡'));
  }
  stage.replaceChildren(wrap);
}

function emptyHint(text: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'empty-hint';
  el.textContent = text;
  return el;
}

/* ------------------------------ 啟動 ------------------------------ */

if (!token) {
  stage.appendChild(emptyHint('連結已失效，請從控制台重新複製圖層網址'));
} else {
  connect();
  if (kind === 'queue') renderQueue();
  if (kind === 'comments') renderComments();
  if (kind === 'notifications') renderNotifications();
  if (kind === 'nowplaying') renderNowPlaying();
  if (kind === 'entry' || kind === 'gift') requestSync();
  setInterval(() => {
    if (socket && socket.readyState !== 1) return;
    send('ping');
  }, 25_000);
  if (showAvatar) stage.classList.add('show-avatar');
}
