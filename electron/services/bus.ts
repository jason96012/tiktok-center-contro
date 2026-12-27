import { traceTikTok } from './tiktok-trace.js';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import type { LiveEvent, LiveEventType } from '../../shared/types.js';
import { logger } from './logger.js';

/**
 * 統一事件匯流排
 * - 所有來源（TikTok Adapter、模擬器、內部指令）都只能透過 publish() 進入系統
 * - 內建去重（同一事件重送會丟棄）、每秒事件上限（防洗版）、監聽者例外隔離
 */

const DEDUPE_TTL_MS = 60_000;
const MAX_EVENTS_PER_SEC = 60;

export type BusHandler = (event: LiveEvent) => void;

class EventBus extends EventEmitter {
  private seen = new Map<string, number>();
  private windowStart = Date.now();
  private windowCount = 0;
  private droppedByRate = 0;
  private droppedByDedupe = 0;
  private received = 0;

  publish(event: LiveEvent): boolean {
    const now = Date.now();
    this.pruneSeen(now);

    if (this.seen.has(event.id)) {
      if (event.source === 'tiktok') traceTikTok('bus.duplicate', event.type);
      this.droppedByDedupe += 1;
      return false;
    }

    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    if (this.windowCount >= MAX_EVENTS_PER_SEC && event.type !== 'live_end' && event.type !== 'live_start') {
      if (event.source === 'tiktok') traceTikTok('bus.rate-limit', event.type);
      this.droppedByRate += 1;
      return false;
    }
    this.windowCount += 1;
    this.received += 1;
    if (event.source === 'tiktok') traceTikTok('bus.accepted', event.type);
    this.seen.set(event.id, now);

    // 同步派送會讓慢速監聽者拖慢整個事件流，這裡以 microtask 方式非阻塞派送
    queueMicrotask(() => {
      this.emit('event', event);
      this.emit(`type:${event.type}`, event);
    });
    return true;
  }

  private pruneSeen(now: number): void {
    if (this.seen.size < 500) return;
    for (const [key, ts] of this.seen) {
      if (now - ts > DEDUPE_TTL_MS) this.seen.delete(key);
      if (this.seen.size < 400) break;
    }
  }

  onEvent(handler: BusHandler): () => void {
    const wrapped = (event: LiveEvent) => {
      try {
        handler(event);
      } catch (err) {
        logger.error('bus', `事件處理發生例外（已隔離）：${String(err)}`);
      }
    };
    this.on('event', wrapped);
    return () => this.off('event', wrapped);
  }

  onType(type: LiveEventType, handler: BusHandler): () => void {
    const wrapped = (event: LiveEvent) => {
      try {
        handler(event);
      } catch (err) {
        logger.error('bus', `事件處理發生例外（已隔離）：${String(err)}`);
      }
    };
    this.on(`type:${type}`, wrapped);
    return () => this.off(`type:${type}`, wrapped);
  }

  stats(): { received: number; droppedByDedupe: number; droppedByRate: number } {
    return { received: this.received, droppedByDedupe: this.droppedByDedupe, droppedByRate: this.droppedByRate };
  }

  resetStats(): void {
    this.received = 0;
    this.droppedByDedupe = 0;
    this.droppedByRate = 0;
  }
}

export const bus = new EventBus();

/** 產生穩定事件 ID，讓重複事件可以被辨識 */
export function makeEventId(parts: Array<string | number | undefined>): string {
  return crypto.createHash('sha1').update(parts.map((p) => String(p ?? '')).join('|')).digest('hex').slice(0, 20);
}
