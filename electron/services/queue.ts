import { EventEmitter } from 'node:events';
import { queueFile } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';
import { logger } from './logger.js';
import { containsProfanity, sanitizeUniqueId } from '../../shared/sanitize.js';
import type { QueuePolicy } from '../../shared/song-permissions.js';
import type { QueueItem, Song } from '../../shared/types.js';

/**
 * 點歌佇列引擎（純邏輯，可單獨測試）
 * 規則集中在此，避免規則散落在 UI 與指令處理器裡。
 */

export interface QueueRules {
  policy?: QueuePolicy;
  giftPriority?: boolean;
  autoApprove: boolean;
  vipPriority: boolean;
  maxPerUser: number;
  maxDurationSec: number;
  duplicateFilter: boolean;
  blacklistKeywords: string[];
  cooldownSec: number;
  profanityWords: string[];
  isVip: (uniqueId: string) => boolean;
  isBlacklisted: (uniqueId: string) => boolean;
}

export type AddResult =
  | { ok: true; item: QueueItem; needsApproval: boolean; message: string }
  | { ok: false; reason: string; code: AddFailureCode };

export type AddFailureCode =
  | 'BLACKLISTED'
  | 'DUPLICATE'
  | 'LIMIT_REACHED'
  | 'TOO_LONG'
  | 'KEYWORD_BLOCKED'
  | 'COOLDOWN'
  | 'INVALID';

interface PersistShape {
  items: QueueItem[];
  currentId: string | null;
  savedAt: number;
  history?: QueueItem[];
}

const MAX_ITEMS = 200;

