import { containsProfanity } from '../../shared/sanitize.js';
import { randomUUID } from 'node:crypto';
import type { EffectGroup } from '../../shared/types.js';
import { traceTikTok } from './tiktok-trace.js';
import { EventEmitter } from 'node:events';
import { bus } from './bus.js';
import { settings } from './settings.js';
import { songQueue } from './queue.js';
import { youtube } from './youtube.js';
import { tts, type TtsOptions } from './tts.js';
import { animations } from './animations.js';
import { audioRouter } from './audio.js';
import { obs } from './obs.js';
import { logger } from './logger.js';
import { pearManager } from './pear-manager.js';
import { songPermissions } from './song-permissions.js';
import { COMMAND_HELP, handleCommentCommand, shouldReadAloud } from './commands.js';
import { sanitizeNickname, sanitizeText, sanitizeUniqueId } from '../../shared/sanitize.js';
import type { ServiceHealthDetail } from '../../shared/types.js';
import type {
  AppSettings,
  LiveEvent,
  NowPlayingState,
  QueueItem,
  ServiceStatus,
  Song
} from '../../shared/types.js';
import { TikTokConnectorAdapter } from '../adapters/tiktok-connector.js';
import { simulator } from '../adapters/tiktok-simulator.js';
import type { AdapterStatus, TikTokAdapter } from '../adapters/tiktok-types.js';
import { APP_VERSION } from '../../shared/defaults.js';

/**
 * 執行期總控：把 TikTok 事件 → 指令/語音/動畫 → 音樂播放 → 圖層 全部串起來。
 * 單一入口的 start()/stop() 對應介面上的「開始直播助手 / 停止直播助手」。
 */

export interface RuntimeMessage {
  target: 'ui' | 'audio' | 'overlay';
  type: string;
  data?: unknown;
}

const MAX_NOTIFICATIONS = 20;

export class Runtime extends EventEmitter {
  private running = false;
  private adapter: TikTokAdapter | null = null;
  private adapterStatus: AdapterStatus = {
    state: 'idle',
    detail: '尚未連線',
    viewerCount: undefined
  };
  private startedAt = 0;
  private nowPlaying: NowPlayingState = {
    item: null,
    status: 'idle',
    positionSec: 0,
    durationSec: 0,
    volume: 70
  };
  private events: LiveEvent[] = [];
  private notifications: Array<{ id: string; text: string; at: number; kind: string }> = [];
  private defaultPool: Song[] = [];
  private poolCursor = 0;
  private unsubscribers: Array<() => void> = [];
  private musicDuckReason = 'music';
  private duckSafetyTimer: NodeJS.Timeout | null = null;
  private audioHostConnected = false;
  private musicStalledSince = 0;
  private musicRequestId = '';
  private musicWaitingSince = 0;
  private triedCandidates = new Set<string>();
  private lastYoutubeError = '';
  private lastYoutubeErrorAt = 0;
  /** 真實訊號（給八態判定用，全部來自實際事件，不使用設定開關推論） */
  private overlayClients = 0;
  private lastVoicePlayedAt = 0;
  private lastMusicStartedAt = 0;
  private lastVoiceErrorAt = 0;
  private lastVoiceErrorDetail = '';
  private reconnectAttempts = 0;

  constructor() {
    super();
    /**
     * 動畫派送：這是「事件 → 規則 → 動畫佇列 → 圖層 → 音效 → 自動清理」的核心接線。
     * 之前只有測試按鈕會送到圖層，真實事件不會，這裡修正為單一出口：
     *  - 視覺送到圖層（含素材網址，音效素材不會誤送成影片）
     *  - 音效送到音訊主機（統一經過音量與閃避控制）
     */
    animations.on('play', (dispatch: import('./animations.js').AnimationDispatch) => {
      const { animation } = dispatch;
      if (animation.visible) {
        this.emitMessage({ target: 'overlay', type: 'animation', data: { ...animation, url: dispatch.url } });
        this.emitMessage({ target: 'ui', type: 'animation.preview', data: animation });
      }
      const profile = settings.get().effects[animation.trigger as EffectGroup];
      if (dispatch.soundUrl && profile?.sound !== false && profile?.soundAsset !== 'none') {
        this.emitMessage({ target: 'audio', type: 'effect.play', data: {
          id: animation.id, group: animation.trigger, test: animation.test, url: dispatch.soundUrl,
          volume: profile?.volume ?? animation.volume, maxSeconds: profile?.maxSeconds ?? dispatch.soundSeconds
        } });
      }
    });
    animations.on('cleared', (data: { ids: string[]; testOnly: boolean }) => {
      this.emitMessage({ target: 'overlay', type: 'animation.clear', data });
      this.emitMessage({ target: 'audio', type: 'effect.stop', data: data.testOnly ? { testOnly: true } : { all: true } });
      this.pushStatus();
    });
    settings.on('changed', (next: AppSettings) => {
      const groups = Object.entries(next.effects).filter(([, profile]) => !profile.sound || profile.soundAsset === 'none').map(([group]) => group);
      if (groups.length) this.emitMessage({ target: 'audio', type: 'effect.stop', data: { groups } });
    });
    /**
     * 音樂閃避的實際套用點：
     * audioRouter 只負責「算出音量」，必須送到音訊主機（Web Audio／YouTube 播放器）才會生效。
     * 少了這段，朗讀時音樂就不會變小聲（這正是先前缺的一環）。
     */
    audioRouter.on('mix', (mix: unknown) => {
      this.emitMessage({ target: 'audio', type: 'mix', data: mix });
      this.emitMessage({ target: 'ui', type: 'mix', data: mix });
    });

    animations.on('finished', (payload: { id: string; reason: string }) => {
      if (payload.reason !== 'ended') this.emitMessage({ target: 'overlay', type: 'animation.remove', data: { id: payload.id } });
      this.pushStatus();
      void payload;
    });
  }

  /* ---------------------------- 生命週期 ---------------------------- */

