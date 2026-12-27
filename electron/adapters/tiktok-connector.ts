import { traceTikTok } from '../services/tiktok-trace.js';
import { readTikTokComment, readTikTokViewerCount } from './tiktok-fields.js';
import type { AdapterStatus, TikTokAdapter } from './tiktok-types.js';
import { bus, makeEventId } from '../services/bus.js';
import { logger } from '../services/logger.js';
import { CircuitBreaker, sleep, withRetry } from '../services/retry.js';
import { sanitizeNickname, sanitizeText, sanitizeUniqueId } from '../../shared/sanitize.js';
import type { ConnectionState, LiveEvent, Viewer } from '../../shared/types.js';

/**
 * 真實 TikTok LIVE 連線 Adapter（透過 tiktok-live-connector 非官方函式庫）
 *
 * 誠實聲明：
 *  - 此為非官方連線方式，TikTok 隨時可能調整而失效，因此所有錯誤都會被轉成
 *    「TikTok 暫時無法使用自動連線」的友善訊息，並提供模擬模式與手動方案。
 *  - 觀眾進場事件（member）本身受 TikTok 推送策略影響，平台不會推送「所有人」的
 *    進場，系統不宣稱能百分之百偵測所有進場（見 README 的限制清單）。
 */

type AnyRecord = Record<string, unknown>;

const MAX_RECONNECT_ATTEMPTS = 8;
const HEARTBEAT_TIMEOUT_MS = 5 * 60 * 1000;

export class TikTokConnectorAdapter implements TikTokAdapter {
  readonly kind = 'connector' as const;

  private conn: {
    on: (event: string, handler: (...args: unknown[]) => void) => void;
    connect: (roomId?: string) => Promise<unknown>;
    disconnect: () => Promise<void>;
    isConnected?: boolean;
    fetchIsLive?: (uniqueId?: string) => Promise<boolean>;
    fetchRoomInfo?: () => Promise<unknown>;
  } | null = null;

  private moduleRef: AnyRecord | null = null;
  private username = '';
  private currentState: ConnectionState = 'idle';
  private detail = '尚未連線';
  private viewerCount?: number;
  private reception: NonNullable<AdapterStatus['reception']> = {};
  private generation = 0;
  private liveStartedAt?: number;
  private lastEventAt?: number;
  private statusHandlers = new Set<(s: AdapterStatus) => void>();
  private reconnectAttempt = 0;
  private stopped = true;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private receptionTimer: NodeJS.Timeout | null = null;
  private breaker = new CircuitBreaker('tiktok', 5, 60_000);

  status(): AdapterStatus {
    return {
      state: this.currentState,
      detail: this.detail,
      viewerCount: this.viewerCount,
      reception: { ...this.reception },
      liveStartedAt: this.liveStartedAt,
      lastEventAt: this.lastEventAt
    };
  }

  isConnected(): boolean {
    return this.currentState === 'connected';
  }

