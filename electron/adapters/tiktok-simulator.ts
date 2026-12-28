import type { AdapterStatus, TikTokAdapter } from './tiktok-types.js';
import { bus, makeEventId } from '../services/bus.js';
import { logger } from '../services/logger.js';
import { sanitizeText, sanitizeUniqueId } from '../../shared/sanitize.js';
import type { ConnectionState, LiveEvent, LiveEventType, Viewer } from '../../shared/types.js';

/**
 * 模擬直播 Adapter（模擬直播測試模式）
 * 用途：讓使用者在「不需要真的開直播」的情況下測試語音、動畫、點歌、圖層。
 * 這不是假資料冒充正式功能：介面會明確標示「模擬模式」，
 * 狀態列也會顯示「模擬直播中」，且來源欄位為 simulator。
 */

const FAKE_USERS = [
  { uniqueId: 'xiaoming_tw', nickname: '小明' },
  { uniqueId: 'flower_lily', nickname: '小花莉莉' },
  { uniqueId: 'kiki_0921', nickname: 'Kiki' },
  { uniqueId: 'taiwan_jay', nickname: '杰倫粉絲' },
  { uniqueId: 'milk_tea', nickname: '珍珠奶茶' },
  { uniqueId: 'night_owl', nickname: '夜貓子' },
  { uniqueId: 'dragon_888', nickname: '龍哥' },
  { uniqueId: 'summer_wind', nickname: '夏天的風' }
];

const COMMENTS = [
  '主播好厲害！',
  '點歌 晴天',
  '點歌 周杰倫 稻香',
  '現在播放',
  '歌單',
  '第一次來 好喜歡',
  '主播聲音好好聽',
  '哈哈哈哈哈',
  '點歌 五月天 倔強',
  '晚安 先睡了',
  '可以唱一首英文歌嗎'
];

const GIFTS = [
  { giftId: '5655', name: '玫瑰', diamondCount: 1 },
  { giftId: '5827', name: '愛心', diamondCount: 5 },
  { giftId: '6273', name: '熊貓', diamondCount: 99 },
  { giftId: '6230', name: '嘉年華', diamondCount: 3000 }
];

export class TikTokSimulatorAdapter implements TikTokAdapter {
  readonly kind = 'simulator' as const;

  private state: ConnectionState = 'idle';
  private detail = '模擬模式尚未啟動';
  private viewerCount = 0;
  private liveStartedAt?: number;
  private lastEventAt?: number;
  private handlers = new Set<(s: AdapterStatus) => void>();
  private timer: NodeJS.Timeout | null = null;
  private tick = 0;
  private enabled = true;

  /** 事件產生頻率（毫秒），供壓力測試調整 */
  intervalMs = 4000;

  status(): AdapterStatus {
    return {
      state: this.state,
      detail: this.detail,
      viewerCount: this.viewerCount,
      liveStartedAt: this.liveStartedAt,
      lastEventAt: this.lastEventAt
    };
  }

  isConnected(): boolean {
    return this.state === 'connected';
  }