  async start(): Promise<{ ok: boolean; messages: string[] }> {
    if (this.running) return { ok: true, messages: ['直播助手已經在執行中'] };
    const s = settings.get();
    const messages: string[] = [];
    this.startedAt = Date.now();
    this.running = true;
    this.wireEvents();
    audioRouter.apply(s.audio);
    void pearManager.start();

    // TikTok 連線
    if (s.tiktok.enabled) {
      this.adapter = s.tiktok.adapter === 'simulator' ? simulator : new TikTokConnectorAdapter();
      this.unsubscribers.push(
        this.adapter.onStatusChange((status) => {
          this.adapterStatus = status;
          this.pushStatus();
        })
      );
      try {
        await this.adapter.connect(s.tiktok.username);
        messages.push(
          s.tiktok.adapter === 'simulator'
            ? '模擬直播模式已啟動，可以開始測試所有功能'
            : '正在連線 TikTok 直播間…'
        );
      } catch (err) {
        const detail = String((err as Error)?.message ?? err);
        messages.push(`TikTok 連線未完成：${detail}`);
        logger.warn('runtime', `TikTok 連線失敗：${detail}`);
      }
    } else {
      messages.push('TikTok 模組已關閉（可在系統設定開啟）');
    }

    // 預設歌單（無人點歌時播放）
    if (s.youtube.enabled && s.youtube.defaultPlaylistUrl) {
      youtube
        .importPlaylist(s.youtube.defaultPlaylistUrl)
        .then((songs) => {
          this.defaultPool = songs;
          if (songs.length) messages.push(`已載入預設歌單 ${songs.length} 首`);
        })
        .catch(() => undefined);
    }

    // 音樂播放器
    if (s.youtube.enabled) this.playNext();

    // OBS 自動連線
    if (s.obs.enabled) {
      obs.connect(s.obs).then((result) => {
        if (!result.ok) messages.push(result.message);
      });
    }

    this.notify('系統', '直播助手已啟動');
    this.pushStatus();
    logger.info('runtime', `已啟動（adapter=${s.tiktok.adapter}, youtube=${s.youtube.enabled}）`);
    return { ok: true, messages };
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
    try {
      await this.adapter?.disconnect();
    } catch (err) {
      logger.warn('runtime', `中斷連線時發生錯誤：${String(err)}`);
    }
    this.adapter = null;
    animations.clearAll();
    pearManager.stop();
    tts.clearQueue();
    audioRouter.resetDucking();
    await obs.disconnect();
    this.emitMessage({ target: 'audio', type: 'music.stop' });
    this.nowPlaying = { item: null, status: 'idle', positionSec: 0, durationSec: 0, volume: settings.get().youtube.musicVolume };
    this.notify('系統', '直播助手已停止');
    this.pushStatus();
    logger.info('runtime', '已停止');
  }

  isRunning(): boolean {
    return this.running;
  }

  /** 由本機服務回報音訊主機（隱藏視窗）是否在線 */
  setAudioHostConnected(connected: boolean): void {
    if (this.audioHostConnected === connected) return;
    this.audioHostConnected = connected;
    logger.info('runtime', `音訊主機${connected ? '已連線' : '已斷線'}`);
    if (connected) {
      this.musicStalledSince = 0;
      this.emitMessage({ target: 'audio', type: 'mix', data: audioRouter.mix() });
      const { item, status, positionSec } = this.nowPlaying;
      if (item && (status === 'loading' || status === 'playing')) {
        this.sendMusicToHost(item, positionSec);
      }
    } else {
      audioRouter.unduck('voice');
      for (const reason of audioRouter.activeDucks()) if (reason.startsWith('effect:')) audioRouter.unduck(reason);
      tts.setSpeaking(false);
    }
    this.pushStatus();
  }

  isAudioHostConnected(): boolean {
    return this.audioHostConnected;
  }

  /** 本機服務回報目前有幾個圖層連線（LIVE Studio／瀏覽器） */
  setOverlayClients(count: number): void {
    this.overlayClients = count;
  }

  /** 由事件處理記錄「真的播過語音／音樂」的訊號 */
  markVoiceStarted(): void {
    this.lastVoicePlayedAt = Date.now();
  }

  markVoiceFailed(detail: string): void {
    this.lastVoiceErrorAt = Date.now();
    this.lastVoiceErrorDetail = detail;
  }

  /** Watchdog 呼叫：播放器沒有回應時自動跳過，避免整個歌單卡住 */
  recoverStalledPlayback(): boolean {
    if (!this.nowPlaying.item) {
      this.musicStalledSince = 0;
      return false;
    }
    if (this.nowPlaying.status === 'playing' || this.nowPlaying.status === 'paused') {
      this.musicStalledSince = 0;
      return false;
    }
    this.musicStalledSince = this.musicStalledSince || Date.now();
    if (this.musicWaitingSince && Date.now() - this.musicWaitingSince < 60000) return false;
    if (Date.now() - this.musicStalledSince < 35000) return false;
    this.musicStalledSince = 0;
    const title = this.nowPlaying.item.title;
    if (!this.audioHostConnected) return false;
    songQueue.markFinished('failed', '播放逾時');
    const errorDetail = this.nowPlaying.errorDetail ?? '播放器逾時，未確認開始播放';
    this.notify('播放失敗', `${errorDetail}，已跳過：${title}`);
    this.nowPlaying = { ...this.nowPlaying, item: null, status: 'error', errorDetail };
    this.broadcastNowPlaying();
    this.playNext(false);
    return true;
  }

  private emitMessage(message: RuntimeMessage): void {
    this.emit('message', message);
  }