export class SongQueue extends EventEmitter {
  private items: QueueItem[] = [];
  private currentId: string | null = null;
  private lastAddAt = new Map<string, number>();
  private lastViewerAddAt = 0;
  private history: QueueItem[] = [];
  private loaded = false;

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    const result = readJson<PersistShape>(
      queueFile(),
      () => ({ items: [], currentId: null, savedAt: Date.now() }),
      (v) => typeof v === 'object' && v !== null && Array.isArray((v as PersistShape).items)
    );
    const stored = result.value.items.filter((item) => item && typeof item.videoId === 'string');
    const finished = new Set(['played', 'failed', 'skipped', 'rejected']);
    this.items = stored.filter((item) => !finished.has(item.status)).slice(0, MAX_ITEMS);
    const history = Array.isArray(result.value.history) ? result.value.history : [];
    this.history = [...new Map([...history, ...stored.filter((item) => finished.has(item.status))]
      .filter((item) => item && typeof item.id === 'string' && finished.has(item.status))
      .map((item) => [item.id, item])).values()].slice(-100);
    this.currentId = result.value.currentId ?? null;
    // 上次關閉時正在播放的歌，下次啟動重新排回佇列最前面
    const current = this.items.find((i) => i.id === this.currentId);
    if (current && ['loading', 'playing'].includes(current.status)) {
      current.status = 'queued';
      this.currentId = null;
    }
    logger.info('queue', `已載入佇列：${this.items.length} 首`);
  }

  private persist(): void {
    writeJsonAtomic(queueFile(), {
      items: this.items,
      currentId: this.currentId,
      savedAt: Date.now(),
      history: this.history
    } satisfies PersistShape);
    this.emit('changed', this.snapshot());
  }

  snapshot(): { items: QueueItem[]; currentId: string | null; current: QueueItem | null; history: QueueItem[] } {
    this.load();
    return {
      items: this.items.map((i) => ({ ...i })),
      currentId: this.currentId,
      current: this.items.find((i) => i.id === this.currentId) ?? null,
      history: this.history.slice(-30).map((i) => ({ ...i }))
    };
  }

  size(): number {
    return this.items.filter((i) => i.status === 'queued' || i.status === 'loading' || i.status === 'playing').length;
  }

  /** 加入點歌：回傳可讀的中文結果，指令處理器直接朗讀 */
  add(song: Song, rules: QueueRules): AddResult {
    this.load();
    const requester = song.requestedBy;
    const uniqueId = requester ? sanitizeUniqueId(requester.uniqueId) : '';
    const policy = uniqueId ? rules.policy : undefined;
    const isVip = Boolean(requester && (requester.isVip || rules.isVip(uniqueId)));
    const exempt = isVip && policy?.vipExemptLimits === true;
    const now = Date.now();
    const limits = [rules.maxPerUser, policy?.maxPerUser ?? 0].filter((limit) => limit > 0);
    const maxPerUser = limits.length ? Math.min(...limits) : 0;

    if (uniqueId && rules.isBlacklisted(uniqueId)) {
      return { ok: false, reason: '你目前在黑名單中，無法點歌', code: 'BLACKLISTED' };
    }

    const haystack = `${song.title} ${song.channelTitle}`;
    if (rules.blacklistKeywords.length && containsProfanity(haystack, rules.blacklistKeywords)) {
      return { ok: false, reason: '這首歌含有禁止的關鍵字', code: 'KEYWORD_BLOCKED' };
    }
    if (rules.profanityWords.length && containsProfanity(haystack, rules.profanityWords)) {
      return { ok: false, reason: '這首歌的名稱含有不適合的詞語', code: 'KEYWORD_BLOCKED' };
    }

    if (policy && (policy.blockedVideoIds.includes(song.videoId)
      || containsProfanity(song.title, policy.blockedTitles) || containsProfanity(song.channelTitle, policy.blockedArtists))) {
      return { ok: false, reason: '這首歌已列入點歌封鎖規則', code: 'KEYWORD_BLOCKED' };
    }

    if ((rules.duplicateFilter || policy?.duplicateLimit) && this.items.some((i) => (song.assetId ? i.assetId === song.assetId : !i.assetId && i.videoId === song.videoId) && ['pending_approval', 'queued', 'loading', 'playing'].includes(i.status))) {
      return { ok: false, reason: '這首歌已經在歌單裡了', code: 'DUPLICATE' };
    }

    if (policy && (policy.globalCooldownSec ?? 0) * 1000 > now - this.lastViewerAddAt) {
      return { ok: false, reason: '直播間點歌冷卻中，請稍後再試', code: 'COOLDOWN' };
    }

    const cooldownSec = Math.max(rules.cooldownSec, policy?.userCooldownSec ?? 0);
    if (uniqueId && !exempt && cooldownSec > 0) {
      const last = this.lastAddAt.get(uniqueId) ?? 0;
      const waitSec = Math.ceil((cooldownSec * 1000 - (now - last)) / 1000);
      if (waitSec > 0) {
        return { ok: false, reason: `請等 ${waitSec} 秒後再點歌`, code: 'COOLDOWN' };
      }
    }

    if (uniqueId && !exempt && maxPerUser > 0) {
      const mine = this.items.filter(
        (i) => i.requestedBy?.uniqueId === uniqueId && (i.status === 'queued' || i.status === 'pending_approval')
      ).length;
      if (mine >= maxPerUser) {
        return { ok: false, reason: `每人最多點 ${maxPerUser} 首，你已經點滿了`, code: 'LIMIT_REACHED' };
      }
    }

    if (policy && song.durationSec > 0 && song.durationSec < policy.minDurationSec) {
      return { ok: false, reason: '歌曲短於直播間點歌長度下限', code: 'INVALID' };
    }
    const durationLimits = [rules.maxDurationSec, policy?.maxDurationSec ?? 0].filter((limit) => limit > 0);
    const maxDuration = durationLimits.length ? Math.min(...durationLimits) : 0;
    if (maxDuration > 0 && song.durationSec > maxDuration) {
      return {
        ok: false,
        reason: `歌曲長度超過 ${Math.round(maxDuration / 60)} 分鐘限制`,
        code: 'TOO_LONG'
      };
    }

    if (this.items.length >= Math.min(MAX_ITEMS, policy?.globalMax || MAX_ITEMS)) {
      return { ok: false, reason: '歌單已滿，請稍後再點', code: 'INVALID' };
    }

    const autoApprove = rules.autoApprove && !policy?.requireApproval;
    const vipPriority = isVip && rules.vipPriority && (!policy || policy.mode === 'vip_first');
    const giftPriority = policy?.mode === 'gift_first' && rules.giftPriority;
    const item: QueueItem = {
      ...song,
      id: `q-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      status: autoApprove ? 'queued' : 'pending_approval',
      priority: vipPriority || giftPriority ? 100 : 0,
      requestedBy: requester ? { ...requester, isVip } : undefined
    };

    if (policy?.mode === 'fair_round_robin') {
      const eligible = this.items.filter((entry) => entry.id !== this.currentId && entry.status === item.status);
      const round = eligible.filter((entry) => entry.requestedBy?.uniqueId === uniqueId).length;
      const counts = new Map<string, number>();
      const before = eligible.find((entry) => {
        if (entry.priority > 100 || !entry.requestedBy) return false;
        const id = entry.requestedBy.uniqueId;
        const count = (counts.get(id) ?? 0) + 1;
        counts.set(id, count);
        return count > round + 1;
      });
      this.items.splice(before ? this.items.indexOf(before) : this.items.length, 0, item);
    } else {
      const before = item.priority > 0 ? this.items.findIndex((entry) => entry.id !== this.currentId && entry.priority < item.priority) : -1;
      this.items.splice(before >= 0 ? before : this.items.length, 0, item);
    }
    if (uniqueId) {
      this.lastViewerAddAt = now;
      this.lastAddAt.set(uniqueId, now);
    }
    this.persist();

    return {
      ok: true,
      item,
      needsApproval: !autoApprove,
      message: autoApprove
        ? `已加入歌單：${song.title}`
        : `已送出點歌，等待主播審核：${song.title}`
    };
  }

  approve(id: string): boolean {
    this.load();
    const item = this.items.find((i) => i.id === id);
    if (!item) return false;
    item.status = 'queued';
    this.persist();
    return true;
  }

  reject(id: string, reason = '主播未通過這首點歌'): boolean {
    this.load();
    const item = this.items.find((i) => i.id === id);
    if (!item) return false;
    item.status = 'rejected';
    item.failReason = reason;
    this.items = this.items.filter((i) => i.id !== id);
    this.persist();
    return true;
  }

  /** 取出下一首（開始載入） */
  takeNext(allowYouTube = true): QueueItem | null {
    this.load();
    const next = this.items.find((i) => i.status === 'queued' && (allowYouTube || Boolean(i.assetId)));
    if (!next) {
      this.currentId = null;
      this.persist();
      return null;
    }
    for (const item of this.items) {
      if (['loading', 'playing'].includes(item.status)) item.status = 'skipped';
    }
    next.status = 'loading';
    this.currentId = next.id;
    this.persist();
    return next;
  }

  replaceCurrentVideo(candidate: NonNullable<Song['alternatives']>[number]): QueueItem | null {
    const current = this.current();
    if (!current) return null;
    const { videoId, title, channelTitle, durationSec, thumbnailUrl } = candidate;
    Object.assign(current, { videoId, title, channelTitle, durationSec, thumbnailUrl, status: 'loading' });
    this.persist();
    return current;
  }

  confirmPlaying(): void {
    const current = this.current();
    if (!current || current.status === 'playing') return;
    current.status = 'playing';
    this.persist();
  }

  /** 目前播放的歌曲 */
  current(): QueueItem | null {
    this.load();
    return this.items.find((i) => i.id === this.currentId) ?? null;
  }

  requeueCurrent(): void {
    const current = this.current();
    if (!current) return;
    current.status = 'queued';
    this.currentId = null;
    this.items = [current, ...this.items.filter((item) => item.id !== current.id)];
    this.persist();
  }

  enqueuePrevious(allowRemote: boolean): boolean {
    const current = this.current();
    const previous = this.history.slice().reverse().find((item) =>
      (item.status === 'played' || item.status === 'skipped') && (allowRemote || item.assetId) &&
      (item.assetId ? item.assetId !== current?.assetId : item.videoId !== current?.videoId));
    if (!previous || this.items.length >= MAX_ITEMS) return false;
    if (current) current.status = 'queued';
    this.currentId = null;
    this.items = [{
      ...previous, id: `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, status: 'queued', playedAt: undefined, failReason: undefined
    }, ...this.items];
    this.persist();
    return true;
  }

  markFinished(status: 'played' | 'failed' | 'skipped', failReason?: string): void {
    this.load();
    const current = this.items.find((i) => i.id === this.currentId);
    if (current) {
      current.status = status;
      current.playedAt = Date.now();
      if (failReason) current.failReason = failReason;
      this.history.push({ ...current });
      if (this.history.length > 100) this.history.shift();
      this.items = this.items.filter((i) => i.id !== current.id);
    }
    this.currentId = null;
    this.persist();
  }

  remove(id: string): boolean {
    this.load();
    const before = this.items.length;
    this.items = this.items.filter((i) => i.id !== id);
    if (this.items.length === before) return false;
    if (this.currentId === id) this.currentId = null;
    this.persist();
    return true;
  }

  move(id: string, direction: -1 | 1): boolean {
    this.load();
    const index = this.items.findIndex((i) => i.id === id);
    if (index < 0) return false;
    const target = index + direction;
    if (target < 0 || target >= this.items.length) return false;
    const a = this.items[index]!;
    const b = this.items[target]!;
    this.items[index] = b;
    this.items[target] = a;
    this.persist();
    return true;
  }

  playNext(id: string): boolean {
    this.load();
    const item = this.items.find((candidate) => candidate.id === id && candidate.status === 'queued');
    if (!item) return false;
    item.priority = Math.max(100, ...this.items.map((candidate) => candidate.priority)) + 1;
    return this.reorder(this.currentId ? [this.currentId, id] : [id]);
  }

  /** 手動排序（圖形化拖曳） */
  reorder(orderedIds: string[]): boolean {
    this.load();
    const map = new Map(this.items.map((i) => [i.id, i]));
    const next: QueueItem[] = [];
    for (const id of orderedIds) {
      const item = map.get(id);
      if (item) {
        next.push(item);
        map.delete(id);
      }
    }
    for (const leftover of map.values()) next.push(leftover);
    this.items = next;
    this.persist();
    return true;
  }

  clearQueue(keepCurrent = true): void {
    this.load();
    this.items = keepCurrent ? this.items.filter((i) => i.id === this.currentId) : [];
    if (!keepCurrent) this.currentId = null;
    this.persist();
  }

  /** 使用者取消自己的點歌 */
  cancelByUser(uniqueId: string): QueueItem | null {
    this.load();
    const id = sanitizeUniqueId(uniqueId);
    const target = this.items.find((i) => i.requestedBy?.uniqueId === id && ['queued', 'pending_approval'].includes(i.status));
    if (!target) return null;
    this.items = this.items.filter((i) => i.id !== target.id);
    this.persist();
    return target;
  }

  pendingApproval(): QueueItem[] {
    this.load();
    return this.items.filter((i) => i.status === 'pending_approval').map((i) => ({ ...i }));
  }

  queuedCountFor(uniqueId: string): number {
    const id = sanitizeUniqueId(uniqueId);
    return this.items.filter((i) => i.requestedBy?.uniqueId === id).length;
  }
}

export const songQueue = new SongQueue();