  onStatusChange(handler: (s: AdapterStatus) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  private setState(state: ConnectionState, detail: string): void {
    this.state = state;
    this.detail = detail;
    const snapshot = this.status();
    for (const h of this.handlers) {
      try {
        h(snapshot);
      } catch {
        /* noop */
      }
    }
    logger.info('simulator', `${state}：${detail}`);
  }

  async probe(username: string): Promise<{ exists: boolean; isLive: boolean; detail: string }> {
    const uid = sanitizeUniqueId(username) || 'demo_streamer';
    return { exists: true, isLive: true, detail: `模擬模式：@${uid} 永遠視為直播中` };
  }

  async connect(username: string): Promise<void> {
    this.enabled = true;
    this.setState('connecting', '正在啟動模擬直播…');
    await new Promise((r) => setTimeout(r, 400));
    this.liveStartedAt = Date.now();
    this.viewerCount = 12;
    this.setState('connected', `模擬直播中（${sanitizeUniqueId(username) || 'demo_streamer'}）`);
    bus.publish({
      id: makeEventId(['live_start', 'sim', Math.floor(Date.now() / 5000)]),
      type: 'live_start',
      ts: Date.now(),
      source: 'simulator'
    });
    this.startLoop();
  }

  private startLoop(): void {
    this.stopLoop();
    if (!this.enabled) return;
    this.timer = setInterval(() => this.tickOnce(), this.intervalMs);
  }

  private stopLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private pickUser(): Viewer {
    const user = FAKE_USERS[Math.floor(Math.random() * FAKE_USERS.length)] ?? FAKE_USERS[0]!;
    return {
      userId: `sim-${user.uniqueId}`,
      uniqueId: user.uniqueId,
      nickname: user.nickname,
      isVip: Math.random() < 0.15,
      isModerator: false,
      isSubscriber: Math.random() < 0.2
    };
  }

  private publish(event: Omit<LiveEvent, 'id' | 'ts' | 'source'> & { id?: string }): void {
    this.lastEventAt = Date.now();
    bus.publish({
      ...event,
      id: event.id ?? makeEventId([event.type, JSON.stringify(event).slice(0, 120), Date.now()]),
      ts: Date.now(),
      source: 'simulator'
    } as LiveEvent);
  }

  private tickOnce(): void {
    this.tick += 1;
    const phase = this.tick % 10;
    if (phase === 1) {
      this.publish({ type: 'member', viewer: this.pickUser() });
    } else if (phase === 3 || phase === 7) {
      const viewer = this.pickUser();
      this.publish({
        type: 'comment',
        viewer,
        comment: sanitizeText(COMMENTS[Math.floor(Math.random() * COMMENTS.length)] ?? '你好', 200)
      });
    } else if (phase === 5) {
      const viewer = this.pickUser();
      const gift = GIFTS[Math.floor(Math.random() * GIFTS.length)] ?? GIFTS[0]!;
      this.publish({
        type: 'gift',
        viewer,
        gift: { ...gift, comboCount: Math.ceil(Math.random() * 3), repeatEnd: true }
      });
    } else if (phase === 8) {
      const viewer = this.pickUser();
      this.publish({ type: Math.random() < 0.5 ? 'follow' : 'share', viewer });
    } else if (phase === 9) {
      this.viewerCount = Math.max(1, this.viewerCount + Math.round((Math.random() - 0.4) * 6));
      this.publish({ type: 'viewer_count', viewerCount: this.viewerCount });
    } else {
      this.publish({ type: 'like', viewer: this.pickUser(), like: { count: 3, total: this.tick * 3 } });
    }
  }

  /* ------- 手動模擬觸發（供「模擬觸發」按鈕與自動化測試使用） ------- */

  emit(type: LiveEventType, options: { viewer?: Partial<Viewer>; comment?: string; giftName?: string; comboCount?: number; diamondCount?: number } = {}): LiveEvent & { accepted: boolean } {
    const base = this.pickUser();
    const uniqueId = sanitizeUniqueId(options.viewer?.uniqueId ?? base.uniqueId);
    const viewer: Viewer = {
      ...(options.viewer?.uniqueId ? { userId: `sim-${uniqueId}`, nickname: uniqueId } : base),
      ...options.viewer, uniqueId
    };
    const event: LiveEvent = {
      id: makeEventId([type, viewer.uniqueId, JSON.stringify(options), Date.now(), Math.random()]),
      type,
      ts: Date.now(),
      viewer,
      source: 'simulator'
    };
    if (type === 'comment') event.comment = sanitizeText(options.comment ?? '測試留言', 300);
    if (type === 'gift') {
      const gift = GIFTS.find((g) => g.name === options.giftName) ?? GIFTS[2]!;
      event.gift = {
        giftId: gift.giftId,
        name: gift.name,
        comboCount: options.comboCount ?? 1,
        diamondCount: options.diamondCount ?? gift.diamondCount,
        repeatEnd: true
      };
    }
    if (type === 'viewer_count') event.viewerCount = options.diamondCount ?? 88;
    if (type === 'like') event.like = { count: 5, total: 100 };
    this.lastEventAt = Date.now();
    const accepted = bus.publish(event);
    return { ...event, accepted };
  }

  /** 壓力測試：一次灌入大量事件，驗證去重、熔斷與佇列保護 */
  burst(count: number): number {
    let accepted = 0;
    for (let i = 0; i < count; i += 1) {
      const before = bus.stats().received;
      this.publish({
        type: Math.random() < 0.6 ? 'comment' : 'member',
        viewer: this.pickUser(),
        comment: `壓力測試訊息 ${i}`
      });
      if (bus.stats().received > before) accepted += 1;
    }
    return accepted;
  }

  async disconnect(): Promise<void> {
    this.enabled = false;
    this.stopLoop();
    this.viewerCount = 0;
    this.setState('disconnected', '已停止模擬直播');
  }
}

export const simulator = new TikTokSimulatorAdapter();