  onStatusChange(handler: (s: AdapterStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  private setState(state: ConnectionState, detail: string): void {
    this.currentState = state;
    this.detail = detail;
    this.publishStatus();
    logger.info('tiktok', `連線狀態：${state}`);
  }

  private publishStatus(): void {
    const snapshot = this.status();
    for (const handler of this.statusHandlers) {
      try {
        handler(snapshot);
      } catch {
        /* noop */
      }
    }
  }

  private async loadModule(): Promise<AnyRecord> {
    if (this.moduleRef) return this.moduleRef;
    try {
      // 以動態 import 載入，缺少元件時給出友善錯誤而不是讓整個程式崩潰
      const mod = (await import('tiktok-live-connector')) as unknown as AnyRecord;
      this.moduleRef = mod;
      return mod;
    } catch (err) {
      logger.error('tiktok', `連線元件載入失敗：${String(err)}`);
      throw new Error('E_TIKTOK_LIB_MISSING');
    }
  }

  async probe(username: string): Promise<{ exists: boolean; isLive: boolean; roomId?: string; detail: string }> {
    const uid = sanitizeUniqueId(username);
    if (!uid) return { exists: false, isLive: false, detail: '請先輸入 TikTok 使用者名稱' };
    try {
      const mod = await this.loadModule();
      const Ctor = mod.TikTokLiveConnection as new (u: string, o?: AnyRecord) => NonNullable<TikTokConnectorAdapter['conn']>;
      const probeConn = new Ctor(uid, { fetchRoomInfoOnConnect: false });
      const isLive = await (probeConn.fetchIsLive?.(uid) ?? Promise.resolve(false));
      await probeConn.disconnect?.().catch(() => undefined);
      return {
        exists: true,
        isLive: Boolean(isLive),
        detail: isLive ? '帳號存在，正在直播中' : '帳號存在，但目前沒有直播'
      };
    } catch (err) {
      const text = String((err as Error)?.message ?? err).toLowerCase();
      if (text.includes('user_not_found') || text.includes('usernotfound') || text.includes('invaliduniqueid')) {
        return { exists: false, isLive: false, detail: 'E_TIKTOK_USER_NOT_FOUND' };
      }
      if (text.includes('offline') || text.includes("isn't live")) {
        return { exists: true, isLive: false, detail: '帳號存在，但目前沒有直播' };
      }
      logger.warn('tiktok', '檢查帳號狀態失敗');
      return { exists: false, isLive: false, detail: 'E_TIKTOK_CONNECT_FAILED' };
    }
  }

  async connect(username: string): Promise<void> {
    const uid = sanitizeUniqueId(username);
    if (!uid) throw new Error('請先輸入 TikTok 使用者名稱');
    const cleanup = this.disconnect();
    const generation = this.generation;
    await cleanup;
    if (generation !== this.generation) return;
    this.username = uid;
    this.reception = {};
    this.liveStartedAt = undefined;
    this.lastEventAt = undefined;
    this.reconnectAttempt = 0;
    this.breaker.reset();
    this.stopped = false;
    this.breaker.assertClosed();
    await this.openConnection();
  }

  private async openConnection(): Promise<void> {
    if (this.stopped) return;
    const generation = this.generation;
    this.viewerCount = undefined;
    this.setState('connecting', '正在連線 TikTok 直播間…');
    const mod = await this.loadModule();
    if (this.stopped || generation !== this.generation) return;
    const Ctor = mod.TikTokLiveConnection as new (u: string, o?: AnyRecord) => NonNullable<TikTokConnectorAdapter['conn']>;
    const EventEnum = (mod.WebcastEvent ?? {}) as Record<string, string>;
    const ControlEnum = (mod.ControlEvent ?? {}) as Record<string, string>;

    try {
      const conn = new Ctor(this.username, {
        fetchRoomInfoOnConnect: true,
        enableExtendedGiftInfo: true,
        processInitialData: false
      });
      this.conn = conn;
      this.bindEvents(conn, EventEnum, ControlEnum);

      await withRetry(
        async () => {
          this.breaker.assertClosed();
          if (this.stopped || this.conn !== conn) throw new Error('connection cancelled');
          return conn.connect();
        },
        {
          attempts: 3,
          baseDelayMs: 1500,
          maxDelayMs: 10_000,
          label: 'tiktok',
          shouldRetry: (err) => {
            const text = String((err as Error)?.message ?? err).toLowerCase();
            return this.conn === conn && !this.stopped && !text.includes('user_not_found') && !text.includes('offline') && !text.includes('isn\'t live');
          }
        }
      );

      if (this.stopped || generation !== this.generation) return;
      this.breaker.success();
      this.reconnectAttempt = 0;
      this.liveStartedAt = Date.now();
      this.setState('connected', `已連線 @${this.username} 的直播間`);
      this.startHeartbeat();
    } catch (err) {
      if (!this.stopped && generation === this.generation) this.handleConnectFailure(err);
    }
  }

  private handleConnectFailure(err: unknown): void {
    const text = String((err as Error)?.message ?? err ?? '').toLowerCase();
    this.breaker.failure();
    if (text.includes('user_not_found') || text.includes('invaliduniqueid')) {
      this.setState('error', 'E_TIKTOK_USER_NOT_FOUND');
      this.stopped = true;
      return;
    }
    if (text.includes('offline') || text.includes("isn't live")) {
      this.setState('idle', 'E_TIKTOK_NOT_LIVE');
      this.scheduleReconnect(60_000, '等待開播中');
      return;
    }
    if (this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      this.setState('error', 'E_TIKTOK_CONNECT_FAILED');
      logger.error('tiktok', `重試 ${MAX_RECONNECT_ATTEMPTS} 次仍失敗，停止自動重連`);
      return;
    }
    this.scheduleReconnect(undefined, '連線中斷，準備重連');
  }

  private scheduleReconnect(fixedDelay: number | undefined, detail: string): void {
    if (this.stopped) return;
    if (this.reconnectTimer) return;
    this.viewerCount = undefined;
    this.stopHeartbeat();
    this.reconnectAttempt += 1;
    const base = fixedDelay ?? Math.min(30_000, 1000 * 2 ** Math.min(this.reconnectAttempt, 4));
    const delay = base + Math.round(base * 0.2 * Math.random());
    this.setState('reconnecting', `${detail}（第 ${this.reconnectAttempt} 次，${Math.round(delay / 1000)} 秒後）`);
    const generation = this.generation;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      try {
        await this.cleanupConnection();
        if (generation === this.generation && !this.stopped) await this.openConnection();
      } catch (err) {
        if (generation === this.generation && !this.stopped) this.handleConnectFailure(err);
      }
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.stopped || this.currentState !== 'connected') return;
      const idleMs = Date.now() - (this.lastEventAt ?? this.liveStartedAt ?? Date.now());
      if (idleMs > HEARTBEAT_TIMEOUT_MS) {
        logger.warn('tiktok', `超過 ${Math.round(idleMs / 1000)} 秒沒有收到任何事件，進行心跳檢查`);
        const conn = this.conn;
        // 先確認是否還開播；已結束則停止，否則重連
        conn
          ?.fetchIsLive?.(this.username)
          .then((isLive) => {
            if (this.stopped || this.conn !== conn) return;
            if (!isLive) {
              this.publishLiveEnd('直播已結束');
              this.stopped = true;
              this.setState('disconnected', '直播已結束');
            } else {
              this.scheduleReconnect(1000, '重新建立連線');
            }
          })
          .catch(() => {
            if (this.conn === conn) this.scheduleReconnect(undefined, '重新建立連線');
          });
      }
    }, 30_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private publishLiveEnd(reason: string): void {
    const event: LiveEvent = {
      id: makeEventId(['live_end', this.username, Math.floor(Date.now() / 5000)]),
      type: 'live_end',
      ts: Date.now(),
      source: 'tiktok'
    };
    this.viewerCount = undefined;
    bus.publish(event);
    logger.info('tiktok', `直播結束事件：${reason}`);
  }

  private bindEvents(
    conn: NonNullable<TikTokConnectorAdapter['conn']>,
    EventEnum: Record<string, string>,
    ControlEnum: Record<string, string>
  ): void {
    const on = (enumKey: string, fallback: string, handler: (data: AnyRecord) => void) => {
      const name = EventEnum[enumKey] ?? fallback;
      conn.on(name, (...args: unknown[]) => {
        if (this.conn !== conn || this.stopped) return;
        this.recordReception(name);
        try {
          handler((args[0] ?? {}) as AnyRecord);
        } catch (err) {
          traceTikTok('adapter.error', name);
        }
      });
    };

    on('CHAT', 'chat', (data) => this.publishComment(data));
    on('MEMBER', 'member', (data) => this.publishMember(data));
    on('GIFT', 'gift', (data) => this.publishGift(data));
    on('LIKE', 'like', (data) => this.publishLike(data));
    on('FOLLOW', 'follow', (data) => this.publishFollowing(data, 'follow'));
    on('SHARE', 'share', (data) => this.publishFollowing(data, 'share'));
    on('SUPER_FAN', 'superFan', (data) => this.publishSubscribe(data));
    on('SUB_NOTIFY', 'subNotify', (data) => this.publishSubscribe(data));
    on('ROOM_USER', 'roomUser', (data) => this.publishViewerCount(data));
    on('STREAM_END', 'streamEnd', () => {
      this.publishLiveEnd('收到直播結束訊號');
      this.stopped = true;
      this.stopHeartbeat();
      this.setState('disconnected', '直播已結束');
    });

    const decodedTypes = new Map([
      ['WebcastChatMessage', 'chat'], ['WebcastRoomUserSeqMessage', 'roomUser'],
      ['WebcastMemberMessage', 'member'], ['WebcastLikeMessage', 'like'],
      ['WebcastGiftMessage', 'gift'], ['WebcastSocialMessage', 'social'],
      ['WebcastControlMessage', 'controlMessage']
    ]);
    conn.on(ControlEnum.DECODED_DATA ?? 'decodedData', (method) => {
      if (this.conn !== conn || this.stopped || typeof method !== 'string') return;
      const type = decodedTypes.get(method);
      if (type) traceTikTok('connector.decoded', type);
    });

    const controlName = ControlEnum.CONNECTED ?? 'connected';
    conn.on(controlName, () => {
      if (this.conn !== conn || this.stopped) return;
      this.liveStartedAt = this.liveStartedAt ?? Date.now();
      const liveEvent: LiveEvent = {
        id: makeEventId(['live_start', this.username, Math.floor(Date.now() / 5000)]),
        type: 'live_start',
        ts: Date.now(),
        source: 'tiktok'
      };
      bus.publish(liveEvent);
    });

    conn.on(ControlEnum.DISCONNECTED ?? 'disconnected', () => {
      if (this.stopped || this.conn !== conn) return;
      this.recordReception('disconnected');
      this.scheduleReconnect(undefined, '連線中斷');
    });

    conn.on(ControlEnum.ERROR ?? 'error', () => {
      if (this.conn === conn) logger.warn('tiktok', 'TikTok 接收器回報連線錯誤');
    });
  }

  private recordReception(type: string): void {
    this.lastEventAt = Date.now();
    this.reception[type] = { count: (this.reception[type]?.count ?? 0) + 1, lastReceivedAt: this.lastEventAt };
    traceTikTok('adapter.received', type);
    if (!this.receptionTimer) {
      this.receptionTimer = setTimeout(() => {
        this.receptionTimer = null;
        this.publishStatus();
      }, 500);
    }
  }

  private nativeEventId(type: string, data: AnyRecord, fallback: string): string {
    const common = (data.common ?? data.event) as AnyRecord | undefined;
    const id = common?.msgId ?? data.msgId;
    return typeof id === 'string' && id !== '' && id !== '0'
      ? makeEventId([type, this.username, id])
      : fallback;
  }

  private toViewer(raw: AnyRecord | undefined): Viewer {
    const user = (raw?.user ?? raw?.viewer ?? raw ?? {}) as AnyRecord;
    const uniqueId = sanitizeUniqueId(user.uniqueId || user.displayId || user.unique_id || user.userId || user.idStr || 'unknown');
    const badges = (Array.isArray(raw?.userBadges) ? raw.userBadges : []) as AnyRecord[];
    const hasModerator = badges.some((b) => Number(b.type ?? b.badgeSceneType ?? 0) === 1);
    return {
      userId: sanitizeText(user.userId || user.idStr || user.id || user.user_id || uniqueId, 60),
      uniqueId,
      nickname: sanitizeNickname(user.nickname ?? user.nickName ?? uniqueId),
      avatarUrl: typeof user.profilePictureUrl === 'string' ? user.profilePictureUrl : undefined,
      isVip: Boolean(user.isVip ?? user.isSubscriber ?? raw?.isSubscriber),
      isModerator: hasModerator || Boolean(user.isModerator),
      isSubscriber: Boolean(user.isSubscriber ?? raw?.isSubscriber),
      isFollower: Boolean(user.isFollower ?? raw?.isFollower)
    };
  }

  private publishComment(data: AnyRecord): void {
    const viewer = this.toViewer(data);
    const comment = sanitizeText(readTikTokComment(data), 500);
    if (!comment) {
      traceTikTok('adapter.empty', 'comment');
      return;
    }
    bus.publish({
      id: this.nativeEventId('comment', data, makeEventId(['comment', this.username, viewer.userId, comment, Date.now()])),
      type: 'comment',
      ts: Date.now(),
      viewer,
      comment,
      source: 'tiktok'
    });
  }

  private publishMember(data: AnyRecord): void {
    const viewer = this.toViewer(data);
    bus.publish({
      id: makeEventId(['member', viewer.userId, Number(data.actionId ?? 0) || Math.floor(Date.now() / 2000)]),
      type: 'member',
      ts: Date.now(),
      viewer,
      source: 'tiktok'
    });
  }

  private publishGift(data: AnyRecord): void {
    const viewer = this.toViewer(data);
    const extended = (data.extendedGiftInfo ?? data.giftDetails ?? data.gift ?? {}) as AnyRecord;
    const giftDetails = (data.giftDetails ?? {}) as AnyRecord;
    const giftName = sanitizeText(
      (data.giftName ?? extended.name ?? giftDetails.giftName ?? data.giftId ?? '禮物') as string,
      40
    );
    const giftType = Number(giftDetails.giftType ?? extended.giftType ?? extended.type ?? data.giftType ?? 0);
    const repeatEnd = giftType !== 1 || Boolean(Number(data.repeatEnd ?? 1));
    const comboCount = Number(data.repeatCount ?? data.comboCount ?? data.groupCount ?? 1) || 1;
    const diamondCount = Number(extended.diamondCount ?? data.diamondCount ?? data.giftDiamondCount ?? 0) || 0;
    // 連擊未結束時先不觸發（避免同一個禮物被連續觸發 10 次）
    if (!repeatEnd) return;
    bus.publish({
      id: makeEventId(['gift', viewer.userId, String(data.giftId ?? ''), String(data.orderId ?? data.groupId ?? Date.now()), comboCount]),
      type: 'gift',
      ts: Date.now(),
      viewer,
      gift: {
        giftId: sanitizeText(data.giftId ?? '', 40),
        name: giftName,
        comboCount,
        diamondCount,
        repeatEnd,
        iconUrl: (() => {
          const urls = ((extended.image as AnyRecord | undefined)?.urlList ?? []) as unknown[];
          const first = urls[0];
          return typeof first === 'string' ? first : undefined;
        })()
      },
      source: 'tiktok'
    });
  }

  private publishLike(data: AnyRecord): void {
    const viewer = this.toViewer(data);
    bus.publish({
      id: makeEventId(['like', viewer.userId, Number(data.totalLikeCount ?? data.total ?? 0) || Date.now()]),
      type: 'like',
      ts: Date.now(),
      viewer,
      like: {
        count: Number(data.likeCount ?? data.count ?? 1) || 1,
        total: Number(data.totalLikeCount ?? data.total ?? 0) || 0
      },
      source: 'tiktok'
    });
  }

  private publishFollowing(data: AnyRecord, type: 'follow' | 'share'): void {
    const viewer = this.toViewer(data);
    bus.publish({
      id: makeEventId([type, viewer.userId, Math.floor(Date.now() / 3000)]),
      type,
      ts: Date.now(),
      viewer,
      source: 'tiktok'
    });
  }

  private publishSubscribe(data: AnyRecord): void {
    const viewer = this.toViewer(data);
    bus.publish({
      id: makeEventId(['subscribe', viewer.userId, Math.floor(Date.now() / 3000)]),
      type: 'subscribe',
      ts: Date.now(),
      viewer,
      source: 'tiktok'
    });
  }

  private publishViewerCount(data: AnyRecord): void {
    const count = readTikTokViewerCount(data);
    if (count === undefined) {
      traceTikTok('adapter.invalid', 'viewer_count');
      return;
    }
    if (count === this.viewerCount) return;
    this.viewerCount = count;
    bus.publish({
      id: this.nativeEventId('viewer_count', data, makeEventId(['viewer_count', this.username, count, this.reception.roomUser?.count, Date.now()])),
      type: 'viewer_count',
      ts: Date.now(),
      viewerCount: count,
      source: 'tiktok'
    });
  }

  private async cleanupConnection(): Promise<void> {
    this.stopHeartbeat();
    const conn = this.conn;
    this.conn = null;
    if (conn) {
      try {
        await conn.disconnect();
      } catch {
        /* 忽略：連線已斷時 disconnect 會丟錯是正常的 */
      }
    }
  }

  async disconnect(): Promise<void> {
    this.generation += 1;
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await this.cleanupConnection();
    this.viewerCount = undefined;
    this.setState('disconnected', '已停止連線');
    await sleep(0);
  }
}
