import fs from 'node:fs';
import path from 'node:path';
import { logger } from './logger.js';
import { settings } from './settings.js';
import { bus } from './bus.js';
import { runtime } from './runtime.js';
import { songQueue } from './queue.js';
import { tts } from './tts.js';
import { audioRouter } from './audio.js';
import { animations } from './animations.js';
import { dataRoot } from './paths.js';
import { makeEventId } from './bus.js';
import type { LiveEvent } from '../../shared/types.js';

/**
 * 長時間穩定度測試（1／8／24 小時）
 *
 * 舊版只有「按鈕 + 提示文字」，這版是真正的背景工作：
 *  - 開始／停止、即時進度、剩餘時間
 *  - 自動注入模擬事件（與正式直播隔離，不呼叫任何付費或平台 API）
 *  - 持續記錄 CPU、記憶體、佇列長度
 *  - 定期做「異常恢復演練」（模擬語音錯誤 → 檢查閃避是否恢復）
 *  - 結束或停止時輸出一份繁體中文 Markdown 報告
 *
 * 隔離原則：
 *  1. 只使用模擬事件（uniqueId 以 soak- 開頭），不連 TikTok、不送禮、不買幣。
 *  2. 若目前是「真實連線且已連上」，拒絕啟動，避免干擾正在進行的直播。
 */

export interface SoakSample {
  at: number;
  elapsedSec: number;
  cpuPercent: number;
  memoryMb: number;
  ttsQueue: number;
  songQueue: number;
  activeAnimations: number;
  injected: number;
  recoveries: number;
  errors: number;
}

export interface SoakStatus {
  running: boolean;
  hours: number;
  startedAt: number;
  endsAt: number;
  elapsedMs: number;
  remainingMs: number;
  progress: number;
  injectedEvents: number;
  recoveries: number;
  errors: number;
  lastInjectionAt: number;
  lastRecoveryAt: number;
  cpuPercent: number;
  memoryMb: number;
  memoryGrowthMb: number;
  queues: { tts: number; songs: number; animations: number };
  samples: SoakSample[];
  isolated: boolean;
  note: string;
}

export interface SoakReport {
  kind: 'tiktok-live-assistant-soak';
  version: 1;
  hours: number;
  startedAt: number;
  endedAt: number;
  plannedMs: number;
  actualMs: number;
  completed: boolean;
  coveragePercent: number;
  isolated: boolean;
  injectedEvents: number;
  recoveries: number;
  errors: number;
  memoryStartMb: number;
  memoryEndMb: number;
  memoryPeakMb: number;
  memoryGrowthMb: number;
  cpuAvg: number;
  cpuPeak: number;
  maxTtsQueue: number;
  maxSongQueue: number;
  maxActiveAnimations: number;
  samples: SoakSample[];
  verdict: 'SIM_PASS' | 'INTERRUPTED' | 'FAIL';
  conclusions: string[];
}

const SAMPLE_LIMIT = 24 * 60 * 60 / 5;

class SoakRunner {
  private timer: NodeJS.Timeout | null = null;
  private startedAt = 0;
  private endsAt = 0;
  private hours = 0;
  private injected = 0;
  private recoveries = 0;
  private errors = 0;
  private lastInjectionAt = 0;
  private lastRecoveryAt = 0;
  private samples: SoakSample[] = [];
  private memoryStartMb = 0;
  private lastCpu = 0;
  private previousCpu = process.cpuUsage();
  private previousCpuAt = process.hrtime.bigint();
  private tickCount = 0;

  isRunning(): boolean {
    return this.timer !== null;
  }

  /** 是否可以在目前環境啟動（避免干擾真實直播） */
  private isolationCheck(): { ok: boolean; note: string } {
    const adapter = settings.get().tiktok.adapter;
    if (adapter === 'connector' && runtime.isRunning()) {
      return {
        ok: false,
        note: '目前是真實 TikTok 連線，長時測試會與正式直播互相干擾；請切到「模擬直播模式」後再測'
      };
    }
    return { ok: true, note: '使用模擬事件（soak- 開頭），不連 TikTok、不送禮、不呼叫付費 API' };
  }

  start(hours: number): { ok: boolean; message: string; status: SoakStatus } {
    if (this.isRunning()) return { ok: false, message: '穩定度測試已在執行中', status: this.status() };
    const isolated = this.isolationCheck();
    if (!isolated.ok) return { ok: false, message: isolated.note, status: this.status() };
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      return { ok: false, message: '測試長度必須介於 0 到 24 小時', status: this.status() };
    }

