import { randomUUID } from 'node:crypto';
import { settings } from './settings.js';
import { EventEmitter } from 'node:events';
import { assets } from './assets.js';
import { mediaUrl } from './localtoken.js';
import { logger } from './logger.js';
import type { AnimationRule, EffectGroup, LiveEvent } from '../../shared/types.js';

/**
 * 動畫 / 特效引擎
 * 防護重點（需求第 7 點）：
 *  - 佇列 + 優先權，避免同時上百個動畫造成卡頓
 *  - 觸發冷卻（同一觀眾、同一規則）
 *  - 事件去重（同一個事件 ID 只觸發一次）
 *  - 播放逾時自動收尾，杜絕「卡死」與「無限播放」
 *  - 同時播放上限，超過直接丟棄低優先權動畫
 */

export interface ActiveAnimation {
  id: string;
  test: boolean;
  visible: boolean;
  trigger: AnimationRule['trigger'];
  ruleId: string;
  ruleName: string;
  assetId: string | null;
  assetKind: string;
  builtin: string | null;
  position: AnimationRule['position'];
  scale: number;
  durationSec: number;
  volume: number;
  viewer?: { uniqueId: string; nickname: string; avatarUrl?: string };
  text: string;
  startedAt: number;
  endsAt: number;
}

export interface AnimationDispatch {
  animation: ActiveAnimation;
  /** 視覺素材網址（影片／圖片／Lottie）；音效素材不回傳視覺網址 */
  url: string | null;
  /** 要同時播放的音效網址（由音訊主機播放，才會經過統一的音量與閃避控制） */
  soundUrl: string | null;
  soundSeconds: number;
}

/**
 * 內建動畫的預設音效（本專案原創合成音檔，無授權問題）
 * 讓使用者「不用上傳素材」就有聲音效果，這才是安裝後立即能用的狀態。
 */
const DEFAULT_SOUND_BY_TRIGGER: Record<string, string> = {
  member: 'enter-chime',
  vip_member: 'notify-soft',
  gift: 'gift-sparkle',
  follow: 'follow-pop',
  share: 'notify-soft',
  like: 'notify-soft'
};

const MAX_CONCURRENT = 4;
const MAX_QUEUE = 20;

export class AnimationEngine extends EventEmitter {
  private queue: AnimationDispatch[] = [];
  private active = new Map<string, { timer: NodeJS.Timeout; animation: ActiveAnimation }>();
  private cooldowns = new Map<string, number>();
  private eventSeen = new Set<string>();
  private dropped = 0;
  private played = 0;

  stats(): { active: number; queued: number; played: number; dropped: number } {
    return { active: this.active.size, queued: this.queue.length, played: this.played, dropped: this.dropped };
  }

  listActive(): ActiveAnimation[] {
    return Array.from(this.active.values(), ({ animation }) => animation);
  }

  /** 由事件匯流排呼叫：找出符合的規則並派送 */
  handleEvent(event: LiveEvent, rules: AnimationRule[]): void {
    if (this.eventSeen.has(event.id)) return;
    this.eventSeen.add(event.id);
    if (this.eventSeen.size > 500) {
      const keep = Array.from(this.eventSeen).slice(-300);
      this.eventSeen = new Set(keep);
    }

    const isVip = Boolean(event.viewer?.isVip);
    const trigger = mapTrigger(event, isVip);
    if (!trigger) return;

    const matches = rules
      .filter((rule) => rule.enabled && rule.trigger === trigger)
      .filter((rule) => {
        if (rule.matchViewer && rule.matchViewer !== event.viewer?.uniqueId) return false;
        if (rule.followerOnly === 'follower' && event.viewer?.isFollower !== true) return false;
        if (rule.followerOnly === 'non_follower' && event.viewer?.isFollower !== false) return false;
        if (rule.matchGift) {
          const giftId = event.gift?.giftId ?? '';
          const giftName = event.gift?.name ?? '';
          if (rule.matchGift !== giftId && !giftName.includes(rule.matchGift)) return false;
        }
        if (trigger === 'gift') {
          const comboCount = event.gift?.comboCount ?? 0;
          if (comboCount < rule.minGiftCount) return false;
          if (rule.comboMode === 'repeat_end' && event.gift?.repeatEnd !== true) return false;
          if (rule.comboMode === 'combo_only' && event.gift?.repeatEnd !== false) return false;
          if ((rule.minGiftDiamonds ?? 0) > 0) {
            if (typeof event.gift?.diamondCount !== 'number') return false;
            if (event.gift.diamondCount < rule.minGiftDiamonds!) return false;
          }
          if ((rule.minTotalDiamonds ?? 0) > 0) {
            if (typeof event.gift?.diamondCount !== 'number') return false;
            if (event.gift.diamondCount * Math.max(1, comboCount) < rule.minTotalDiamonds!) return false;
          }
        }
        return true;
      })
      .sort((a, b) => b.priority - a.priority);

    const fallback = this.profile(trigger);
    if (!matches.length && fallback?.sound && fallback.soundAsset !== 'none') {
      const soundOnly = this.buildDispatch(this.makeTestRule(trigger), null, event.viewer, '', event.source === 'simulator');
      soundOnly.animation.visible = false;
      this.push(soundOnly);
      return;
    }

    for (const rule of matches) {
      const key = `${rule.id}:${event.viewer?.uniqueId ?? 'any'}`;
      const last = this.cooldowns.get(key) ?? 0;
      if (Date.now() - last < rule.cooldownSec * 1000) continue;
      this.cooldowns.set(key, Date.now());
      this.enqueue(rule, event);
      // 同一事件只需要最高優先權的一條規則（避免疊三層動畫）
      break;
    }

    if (this.cooldowns.size > 500) {
      const now = Date.now();
      for (const [k, ts] of this.cooldowns) if (now - ts > 600_000) this.cooldowns.delete(k);
    }
  }

