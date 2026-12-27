import { EventEmitter } from 'node:events';
import { runtime } from './runtime.js';
import { animations } from './animations.js';
import { audioRouter } from './audio.js';
import { songQueue } from './queue.js';
import { settings } from './settings.js';
import { tts } from './tts.js';
import { logger } from './logger.js';

/**
 * Watchdog 健康監控
 * 目的：長時間直播時自動處理「卡住的動畫、逾時的語音、音樂閃避殘留、
 * 記憶體異常成長」等狀況，讓使用者不需要懂技術也能穩定開播。
 */

export interface WatchdogSnapshot {
  lastTickAt: number;
  ticks: number;
  actions: string[];
  memoryMb: number;
  stuckAnimations: number;
  staleVoices: number;
}

const TICK_MS = 15_000;

export class Watchdog extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private snapshot: WatchdogSnapshot = {
    lastTickAt: 0,
    ticks: 0,
    actions: [],
    memoryMb: 0,
    stuckAnimations: 0,
    staleVoices: 0
  };
  private memoryHighWater = 0;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    logger.info('watchdog', '健康監控已啟動');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private record(action: string): void {
    // 以台灣時間顯示（使用者不需要看 ISO 時間字串）
    const now = new Date();
    const hhmmss = now.toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    this.snapshot.actions.push(`${hhmmss} ${action}`);
    if (this.snapshot.actions.length > 30) this.snapshot.actions.shift();
    this.emit('action', action);
    logger.warn('watchdog', action);
  }

  tick(): void {
    this.snapshot.ticks += 1;
    this.snapshot.lastTickAt = Date.now();
    const mem = process.memoryUsage();
    this.snapshot.memoryMb = Math.round(mem.heapUsed / 1024 / 1024);
    this.memoryHighWater = Math.max(this.memoryHighWater, this.snapshot.memoryMb);

    // 1) 動畫卡死：超過「播放時間 + 10 秒」仍在清單中
    const stuck = animations.listActive().filter((a) => a.endsAt > 0 && Date.now() > a.endsAt + 10_000);
    this.snapshot.stuckAnimations = stuck.length;
    for (const animation of stuck) {
      animations.finish(animation.id, 'timeout');
      this.record(`已清理卡住的動畫：${animation.ruleName}`);
    }

    // 2) 語音逾時：佇列中有超過 60 秒的項目（表示音訊主機沒有回應）
    const stale = tts.peekAll().filter((u) => Date.now() - u.createdAt > 60_000);
    this.snapshot.staleVoices = stale.length;
    if (stale.length > 0) {
      tts.clearQueue();
      this.record(`已清理 ${stale.length} 則逾時語音`);
    }

    // 3) 音樂閃避殘留
    if (!tts.stats().speaking && audioRouter.activeDucks().length > 0) {
      const cleared = audioRouter.resetDucking();
      if (cleared > 0) this.record(`已復原背景音樂音量（清除 ${cleared} 個殘留狀態）`);
    }

    // 4) 佇列一致性：正在播放但播放器已停止
    const current = songQueue.current();
    const nowPlaying = runtime.nowPlayingState();
    if (runtime.isRunning() && !current && nowPlaying.item) {
      this.record('偵測到播放狀態不一致，正在自動重新同步');
      runtime.playNext();
    }

    // 5) 播放卡住（音訊主機離線或影片無回應）
    if (runtime.recoverStalledPlayback()) {
      this.record('偵測到播放卡住，已自動跳過並繼續下一首');
    }

    // 6) 記憶體異常：超過 800MB 提醒使用者重啟
    if (this.snapshot.memoryMb > 800 && this.snapshot.memoryMb > this.memoryHighWater * 0.98) {
      this.record(`記憶體使用偏高（${this.snapshot.memoryMb} MB），建議直播結束後重新啟動程式`);
    }

    // 7) 設定自動儲存
    settings.persistNow();
    this.emit('tick', this.snapshot);
  }

  current(): WatchdogSnapshot {
    return { ...this.snapshot };
  }
}

export const watchdog = new Watchdog();
