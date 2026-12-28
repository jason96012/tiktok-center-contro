import { EventEmitter } from 'node:events';
import { logger } from './logger.js';
import type { AudioSettings } from '../../shared/types.js';

/**
 * 統一音訊控制中心
 * 主程序只負責「決定音量該是多少」，實際套用由音訊主機（Web Audio）執行：
 *   music:    背景音樂（YouTube）
 *   voice:    語音朗讀
 *   effect:   動畫 / 送禮音效
 *   system:   系統提示音
 * 當語音或特效播放時，背景音樂降到 duckPercent%，並以 fadeMs 平滑過渡。
 */

export type AudioChannel = 'music' | 'voice' | 'effect' | 'system';

export interface MixState {
  master: number;
  music: number;
  voice: number;
  effect: number;
  system: number;
  ducking: boolean;
  fadeMs: number;
  limiter: boolean;
}

export class AudioRouter extends EventEmitter {
  private settings: AudioSettings | null = null;
  private duckSources = new Set<string>();
  private fadeTimer: NodeJS.Timeout | null = null;

  apply(settings: AudioSettings): void {
    this.settings = settings;
    this.emit('mix', this.mix());
  }

  mix(): MixState {
    const s = this.settings;
    if (!s) {
      return { master: 100, music: 70, voice: 90, effect: 80, system: 60, ducking: false, fadeMs: 450, limiter: true };
    }
    const ducking = Boolean(s.duckEnabled) && this.duckSources.size > 0;
    const musicFactor = ducking ? Math.max(0, Math.min(100, s.duckPercent)) / 100 : 1;
    return {
      master: s.masterVolume,
      music: s.musicEnabled === false || s.musicMuted ? 0 : Math.round(s.musicVolume * musicFactor),
      voice: s.voiceEnabled === false || s.voiceMuted ? 0 : s.voiceVolume,
      effect: s.effectEnabled === false || s.effectMuted ? 0 : s.effectVolume,
      system: s.effectEnabled === false || s.effectMuted ? 0 : Math.round(s.effectVolume * 0.8),
      ducking,
      fadeMs: s.fadeMs,
      limiter: s.limiterEnabled
    };
  }

  /** 開始閃避（語音或特效開始播放） */
  duck(reason: string): void {
    const wasEmpty = this.duckSources.size === 0;
    this.duckSources.add(reason);
    if (wasEmpty) {
      logger.debug('audio', `音樂閃避開始（${reason}）`);
      this.emit('duck', true);
      this.emit('mix', this.mix());
    }
  }

  /** 結束閃避；延遲一點再恢復，避免語音之間音樂忽大忽小 */
  unduck(reason: string): void {
    if (!this.duckSources.delete(reason)) return;
    if (this.duckSources.size === 0) {
      if (this.fadeTimer) clearTimeout(this.fadeTimer);
      this.fadeTimer = setTimeout(() => {
        this.fadeTimer = null;
        if (this.duckSources.size > 0) return;
        logger.debug('audio', '音樂閃避結束');
        this.emit('duck', false);
        this.emit('mix', this.mix());
      }, 250);
    }
  }

  /** Watchdog：清掉殘留的閃避狀態（語音卡住時避免音樂一直是小聲） */
  resetDucking(): number {
    const count = this.duckSources.size;
    this.duckSources.clear();
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (count > 0) {
      logger.warn('audio', `已清除 ${count} 個殘留的音訊閃避狀態`);
      this.emit('duck', false);
      this.emit('mix', this.mix());
    }
    return count;
  }

  activeDucks(): string[] {
    return Array.from(this.duckSources);
  }
}

export const audioRouter = new AudioRouter();