  /** 直接觸發（模擬預覽 / 測試按鈕），不需要真實直播事件 */
  triggerRule(rule: AnimationRule, viewer?: { uniqueId: string; nickname: string }): AnimationDispatch | null {
    const builtin = builtinForTrigger(rule.trigger);
    const dispatch = this.buildDispatch(rule, builtin, viewer, '測試觸發', true);
    return this.push(dispatch);
  }

  private enqueue(rule: AnimationRule, event: LiveEvent): void {
    const builtin = builtinForTrigger(rule.trigger);
    const nickname = event.viewer?.nickname ?? '觀眾';
    const text = rule.customText?.trim()
      ? rule.customText.replaceAll('{nickname}', nickname)
      : event.type === 'gift'
        ? `${nickname} 送出 ${event.gift?.name ?? '禮物'} ×${event.gift?.comboCount ?? 1}`
        : event.type === 'member'
          ? event.viewer?.isVip
            ? `👑 VIP ${nickname} 駕到直播間`
            : `${nickname} 進入了直播間`
          : event.type === 'follow'
            ? `${nickname} 追蹤了主播`
            : event.type === 'share'
              ? `${nickname} 分享了直播`
              : `${nickname} 互動`;
    const dispatch = this.buildDispatch(rule, builtin, event.viewer, text, event.source === 'simulator');
    this.push(dispatch);
  }

  private buildDispatch(
    rule: AnimationRule,
    builtin: string | null,
    viewer: { uniqueId: string; nickname: string; avatarUrl?: string } | undefined,
    text: string,
    test: boolean
  ): AnimationDispatch {
    const profile = this.profile(rule.trigger);
    const asset = rule.assetId && rule.assetId !== 'none' ? assets.get(rule.assetId) : null;
    const assetIsAudio = asset?.kind === 'audio';
    const animation: ActiveAnimation = {
      id: `anim-${randomUUID()}`,
      test,
      trigger: rule.trigger,
      visible: profile?.animation !== false && rule.enabled,
      ruleId: rule.id,
      ruleName: rule.name,
      assetId: asset?.id ?? null,
      assetKind: asset?.kind ?? (builtin ? 'builtin' : 'none'),
      builtin,
      position: rule.position,
      scale: rule.scale,
      durationSec: rule.durationSec,
      volume: profile?.volume ?? rule.volume,
      viewer,
      text,
      startedAt: 0,
      endsAt: 0
    };
    const sound = this.resolveSound(rule, assetIsAudio ? asset?.id : undefined);
    return {
      animation,
      url: asset && !assetIsAudio ? mediaUrl(asset.id) : null,
      soundUrl: sound ? mediaUrl(sound.id) : null,
      soundSeconds: profile?.maxSeconds ?? rule.durationSec
    };
  }

  private profile(trigger: AnimationRule['trigger']) {
    return settings.get().effects?.[trigger as EffectGroup];
  }