    this.hours = hours;
    this.startedAt = Date.now();
    this.endsAt = this.startedAt + hours * 3600_000;
    this.injected = 0;
    this.recoveries = 0;
    this.errors = 0;
    this.samples = [];
    this.tickCount = 0;
    this.lastCpu = 0;
    this.previousCpu = process.cpuUsage();
    this.previousCpuAt = process.hrtime.bigint();
    this.memoryStartMb = this.memoryMb();
    this.lastInjectionAt = 0;
    this.lastRecoveryAt = 0;

    logger.info('soak', `穩定度測試開始：${hours} 小時（模擬事件，與正式直播隔離）`);
    this.timer = setInterval(() => void this.tick(), 5000);
    return { ok: true, message: `已開始 ${hours} 小時穩定度測試（模擬事件、與正式直播隔離）`, status: this.status() };
  }

  stop(reason = '使用者停止'): SoakReport {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const report = this.buildReport();
    logger.info('soak', `穩定度測試結束（${reason}）：${report.verdict}，注入 ${report.injectedEvents} 次，恢復演練 ${report.recoveries} 次`);
    this.saveReport(report, reason);
    return report;
  }

  /* ------------------------------ 內部 ------------------------------ */

  private memoryMb(): number {
    const usage = process.memoryUsage();
    return Math.round(usage.rss / 1024 / 1024);
  }

  private cpuPercent(): number {
    const usage = process.cpuUsage();
    const now = process.hrtime.bigint();
    const elapsedUs = Number(now - this.previousCpuAt) / 1000;
    const cpuUs = usage.user - this.previousCpu.user + usage.system - this.previousCpu.system;
    const percent = elapsedUs > 0 ? cpuUs / elapsedUs * 100 : 0;
    this.previousCpu = usage;
    this.previousCpuAt = now;
    const smoothed = Math.round(percent * 10) / 10;
    this.lastCpu = smoothed;
    return smoothed;
  }

  private injectEvent(): LiveEvent {
    const kinds: Array<'member' | 'comment' | 'gift' | 'like'> = ['member', 'comment', 'gift', 'like'];
    const kind = kinds[this.injected % kinds.length]!;
    const viewer = {
      userId: `soak-${(this.injected % 25) + 1}`,
      uniqueId: `soak-${(this.injected % 25) + 1}`,
      nickname: `穩定度測試觀眾${(this.injected % 25) + 1}`
    };
    const base: LiveEvent = {
      id: makeEventId(['soak', this.injected, Date.now()]),
      type: 'member',
      ts: Date.now(),
      viewer,
      source: 'simulator'
    };
    const event: LiveEvent =
      kind === 'comment'
        ? { ...base, type: 'comment', comment: '這首歌好好聽' }
        : kind === 'gift'
          ? {
              ...base,
              type: 'gift',
              gift: { giftId: 'soak-gift', name: '測試禮物', comboCount: 1, diamondCount: 1, repeatEnd: true }
            }
          : kind === 'member'
            ? base
            : { ...base, type: 'like', like: { count: 1, total: this.injected + 1 } };
    bus.publish(event);
    this.injected += 1;
    this.lastInjectionAt = Date.now();
    return event;
  }

  /** 異常恢復演練：故意製造一次語音錯誤，看閃避是否在 3 秒內恢復 */
  private async recoveryDrill(): Promise<void> {
    this.lastRecoveryAt = Date.now();
    if (audioRouter.mix().ducking || !this.isolationCheck().ok) return;
    try {
      audioRouter.duck('voice');
      if (!audioRouter.mix().ducking) throw new Error('未觀察到音樂閃避狀態');
      runtime.onAudioHostMessage('voice.error', { code: 'SOAK_DRILL' });
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (!audioRouter.mix().ducking) {
          this.recoveries += 1;
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      this.errors += 1;
      logger.warn('soak', '恢復演練未通過：語音錯誤後音樂閃避沒有恢復');
    } catch (err) {
      this.errors += 1;
      logger.warn('soak', `恢復演練發生例外：${String((err as Error)?.message ?? err)}`);
    }
  }

  private async tick(): Promise<void> {
    if (!this.isRunning()) return;
    this.tickCount += 1;
    try {
      this.injectEvent();
      // 每 12 次（約 1 分鐘）做一次異常恢復演練
      if (this.tickCount % 12 === 0) await this.recoveryDrill();

      const stats = tts.stats();
      const sample: SoakSample = {
        at: Date.now(),
        elapsedSec: Math.round((Date.now() - this.startedAt) / 1000),
        cpuPercent: this.cpuPercent(),
        memoryMb: this.memoryMb(),
        ttsQueue: stats.queueLength,
        songQueue: songQueue.snapshot().items.length,
        activeAnimations: animations.stats().active,
        injected: this.injected,
        recoveries: this.recoveries,
        errors: this.errors
      };
      this.samples.push(sample);
      if (this.samples.length > SAMPLE_LIMIT) this.samples.shift();

      if (Date.now() >= this.endsAt) {
        this.stop('時間到，正常結束');
      }
    } catch (err) {
      this.errors += 1;
      logger.warn('soak', `取樣時發生例外（已記錄，測試繼續）：${String((err as Error)?.message ?? err)}`);
    }
  }

  private buildReport(): SoakReport {
    const endedAt = Date.now();
    const memoryEndMb = this.memoryMb();
    const memPeak = this.samples.reduce((max, s) => Math.max(max, s.memoryMb), Math.max(this.memoryStartMb, memoryEndMb));
    const cpuValues = this.samples.map((s) => s.cpuPercent);
    const cpuAvg = cpuValues.length ? Math.round((cpuValues.reduce((a, b) => a + b, 0) / cpuValues.length) * 10) / 10 : 0;
    const cpuPeak = cpuValues.length ? Math.max(...cpuValues) : 0;
    const plannedMs = this.hours * 3600_000;
    const actualMs = endedAt - this.startedAt;
    const completed = plannedMs > 0 && actualMs >= plannedMs;

    const conclusions: string[] = [];
    let verdict: SoakReport['verdict'] = 'SIM_PASS';
    const growth = Math.round((memoryEndMb - this.memoryStartMb) * 10) / 10;
    if (this.errors > 0) {
      verdict = 'FAIL';
      conclusions.push(`發生 ${this.errors} 次異常（請看日誌確認原因及恢復結果）`);
    }
    if (growth > 120) {
      verdict = 'FAIL';
      conclusions.push(`記憶體成長 ${growth} MB，超過 120 MB 的觀察門檻，建議延長測試再確認`);
    } else {
      conclusions.push(`記憶體成長 ${growth} MB（起始 ${this.memoryStartMb} MB、結束 ${memoryEndMb} MB、峰值 ${memPeak} MB）`);
    }
    conclusions.push(`平均 CPU ${cpuAvg}%、峰值 ${cpuPeak}%（百分比為主程序相鄰取樣的 CPU 時間差 ÷ 單調時鐘時間差 × 100）`);
    conclusions.push(`事件注入 ${this.injected} 次，異常恢復演練成功 ${this.recoveries} 次`);
    if (!completed) conclusions.push(`測試未跑滿（預定 ${Math.round(plannedMs / 60000)} 分鐘，實際 ${Math.round(actualMs / 60000)} 分鐘）`);
    if (this.samples.length < 2) verdict = 'FAIL';

    if (!completed) verdict = 'INTERRUPTED';

    return {
      kind: 'tiktok-live-assistant-soak',
      version: 1,
      hours: this.hours,
      startedAt: this.startedAt,
      endedAt,
      plannedMs,
      actualMs,
      completed,
      coveragePercent: plannedMs > 0 ? Math.min(100, Math.floor(actualMs / plannedMs * 1000) / 10) : 0,
      isolated: this.isolationCheck().ok,
      injectedEvents: this.injected,
      recoveries: this.recoveries,
      errors: this.errors,
      memoryStartMb: this.memoryStartMb,
      memoryEndMb,
      memoryPeakMb: memPeak,
      memoryGrowthMb: growth,
      cpuAvg,
      cpuPeak,
      maxTtsQueue: this.samples.reduce((m, s) => Math.max(m, s.ttsQueue), 0),
      maxSongQueue: this.samples.reduce((m, s) => Math.max(m, s.songQueue), 0),
      maxActiveAnimations: this.samples.reduce((m, s) => Math.max(m, s.activeAnimations), 0),
      samples: [...this.samples],
      verdict,
      conclusions
    };
  }

  status(): SoakStatus {
    const elapsedMs = this.startedAt ? Date.now() - this.startedAt : 0;
    const remainingMs = this.endsAt ? Math.max(0, this.endsAt - Date.now()) : 0;
    const planned = this.endsAt && this.startedAt ? this.endsAt - this.startedAt : 0;
    const stats = tts.stats();
    const latest = this.samples[this.samples.length - 1];
    return {
      running: this.isRunning(),
      hours: this.hours,
      startedAt: this.startedAt,
      endsAt: this.endsAt,
      elapsedMs,
      remainingMs,
      progress: planned > 0 ? Math.min(1, elapsedMs / planned) : 0,
      injectedEvents: this.injected,
      recoveries: this.recoveries,
      errors: this.errors,
      lastInjectionAt: this.lastInjectionAt,
      lastRecoveryAt: this.lastRecoveryAt,
      cpuPercent: latest?.cpuPercent ?? 0,
      memoryMb: latest?.memoryMb ?? this.memoryMb(),
      memoryGrowthMb: this.startedAt ? Math.round((this.memoryMb() - this.memoryStartMb) * 10) / 10 : 0,
      queues: {
        tts: stats.queueLength,
        songs: songQueue.snapshot().items.length,
        animations: animations.stats().active
      },
      samples: this.samples.slice(-120),
      isolated: this.isolationCheck().ok,
      note: this.isolationCheck().note
    };
  }

  reportMarkdown(report: SoakReport): string {
    const hh = (ms: number): string => `${Math.floor(ms / 3600_000)} 小時 ${Math.round((ms % 3600_000) / 60000)} 分`;
    return [
      `# 穩定度測試報告（${report.hours} 小時）`,
      '',
      `- 結果：**${report.verdict}**`,
      `- 開始：${new Date(report.startedAt).toLocaleString('zh-TW')}`,
      `- 結束：${new Date(report.endedAt).toLocaleString('zh-TW')}`,
      `- 實際長度：${hh(report.actualMs)}（預定 ${hh(report.plannedMs)}${report.completed ? '，已跑滿' : '，未跑滿'}）`,
      `- 時長覆蓋率：${report.coveragePercent}%`,
      `- 隔離：${report.isolated ? '是（只注入模擬事件，不連 TikTok、不呼叫付費 API）' : '否'}`,
      '',
      '## 數據',
      '| 項目 | 數值 |',
      '| --- | --- |',
      `| 注入模擬事件 | ${report.injectedEvents} 次 |`,
      `| 異常恢復演練成功 | ${report.recoveries} 次 |`,
      `| 異常次數 | ${report.errors} 次 |`,
      `| 記憶體（起始 → 結束 → 峰值） | ${report.memoryStartMb} → ${report.memoryEndMb} → ${report.memoryPeakMb} MB |`,
      `| 記憶體成長 | ${report.memoryGrowthMb} MB |`,
      `| CPU（平均／峰值） | ${report.cpuAvg}% / ${report.cpuPeak}% |`,
      `| 語音佇列最大 | ${report.maxTtsQueue} |`,
      `| 點歌佇列最大 | ${report.maxSongQueue} |`,
      `| 同時動畫最大 | ${report.maxActiveAnimations} |`,
      '',
      '## 結論',
      ...report.conclusions.map((line) => `- ${line}`),
      '',
      '> 這是「模擬事件」的長時間測試：能證明長時間運作不會漏記憶體或卡死，',
      '> 但**不代表真實 TikTok 事件**已驗證（那需要 Windows 實機＋開播帳號）。',
      ''
    ].join('\n');
  }

  private saveReport(report: SoakReport, reason: string): void {
    try {
      const dir = path.join(dataRoot(), 'reports');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.writeFileSync(path.join(dir, `soak-${stamp}.md`), `${this.reportMarkdown(report)}\n（結束原因：${reason}）\n`, 'utf8');
      fs.writeFileSync(path.join(dir, `soak-${stamp}.json`), JSON.stringify(report, null, 2), 'utf8');
    } catch (err) {
      logger.warn('soak', `報告寫入失敗：${String((err as Error)?.message ?? err)}`);
    }
  }

  lastReport(): SoakReport | null {
    try {
      const dir = path.join(dataRoot(), 'reports');
      const files = fs.readdirSync(dir).filter((f) => f.startsWith('soak-') && f.endsWith('.json')).sort();
      const latest = files[files.length - 1];
      if (!latest) return null;
      return JSON.parse(fs.readFileSync(path.join(dir, latest), 'utf8')) as SoakReport;
    } catch {
      return null;
    }
  }
}

export const soak = new SoakRunner();