  private notify(kind: string, text: string): void {
    const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, text: sanitizeText(text, 120), at: Date.now() };
    this.notifications.push(item);
    if (this.notifications.length > MAX_NOTIFICATIONS) this.notifications.shift();
    this.emitMessage({ target: 'overlay', type: 'notification', data: item });
    this.emitMessage({ target: 'ui', type: 'notification', data: item });
  }

  /* ---------------------------- 事件串接 ---------------------------- */

  private wireEvents(): void {
    this.unsubscribers.push(
      bus.onEvent((event) => {
        void this.handleEvent(event);
      })
    );
  }

  private async handleEvent(event: LiveEvent): Promise<void> {
    const s = settings.get();
    if (event.viewer && settings.isVip(event.viewer.uniqueId) && !event.viewer.isVip) {
      event = { ...event, viewer: { ...event.viewer, isVip: true } };
    }
    if (event.source === 'tiktok') traceTikTok('runtime.received', event.type);
    this.events.push(event);
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
    this.emitMessage({ target: 'ui', type: 'event', data: event });
    if (event.type === 'comment' || event.type === 'member' || event.type === 'gift') {
      this.emitMessage({ target: 'overlay', type: 'event', data: event });
    }

    if (event.type === 'viewer_count' && typeof event.viewerCount === 'number') {
      this.adapterStatus = { ...this.adapterStatus, viewerCount: event.viewerCount };
      this.pushStatus();
    }

    if (event.type === 'live_end') {
      this.notify('直播結束', '偵測到直播已結束');
    }

    if (event.viewer && settings.isBlacklisted(event.viewer.uniqueId)) {
      if (event.source === 'tiktok') traceTikTok('runtime.blacklist', event.type);
      return;
    }

    // 動畫 / 特效
    animations.handleEvent(event, s.animations);

    switch (event.type) {
      case 'comment':
        await this.handleComment(event, s);
        break;
      case 'member':
        this.handleMember(event, s);
        break;
      case 'gift':
        if (event.viewer && event.gift) {
          songPermissions.recordGiftEvent({
            eventId: event.id,
            uniqueId: event.viewer.uniqueId,
            giftName: event.gift.name,
            giftId: event.gift.giftId,
            singleDiamonds: event.gift.diamondCount ?? 0,
            count: event.gift.comboCount ?? 1,
            comboEnd: event.gift.repeatEnd
          });
        }
        this.handleGift(event, s);
        break;
      case 'follow':
      case 'subscribe':
        this.handleFollow(event, s);
        break;
      case 'share':
        this.speakTemplate(s.tts.followTemplate.replace('追蹤', '分享'), event, 'follow', 30);
        break;
      default:
        break;
    }
  }

  private ttsOptions(s: AppSettings): TtsOptions {
    return {
      engine: s.tts.engine,
      voiceId: s.tts.voiceId,
      rate: s.tts.rate,
      pitch: s.tts.pitch,
      volume: s.tts.volume,
      fallbackChain: s.tts.fallbackChain,
      maxQueueLength: 12
    };
  }

  private async handleComment(event: LiveEvent, s: AppSettings): Promise<void> {
    const comment = sanitizeText(event.comment ?? '', 500);
    if (!comment) return;

    const permCmd = songPermissions.parseConfiguredCommand(comment);
    if (permCmd && event.viewer) {
      const decision = songPermissions.checkPermission(
        {
          uniqueId: event.viewer.uniqueId,
          nickname: event.viewer.nickname,
          isVip: event.viewer.isVip || settings.isVip(event.viewer.uniqueId),
          isModerator: settings.isAdmin(event.viewer.uniqueId)
        },
        permCmd.action,
        { consumeGrant: true, recordAudit: true }
      );
      if (!decision.allowed) {
        this.notify('權限拒絕', `${event.viewer.nickname}：${decision.reason}`);
        return;
      }
      if (permCmd.action === 'vote_skip') {
        const vote = songPermissions.castVoteSkip(event.viewer.uniqueId, this.nowPlaying.item?.id ?? 'none');
        this.notify('投票跳歌', vote.reason);
        if (vote.reached) this.skipCurrent('投票跳歌達標');
        return;
      }
      if (permCmd.action === 'skip') {
        this.skipCurrent(`${event.viewer.nickname} 使用跳歌指令`);
        return;
      }
      if (permCmd.action === 'pause') {
        this.pauseMusic();
        return;
      }
      if (permCmd.action === 'resume') {
        this.resumeMusic();
        return;
      }
      if (permCmd.action === 'clear') {
        songQueue.clearQueue();
        this.notify('歌單', `${event.viewer.nickname} 已清空佇列`);
        return;
      }
      if (permCmd.action === 'volume') {
        const nextVol = Number(permCmd.argument);
        if (Number.isFinite(nextVol)) this.setMusicVolume(nextVol);
        return;
      }
    }

    let replied = false;
    const handled = await handleCommentCommand(event, {
      searchSongs: async (query) => {
        if (pearManager.status().connected) {
          const pearRes = await pearManager.adapter.search(query);
          if (pearRes.ok && pearRes.data) {
            const rawList = Array.isArray(pearRes.data)
              ? pearRes.data
              : (pearRes.data as { items?: unknown[]; results?: unknown[] }).items
                ?? (pearRes.data as { results?: unknown[] }).results
                ?? [];
            const songs: Song[] = [];
            for (const entry of rawList) {
              if (!entry || typeof entry !== 'object') continue;
              const rec = entry as Record<string, unknown>;
              const videoId = typeof rec.videoId === 'string' ? rec.videoId : '';
              if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) continue;
              songs.push({
                id: videoId,
                videoId,
                title: typeof rec.title === 'string' ? rec.title : query,
                channelTitle: typeof rec.artist === 'string' ? rec.artist : (typeof rec.author === 'string' ? rec.author : 'Pear Desktop'),
                durationSec: typeof rec.durationSec === 'number' ? rec.durationSec : (typeof rec.duration === 'number' ? rec.duration : 240),
                thumbnailUrl: typeof rec.thumbnail === 'string' ? rec.thumbnail : '',
                source: 'search',
                addedAt: Date.now()
              });
            }
            if (songs.length > 0) return songs;
          }
        }
        if (s.youtube.searchSource === 'manual') return [];
        const result = await youtube.search(query, s.youtube.searchCacheTtlHours);
        if (!result.ok) {
          if (result.errorCode === 'E_YT_NO_API_KEY') {
            this.notify('點歌提示', '未設定 YouTube 金鑰。可在 YouTube 手動搜尋，再貼影片網址或 ID');
          } else if (result.errorCode === 'E_YT_QUOTA_EXCEEDED') {
            this.notify('點歌提示', '今日 YouTube 搜尋額度已用完，仍可貼網址點歌');
          }
          this.lastYoutubeError = result.errorCode ?? '';
          this.lastYoutubeErrorAt = Date.now();
          return [];
        }
        if (result.cached) logger.debug('youtube', `搜尋命中快取：${query}`);
        return result.songs;
      },
      lookupVideo: (videoId) => youtube.lookupVideo(videoId),
      addToQueue: (song) => {
        const result = songQueue.add(song, {
          autoApprove: s.youtube.autoApprove,
          vipPriority: s.youtube.vipPriority,
          maxPerUser: s.youtube.maxPerUser,
          maxDurationSec: s.youtube.maxDurationSec,
          duplicateFilter: s.youtube.duplicateFilter,
          blacklistKeywords: s.youtube.blacklistKeywords,
          cooldownSec: s.youtube.cooldownSec,
          profanityWords: s.profanityWords,
          isVip: (id) => settings.isVip(id),
          isBlacklisted: (id) => settings.isBlacklisted(id)
        });
        if (result.ok && result.needsApproval) {
          this.emitMessage({ target: 'ui', type: 'queue.pending', data: result.item });
        }
        if (!result.ok) return { ok: false, message: result.reason };
        return { ok: true, message: result.message, needsApproval: result.needsApproval };
      },
      listQueue: (limit) =>
        songQueue.snapshot().items.filter((i) => i.status === 'queued').slice(0, limit),
      currentItem: () => songQueue.current(),
      cancelMyRequest: (uniqueId) => songQueue.cancelByUser(uniqueId),
      skipCurrent: (byUniqueId) => {
        if (!settings.isAdmin(byUniqueId) && !this.isModeratorFallback(byUniqueId)) {
          return { ok: false, message: '切歌只有管理員可以使用' };
        }
        this.skipCurrent('管理員指令');
        return { ok: true, message: '好的，幫你跳下一首' };
      },
      isAdmin: (uniqueId) => settings.isAdmin(uniqueId),
      isBlacklisted: (uniqueId) => settings.isBlacklisted(uniqueId),
      reply: (text) => {
        replied = true;
        this.speak(text, 'system', { priority: 60 });
        this.notify('指令回應', text);
      },
      feed: (text) => this.notify('系統', text)
    });

    // 點歌後若目前沒有播放中的歌曲，馬上開始播放（否則觀眾會覺得「點了都沒反應」）
    if (handled && event.source === 'tiktok') traceTikTok('runtime.command', 'comment');
    if (handled && !this.nowPlaying.item && songQueue.snapshot().items.length > 0) {
      this.playNext();
    }

    if (!handled && s.tts.enabled && s.tts.readComments && shouldReadAloud(comment, s.tts.skipCommands)) {
      const name = s.tts.readViewerNames ? `${sanitizeNickname(event.viewer?.nickname ?? '觀眾')} 說：` : '';
      const limited = comment.slice(0, s.tts.maxCommentLength);
      if (event.source === 'tiktok') traceTikTok('runtime.tts-request', 'comment');
      this.speak(`${name}${limited}`, 'comment', {
        priority: settings.isVip(event.viewer?.uniqueId ?? '') ? 40 : 10,
        viewerUniqueId: event.viewer?.uniqueId
      });
    }
    void replied;
  }

  private isModeratorFallback(uniqueId: string): boolean {
    return settings.get().vipViewers.includes(sanitizeUniqueId(uniqueId)) && false;
  }

  private handleMember(event: LiveEvent, s: AppSettings): void {
    const isVip = Boolean(event.viewer?.isVip || settings.isVip(event.viewer?.uniqueId ?? ''));
    if (!s.tts.enabled || !s.effects[isVip ? 'vip_member' : 'member'].voice) return;
    const nickname = sanitizeNickname(event.viewer?.nickname ?? '觀眾');
    const text = tts.prepareText(s.tts.welcomeTemplate, { nickname }, s.profanityWords);
    this.speak(text, 'welcome', {
      priority: isVip ? 70 : 30,
      viewerUniqueId: event.viewer?.uniqueId
    });
    this.notify('觀眾進場', `${nickname} 進入了直播間`);
  }

  private handleGift(event: LiveEvent, s: AppSettings): void {
    if (!event.gift) return;
    const nickname = sanitizeNickname(event.viewer?.nickname ?? '觀眾');
    const giftName = sanitizeText(event.gift.name, 30);
    const count = event.gift.comboCount;
    this.notify('送禮', `${nickname} 送出 ${giftName} ×${count}`);
    if (!s.tts.enabled || !s.effects.gift.voice) return;
    if (event.gift.diamondCount * count < s.tts.minGiftDiamonds) return;
    const text = tts.prepareText(
      s.tts.giftTemplate,
      { nickname, gift: count > 1 ? `${giftName} ${count} 個` : giftName },
      s.profanityWords
    );
    this.speak(text, 'gift', {
      priority: event.gift.diamondCount >= 100 ? 80 : 50,
      viewerUniqueId: event.viewer?.uniqueId
    });
  }

  private handleFollow(event: LiveEvent, s: AppSettings): void {
    if (!s.tts.enabled || !s.tts.followThanksEnabled) return;
    const nickname = sanitizeNickname(event.viewer?.nickname ?? '觀眾');
    const text = tts.prepareText(s.tts.followTemplate, { nickname }, s.profanityWords);
    this.speak(text, 'follow', { priority: 45, viewerUniqueId: event.viewer?.uniqueId });
    this.notify('追蹤', `${nickname} 追蹤了主播`);
  }

  private speakTemplate(template: string, event: LiveEvent, kind: 'follow' | 'welcome' | 'gift', priority: number): void {
    const s = settings.get();
    if (!s.tts.enabled) return;
    const nickname = sanitizeNickname(event.viewer?.nickname ?? '觀眾');
    this.speak(tts.prepareText(template, { nickname }, s.profanityWords), kind, {
      priority,
      viewerUniqueId: event.viewer?.uniqueId
    });
  }

  /** 送出朗讀請求（含合成與備援），音訊主機負責實際播放 */
  speak(text: string, kind: 'comment' | 'welcome' | 'gift' | 'follow' | 'system' | 'test', meta: { priority?: number; viewerUniqueId?: string } = {}): void {
    const s = settings.get();
    if (!s.tts.enabled && kind !== 'test') return;
    const utterance = tts.enqueue(text, kind, this.ttsOptions(s), meta);
    if (!utterance) return;

    void (async () => {
      const result = await tts.synthesize(utterance.text, this.ttsOptions(s));
      if (!result.ok) {
        logger.warn('tts', `語音合成失敗（${result.errorCode ?? 'unknown'}）`);
        return;
      }
      this.emitMessage({
        target: 'audio',
        type: 'voice.play',
        data: {
          id: utterance.id,
          text: utterance.text,
          audioBase64: result.audioBase64,
          mime: result.mime,
          engine: result.engine,
          rate: s.tts.rate,
          pitch: s.tts.pitch,
          volume: s.tts.volume
        }
      });

      // 送出即閃避：不能依賴音訊主機回報（回報可能延遲或遺失），
      // 並設定安全上限，確保任何情況下音樂都會恢復，不會永遠很小聲。
      audioRouter.duck('voice');
      if (this.duckSafetyTimer) clearTimeout(this.duckSafetyTimer);
      this.duckSafetyTimer = setTimeout(() => {
        this.duckSafetyTimer = null;
        if (!tts.stats().speaking) audioRouter.unduck('voice');
      }, 60_000);
    })();
  }

  /* ---------------------------- 音樂控制 ---------------------------- */

  playNext(allowDefault = true): void {
    this.musicRequestId = '';
    this.triedCandidates.clear();
    const s = settings.get();
    let item: QueueItem | null = songQueue.takeNext(s.youtube.enabled);
    if (!item && s.youtube.enabled && allowDefault && this.defaultPool.length > 0) {
      const song = this.defaultPool[this.poolCursor % this.defaultPool.length]!;
      this.poolCursor += 1;
      const added = songQueue.add(
        { ...song, requestedBy: undefined, addedAt: Date.now(), source: 'playlist' },
        {
          autoApprove: true,
          vipPriority: false,
          maxPerUser: 0,
          maxDurationSec: 0,
          duplicateFilter: false,
          blacklistKeywords: [],
          cooldownSec: 0,
          profanityWords: [],
          isVip: () => false,
          isBlacklisted: () => false
        }
      );
      if (added.ok) item = songQueue.takeNext();
    }

    if (!item) {
      this.nowPlaying = { ...this.nowPlaying, item: null, status: this.nowPlaying.errorDetail ? 'error' : 'idle', positionSec: 0, durationSec: 0 };
      this.broadcastNowPlaying();
      return;
    }

    this.nowPlaying = {
      item,
      status: 'loading',
      positionSec: 0,
      durationSec: item.durationSec,
      volume: s.youtube.musicVolume
    };
    this.broadcastNowPlaying();
    this.sendMusicToHost(item, 0);
    this.notify('點歌', `正在載入：${item.title}`);
  }

  private sendMusicToHost(item: QueueItem, positionSec: number): void {
    const volume = settings.get().youtube.musicVolume;
    const requestId = this.musicRequestId = randomUUID();
    this.musicWaitingSince = 0;
    this.musicStalledSince = Date.now();
    this.triedCandidates.add(item.videoId);
    if (!item.assetId && pearManager.status().connected) {
      // 互斥播放：先停止舊播放器，再僅交由 Pear Desktop 播放，避免雙重播放
      this.emitMessage({ target: 'audio', type: 'music.stop' });
      void (async () => {
        await pearManager.adapter.setVolume(volume);
        const enqueued = await pearManager.adapter.enqueueVideo(item.videoId, 'INSERT_AFTER_CURRENT_VIDEO');
        if (enqueued) await pearManager.adapter.play();
      })();
      return;
    }
    if (item.assetId && pearManager.status().connected) {
      // 雙向互斥：切換回本機音樂時停止 Pear Desktop
      void pearManager.adapter.pause();
    }
    this.emitMessage({
      target: 'audio',
      type: 'music.play',
      data: item.assetId
        ? { assetId: item.assetId, url: `/media/${encodeURIComponent(item.assetId)}`, title: item.title, volume, requestId }
        : { videoId: item.videoId, title: item.title, startSec: positionSec, volume, requestId }
    });
  }

  skipCurrent(reason = '使用者操作'): void {
    const current = songQueue.current();
    if (current) {
      songQueue.markFinished('skipped');
      this.notify('播放', `已跳過：${current.title}（${reason}）`);
    }
    if (pearManager.status().connected) void pearManager.adapter.next();
    this.emitMessage({ target: 'audio', type: 'music.stop' });
    this.nowPlaying = { ...this.nowPlaying, item: null, status: 'idle' };
    this.broadcastNowPlaying();
    this.playNext();
  }

  pauseMusic(): void {
    if (pearManager.status().connected) void pearManager.adapter.pause();
    this.emitMessage({ target: 'audio', type: 'music.pause' });
    this.nowPlaying = { ...this.nowPlaying, status: 'paused' };
    this.broadcastNowPlaying();
  }

  resumeMusic(): void {
    if (pearManager.status().connected) void pearManager.adapter.play();
    this.emitMessage({ target: 'audio', type: 'music.resume' });
    if (this.nowPlaying.item) this.nowPlaying = { ...this.nowPlaying, status: 'loading' };
    this.broadcastNowPlaying();
  }

  setMusicVolume(volume: number): void {
    const v = Math.max(0, Math.min(100, Math.round(volume)));
    settings.patch({ youtube: { musicVolume: v } });
    if (pearManager.status().connected) void pearManager.adapter.setVolume(v);
    this.emitMessage({ target: 'audio', type: 'music.volume', data: { volume: v } });
    this.nowPlaying = { ...this.nowPlaying, volume: v };
    this.broadcastNowPlaying();
  }

  private broadcastNowPlaying(): void {
    this.emitMessage({ target: 'overlay', type: 'nowplaying', data: this.nowPlaying });
    this.emitMessage({ target: 'ui', type: 'nowplaying', data: this.nowPlaying });
  }

  /** 音訊主機回報的播放狀態 */
  onAudioHostMessage(type: string, data: unknown): void {
    const playback = data as { requestId?: string; code?: number | string; message?: string } | undefined;
    if (type.startsWith('music.') && (!this.musicRequestId || playback?.requestId !== this.musicRequestId)) return;
    switch (type) {
      case 'music.started': {
        songQueue.confirmPlaying();
        this.lastMusicStartedAt = Date.now();
        this.lastYoutubeError = '';
        this.musicWaitingSince = 0;
        this.nowPlaying = { ...this.nowPlaying, status: 'playing', errorDetail: undefined };
        this.broadcastNowPlaying();
        break;
      }
      case 'music.progress': {
        const payload = data as { positionSec?: number; durationSec?: number };
        this.nowPlaying = {
          ...this.nowPlaying,
          positionSec: Math.round(payload.positionSec ?? 0),
          durationSec: Math.round(payload.durationSec ?? this.nowPlaying.durationSec)
        };
        this.broadcastNowPlaying();
        break;
      }
      case 'music.ended': {
        songQueue.markFinished('played');
        this.nowPlaying = { ...this.nowPlaying, item: null, status: 'idle' };
        this.broadcastNowPlaying();
        this.playNext();
        break;
      }
      case 'music.paused':
        this.nowPlaying = { ...this.nowPlaying, status: 'paused' };
        this.broadcastNowPlaying();
        break;
      case 'music.waiting':
        this.musicWaitingSince ||= Date.now();
        this.nowPlaying = { ...this.nowPlaying, status: 'loading', errorDetail: sanitizeText(playback?.message, 140) };
        this.broadcastNowPlaying();
        break;
      case 'music.error': {
        this.lastYoutubeErrorAt = Date.now();
        const detail = sanitizeText(playback?.message ?? '播放失敗', 140);
        this.lastYoutubeError = playback?.code ? `${playback.code}：${detail}` : detail;
        const current = this.nowPlaying.item;
        const currentSettings = settings.get();
        const maxDuration = currentSettings.youtube.maxDurationSec;
        const next = playback?.code === 101 || playback?.code === 150
          ? current?.alternatives?.slice(0, 4).find((candidate) =>
              /^[A-Za-z0-9_-]{11}$/.test(candidate.videoId) && !this.triedCandidates.has(candidate.videoId)
              && (maxDuration <= 0 || candidate.durationSec <= maxDuration)
              && !containsProfanity(`${candidate.title} ${candidate.channelTitle}`, [...currentSettings.youtube.blacklistKeywords, ...currentSettings.profanityWords]))
          : undefined;
        if (next && current) {
          const item = songQueue.replaceCurrentVideo(next) ?? { ...current, ...next };
          this.nowPlaying = { ...this.nowPlaying, item, status: 'loading', positionSec: 0, durationSec: item.durationSec, errorDetail: undefined };
          this.notify('點歌', '這個版本禁止嵌入，正在嘗試另一個搜尋結果');
          this.broadcastNowPlaying();
          this.sendMusicToHost(item, 0);
          break;
        }
        if ((playback?.code === 101 || playback?.code === 150) && current && /^[A-Za-z0-9_-]{11}$/.test(current.videoId)) {
          const watchUrl = `https://www.youtube.com/watch?v=${current.videoId}`;
          const fallbackMsg = `此版本禁止嵌入播放（錯誤 ${playback.code}），已於程式內建 YouTube 官方視窗開啟（${watchUrl}）。`;
          this.nowPlaying = { ...this.nowPlaying, status: 'paused', errorDetail: fallbackMsg };
          this.emit('youtube.fallback', { videoId: current.videoId, title: current.title, url: watchUrl });
          this.notify('點歌備援', fallbackMsg);
          this.broadcastNowPlaying();
          break;
        }
        songQueue.markFinished('failed', this.lastYoutubeError);
        this.notify('播放失敗', `${this.lastYoutubeError}，已跳過這首歌`);
        this.nowPlaying = { ...this.nowPlaying, item: null, status: 'error', errorDetail: this.lastYoutubeError };
        this.playNext(false);
        break;
      }
      case 'voice.started':
        this.markVoiceStarted();
        audioRouter.duck('voice');
        tts.setSpeaking(true);
        break;
      case 'voice.ended':
        audioRouter.unduck('voice');
        tts.setSpeaking(false);
        if (this.duckSafetyTimer) {
          clearTimeout(this.duckSafetyTimer);
          this.duckSafetyTimer = null;
        }
        break;
      case 'voice.error':
        this.markVoiceFailed((data as { code?: string } | undefined)?.code ?? 'voice.error');
        audioRouter.unduck('voice');
        tts.setSpeaking(false);
        if (this.duckSafetyTimer) {
          clearTimeout(this.duckSafetyTimer);
          this.duckSafetyTimer = null;
        }
        break;
      case 'effect.started':
        audioRouter.duck(`effect:${(data as { id?: string })?.id ?? 'legacy'}`);
        break;
      case 'effect.ended':
        audioRouter.unduck(`effect:${(data as { id?: string })?.id ?? 'legacy'}`);
        break;
      case 'animation.ended':
        animations.finish(String((data as { id?: string })?.id ?? ''), 'ended');
        break;
      default:
        break;
    }
    this.pushStatus();
  }

  /* ---------------------------- 狀態 / 測試 ---------------------------- */

  recentEvents(limit = 50): LiveEvent[] {
    return this.events.slice(-limit);
  }

  recentNotifications(): typeof this.notifications {
    return [...this.notifications];
  }

  nowPlayingState(): NowPlayingState {
    return { ...this.nowPlaying };
  }

  youtubeError(): string {
    return this.lastYoutubeError;
  }

  /**
   * 八態健康判定（2026-12 修正）
   * 每一項都寫出「依據哪個真實訊號」，避免舊版「功能開關打開就顯示正常」的假象。
   */
  private serviceStates(): Record<string, ServiceHealthDetail> {
    const s = settings.get();
    const ttsStats = tts.stats();
    const adapter = this.adapterStatus.state;
    const simulated = s.tiktok.adapter === 'simulator';
    const states: Record<string, ServiceHealthDetail> = {};

    // TikTok
    if (!this.running && !s.tiktok.username) {
      states.tiktok = { state8: 'not_configured', statusLabel: '尚未設定', evidence: '尚未啟動直播助手，也沒有設定自動啟動' };
    } else if (simulated) {
      states.tiktok = { state8: 'simulated', statusLabel: '模擬模式', evidence: '目前事件由模擬器產生，不代表真實 TikTok 連線' };
    } else if (adapter === 'connected') {
      states.tiktok = { state8: 'running', statusLabel: '直播間已連線', evidence: `觀看人數 ${this.adapterStatus.viewerCount ?? '尚未取得'}，各類事件請查看即時事件頁` };
    } else if (this.adapterStatus.detail === 'E_TIKTOK_NOT_LIVE') {
      states.tiktok = { state8: 'waiting_live', statusLabel: '等待開播', evidence: '已連上 TikTok，但這個帳號目前沒有開播' };
    } else if (this.adapterStatus.detail === 'E_TIKTOK_NO_USERNAME') {
      states.tiktok = { state8: 'not_configured', statusLabel: '尚未設定', evidence: '沒有填入 TikTok 帳號' };
    } else if (this.running && adapter === 'reconnecting') {
      states.tiktok = { state8: 'repairing', statusLabel: '自動修復中', evidence: `連線中斷，正在自動重連（${this.adapterStatus.detail || '重連中'}）` };
    } else if (this.running) {
      states.tiktok = { state8: 'disconnected', statusLabel: '連線中斷', evidence: `目前沒有連線（${this.adapterStatus.detail || '未連線'}）` };
    } else {
      states.tiktok = { state8: 'disconnected', statusLabel: '連線中斷', evidence: '直播助手未執行' };
    }

    // 音樂播放器（Pear Desktop 優先）
    const pear = pearManager.status();
    if (!s.youtube.enabled) {
      states.youtube = { state8: 'not_configured', statusLabel: '尚未設定', evidence: '點歌功能已關閉' };
    } else if (pear.connected) {
      states.youtube = { state8: 'running', statusLabel: '正常運作', evidence: 'Pear Desktop 本機 API 已連線（127.0.0.1:26538）' };
    } else if (pear.running) {
      states.youtube = { state8: 'unverified', statusLabel: '啟動／連線中', evidence: pear.lastError ? `Pear Desktop 連線中：${pear.lastError}` : 'Pear Desktop 已啟動，正在等待本機 API 就緒' };
    } else if (!this.audioHostConnected) {
      states.youtube = {
        state8: 'disconnected',
        statusLabel: pear.available ? '連線中斷' : '尚未下載',
        evidence: pear.available
          ? (pear.lastError || '音樂播放器（Pear Desktop／音訊主機）未連線')
          : '尚未下載 Pear Desktop，且音訊主機沒有連上'
      };
    } else if (this.nowPlaying.status === 'playing') {
      states.youtube = { state8: 'running', statusLabel: '正常運作', evidence: `播放器回報正在播放：${this.nowPlaying.item?.title ?? ''}` };
    } else if (this.lastYoutubeError && this.lastYoutubeErrorAt > this.lastMusicStartedAt) {
      states.youtube = { state8: 'error', statusLabel: '功能異常', evidence: `最近一次播放失敗：${this.lastYoutubeError}` };
    } else if (this.lastMusicStartedAt > 0) {
      states.youtube = { state8: 'running', statusLabel: '正常運作', evidence: '播放器曾實際回報開始播放（含播放時間前進）' };
    } else {
      states.youtube = {
        state8: 'unverified',
        statusLabel: '尚未驗證',
        evidence: youtube.hasApiKey() ? '尚未播放過任何歌曲' : '未設定金鑰（可使用貼網址點歌或 Pear Desktop），尚未播放過'
      };
    }

    // 語音
    if (!s.tts.enabled) {
      states.tts = { state8: 'not_configured', statusLabel: '尚未設定', evidence: '語音朗讀已關閉' };
    } else if (!this.audioHostConnected) {
      states.tts = { state8: 'disconnected', statusLabel: '連線中斷', evidence: '音訊主機沒有連上，無法播放語音' };
    } else if (this.lastVoiceErrorAt > this.lastVoicePlayedAt && Date.now() - this.lastVoiceErrorAt < 300_000) {
      states.tts = { state8: 'error', statusLabel: '功能異常', evidence: `最近一次語音失敗：${this.lastVoiceErrorDetail || '未知原因'}` };
    } else if (this.lastVoicePlayedAt > 0) {
      states.tts = { state8: 'running', statusLabel: '正常運作', evidence: `音訊主機已回報實際播放（引擎：${ttsStats.activeEngine}，佇列 ${ttsStats.queueLength}）` };
    } else {
      states.tts = { state8: 'unverified', statusLabel: '尚未驗證', evidence: `已開啟但還沒播放過語音（引擎：${ttsStats.activeEngine}）` };
    }

    // 圖層
    if (this.overlayClients > 0) {
      states.overlays = { state8: 'running', statusLabel: '正常運作', evidence: `${this.overlayClients} 個圖層已連線並持續回報` };
    } else {
      states.overlays = { state8: 'not_configured', statusLabel: '尚未設定', evidence: '目前沒有任何圖層連線（尚未把網址貼到 LIVE Studio）' };
    }

    // 音訊
    states.audio = this.audioHostConnected
      ? { state8: 'running', statusLabel: '正常運作', evidence: audioRouter.mix().ducking ? '音訊主機在線，音樂閃避中' : '音訊主機在線' }
      : { state8: 'disconnected', statusLabel: '連線中斷', evidence: '音訊主機沒有連上' };

    // OBS（選用）
    const obsState = obs.status();
    states.obs = obsState.state === 'connected'
      ? { state8: 'running', statusLabel: '正常運作', evidence: 'OBS WebSocket 已連線' }
      : s.obs.enabled
        ? { state8: 'disconnected', statusLabel: '連線中斷', evidence: obsState.detail || 'OBS 沒有連上（選用功能）' }
        : { state8: 'not_configured', statusLabel: '尚未設定', evidence: '未啟用 OBS（本程式以 LIVE Studio 為主，OBS 為選用）' };

    states.app = this.running
      ? { state8: 'running', statusLabel: '正常運作', evidence: `直播助手執行中（啟動於 ${new Date(this.startedAt || Date.now()).toLocaleTimeString('zh-TW', { hour12: false })}）` }
      : { state8: 'not_configured', statusLabel: '尚未設定', evidence: '直播助手尚未啟動' };

    return states;
  }

  status(): ServiceStatus {
    const s = settings.get();
    const quota = youtube.quotaSnapshot();
    const ttsStats = tts.stats();
    return {
      tiktok: {
        state: this.adapterStatus.state,
        health: this.adapterStatus.state === 'connected' ? 'ok' : this.running ? 'warn' : 'off',
        detail:
          this.adapterStatus.detail === 'E_TIKTOK_NOT_LIVE'
            ? '等待開播中'
            : this.adapterStatus.detail,
        viewerCount: this.adapterStatus.viewerCount,
        reception: this.adapter?.status().reception ?? this.adapterStatus.reception,
        liveStartedAt: this.adapterStatus.liveStartedAt
      },
      youtube: {
        state: s.youtube.enabled ? (pearManager.status().connected || this.nowPlaying.status === 'playing' ? 'connected' : 'idle') : 'disconnected',
        health: s.youtube.enabled ? (pearManager.status().connected || youtube.hasApiKey() ? 'ok' : 'warn') : 'off',
        detail: !s.youtube.enabled
          ? '已關閉'
          : pearManager.status().connected
            ? (this.nowPlaying.item ? `Pear 播放中：${this.nowPlaying.item.title}` : 'Pear Desktop 已連線')
            : !youtube.hasApiKey()
              ? '免金鑰點歌：貼網址或影片 ID'
              : this.nowPlaying.item
                ? `播放中：${this.nowPlaying.item.title}`
                : '待機中',
        quotaUsed: quota.used,
        quotaLimit: quota.limit,
        quotaResetAt: quota.resetAt
      },
      tts: {
        state: s.tts.enabled ? 'connected' : 'disconnected',
        health: s.tts.enabled ? 'ok' : 'off',
        detail: s.tts.enabled ? `引擎：${ttsStats.activeEngine}` : '已關閉',
        engine: ttsStats.activeEngine,
        queueLength: ttsStats.queueLength
      },
      obs: {
        state: obs.status().state,
        health: obs.status().state === 'connected' ? 'ok' : s.obs.enabled ? 'warn' : 'off',
        detail: obs.status().detail,
        sceneName: obs.status().sceneName
      },
      overlays: {
        state: this.overlayClients > 0 ? 'connected' : 'disconnected',
        health: this.overlayClients > 0 ? 'ok' : 'warn',
        detail: this.overlayClients > 0 ? `${this.overlayClients} 個圖層已連線` : '尚無圖層連線（請把網址貼到 LIVE Studio）',
        connectedClients: this.overlayClients
      },
      audio: {
        state: this.audioHostConnected ? 'connected' : 'disconnected',
        health: this.audioHostConnected ? 'ok' : 'warn',
        detail: this.audioHostConnected ? (audioRouter.mix().ducking ? '音樂閃避中' : '正常') : '音訊主機未連線',
        ducking: audioRouter.mix().ducking
      },
      app: {
        state: this.running ? 'connected' : 'idle',
        health: this.running ? 'ok' : 'off',
        detail: this.running ? '直播助手執行中' : '已停止',
        startedAt: this.startedAt,
        version: APP_VERSION
      },
      serviceStates: this.serviceStates()
    };
  }

  pushStatus(): void {
    this.emitMessage({ target: 'ui', type: 'status', data: this.status() });
  }

  /* 測試 / 預覽 */

  testVoice(text: string): void {
    this.speak(text || '你好，我是直播助手，語音朗讀測試成功', 'test', { priority: 90 });
  }

  testAnimation(trigger: string, viewer?: { uniqueId: string; nickname: string }, ruleId?: string): string | undefined {
    const configured = settings.get().animations.find((rule) => ruleId ? rule.id === ruleId : rule.trigger === trigger && rule.enabled);
    const rule = configured ?? animations.makeTestRule(trigger as never);
    return animations.triggerRule(rule, viewer)?.animation.id;
  }

  testEffect(group: EffectGroup, ruleId?: string): boolean {
    const profile = settings.get().effects[group];
    if (!this.audioHostConnected || !profile?.sound) return false;
    const rule = settings.get().animations.find((candidate) => candidate.id === ruleId && candidate.trigger === group);
    const sound = animations.resolveSound(rule ?? { trigger: group });
    if (!sound) return false;
    this.emitMessage({ target: 'audio', type: 'effect.play', data: {
      id: `effect-preview-${group}`, group, test: true, url: `/media/${encodeURIComponent(sound.id)}`,
      volume: profile.volume, maxSeconds: profile.maxSeconds
    } });
    return true;
  }

  simulateEvent(event: LiveEvent): void {
    bus.publish(event);
  }
}

export const runtime = new Runtime();