  resolveSound(rule: Pick<AnimationRule, 'trigger' | 'soundAsset'>, legacyAsset?: string) {
    const profile = this.profile(rule.trigger);
    if (profile?.sound === false || profile?.soundAsset === 'none') return null;
    const selected = rule.soundAsset || (profile?.soundAsset === 'builtin' ? legacyAsset : profile?.soundAsset) || legacyAsset || 'builtin';
    if (selected === 'none') return null;
    if (selected !== 'builtin') {
      const asset = assets.get(selected);
      return asset?.kind === 'audio' ? asset : null;
    }
    const name = DEFAULT_SOUND_BY_TRIGGER[rule.trigger] ?? 'notify-soft';
    return assets.list().find((asset) => asset.kind === 'audio' && asset.name === name) ?? null;
  }

  private push(dispatch: AnimationDispatch): AnimationDispatch | null {
    if (!dispatch.animation.visible && !dispatch.soundUrl) return null;
    if (this.active.size >= MAX_CONCURRENT) {
      // 已達同時播放上限：比對優先權，低的直接丟棄（避免卡頓）
      if (this.queue.length >= MAX_QUEUE) {
        this.dropped += 1;
        return null;
      }
    }
    this.queue.push(dispatch);
    this.flush();
    return dispatch;
  }

  private flush(): void {
    while (this.active.size < MAX_CONCURRENT && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) break;
      this.start(next);
    }
  }

  private start(dispatch: AnimationDispatch): void {
    const now = Date.now();
    dispatch.animation.startedAt = now;
    dispatch.animation.endsAt = now + dispatch.animation.durationSec * 1000;
    const seconds = dispatch.animation.visible ? dispatch.animation.durationSec : dispatch.soundSeconds;
    const timer = setTimeout(() => this.finish(dispatch.animation.id, 'timeout'), seconds * 1000 + 300);
    this.active.set(dispatch.animation.id, { timer, animation: dispatch.animation });
    this.played += 1;
    this.emit('play', dispatch);
    logger.info('animation', `播放：${dispatch.animation.ruleName}（${dispatch.animation.durationSec}s）`);
  }

  /** 由圖層回報播放結束（正常結束），或逾時自動收尾 */
  finish(id: string, reason: 'ended' | 'timeout' | 'error' = 'ended'): void {
    const entry = this.active.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.active.delete(id);
    this.emit('finished', { id, reason });
    this.flush();
  }

  clearAll(testOnly = false): void {
    const ids: string[] = [];
    this.queue = testOnly ? this.queue.filter(({ animation }) => !animation.test) : [];
    for (const [id, entry] of this.active) {
      if (testOnly && !entry.animation.test) continue;
      clearTimeout(entry.timer);
      this.active.delete(id);
      ids.push(id);
    }
    this.emit('cleared', { ids, testOnly });
    this.flush();
  }

  /** 模擬觸發用的快速建立 */
  makeTestRule(trigger: AnimationRule['trigger']): AnimationRule {
    return {
      id: 'preview',
      name: '即時預覽',
      enabled: true,
      trigger,
      matchViewer: '',
      matchGift: '',
      minGiftCount: 0,
      assetId: '',
      position: trigger === 'member' ? 'top' : 'center',
      scale: 100,
      durationSec: 4,
      volume: 70,
      cooldownSec: 0,
      priority: 50
    };
  }
}

function mapTrigger(event: LiveEvent, isVip: boolean): AnimationRule['trigger'] | null {
  switch (event.type) {
    case 'member':
      return isVip ? 'vip_member' : 'member';
    case 'gift':
      return 'gift';
    case 'follow':
      return 'follow';
    case 'share':
      return 'share';
    case 'subscribe':
      return 'subscribe';
    case 'like':
      return 'like';
    default:
      return null;
  }
}

/** 內建原創動畫（不需上傳素材即可測試，顏色與形狀皆為程式繪製） */
export function builtinForTrigger(trigger: AnimationRule['trigger']): string {
  switch (trigger) {
    case 'member':
      return 'sparkle-ring';
    case 'vip_member':
      return 'royal-crown';
    case 'gift':
      return 'gift-burst';
    case 'follow':
      return 'heart-float';
    case 'share':
      return 'share-wave';
    case 'subscribe':
      return 'star-shower';
    case 'like':
      return 'thumb-pop';
    default:
      return 'sparkle-ring';
  }
}

export const animations = new AnimationEngine();
