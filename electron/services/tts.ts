import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CircuitBreaker } from './retry.js';
import { logger } from './logger.js';
import { vault } from './vault.js';
import { maskSensitive, sanitizeText } from '../../shared/sanitize.js';
import { synthesizeEdge } from './tts-edge.js';
import type { TtsEngine } from '../../shared/types.js';

const execFileAsync = promisify(execFile);

/**
 * 語音朗讀服務
 *
 * 架構：主程序負責「產生語音」（雲端/本機合成），實際播放交由隱藏的
 * 音訊主機視窗（Web Audio）執行，這樣才能統一做音量、淡入淡出與音樂閃避。
 *
 * 誠實聲明：
 *  - 「Google 小姐」風格指的是 Google Cloud Text-to-Speech 的台灣中文女聲；
 *    Microsoft 與其他引擎一律如實標示來源，不冒充 Google 官方聲音。
 *  - 未設定金鑰時自動使用免金鑰備援（Windows 內建 / 瀏覽器內建），
 *    介面會明確顯示目前使用的引擎。
 */

export type UtteranceKind = 'comment' | 'welcome' | 'gift' | 'follow' | 'system' | 'test';

export interface Utterance {
  id: string;
  /** 嚴格 FIFO 遞增序號（於事件接收時立即分配） */
  seq: number;
  text: string;
  kind: UtteranceKind;
  priority: number;
  createdAt: number;
  viewerUniqueId?: string;
  engine: TtsEngine;
}

export interface SynthesisResult {
  ok: boolean;
  /** cloud / windows 引擎回傳 MP3/WAV base64；webspeech 為 null（交由音訊主機朗讀） */
  audioBase64: string | null;
  mime: string;
  engine: TtsEngine;
  errorCode?: 'E_TTS_NO_KEY' | 'E_TTS_KEY_INVALID' | 'E_TTS_ENGINE_FAILED' | 'E_TTS_NO_CHINESE_VOICE';
}

export interface TtsOptions {
  engine: TtsEngine;
  voiceId: string;
  rate: number;
  pitch: number;
  volume: number;
  fallbackChain: TtsEngine[];
  maxQueueLength: number;
}

const MAX_UTTERANCE_MS = 45_000;

export class TtsService extends EventEmitter {
  private queue: Utterance[] = [];
  private recent = new Map<string, number>();
  private breakers: Record<TtsEngine, CircuitBreaker> = {
    edge: new CircuitBreaker('tts:edge', 3, 60_000),
    google: new CircuitBreaker('tts:google', 3, 120_000),
    azure: new CircuitBreaker('tts:azure', 3, 120_000),
    windows: new CircuitBreaker('tts:windows', 3, 60_000),
    webspeech: new CircuitBreaker('tts:webspeech', 5, 30_000)
  };
  private activeEngine: TtsEngine = 'webspeech';
  private nextSeq = 1;
  private dispatched = 0;
  private failed = 0;
  private fallbackCount = 0;
  private speaking = false;

  stats(): { queueLength: number; dispatched: number; failed: number; fallbackCount: number; activeEngine: TtsEngine; speaking: boolean } {
    return {
      queueLength: this.queue.length,
      dispatched: this.dispatched,
      failed: this.failed,
      fallbackCount: this.fallbackCount,
      activeEngine: this.activeEngine,
      speaking: this.speaking
    };
  }

  setSpeaking(value: boolean): void {
    if (this.speaking === value) return;
    this.speaking = value;
    this.emit('speaking', value);
  }

  /** 是否應該朗讀（去重、長度、敏感詞在呼叫端已處理） */
  enqueue(text: string, kind: UtteranceKind, options: TtsOptions, meta: { viewerUniqueId?: string; priority?: number } = {}): Utterance | null {
    const clean = sanitizeText(text, 300);
    if (!clean) return null;

    const dedupeKey = `${meta.viewerUniqueId ?? ''}|${clean}`;
    const now = Date.now();
    const last = this.recent.get(dedupeKey);
    if (last && now - last < 8000) return null;
    this.recent.set(dedupeKey, now);
    if (this.recent.size > 300) {
      for (const [k, ts] of this.recent) {
        if (now - ts > 60_000) this.recent.delete(k);
        if (this.recent.size < 200) break;
      }
    }

    if (this.queue.length >= options.maxQueueLength) {
      // 佇列過長時，系統訊息優先被丟棄，避免洗版讓語音落後
      const dropIndex = this.queue.findIndex((u) => u.kind === 'comment');
      if (dropIndex >= 0) this.queue.splice(dropIndex, 1);
      else return null;
    }

    const utterance: Utterance = {
      id: `u-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      seq: this.nextSeq++,
      text: clean,
      kind,
      priority: meta.priority ?? (kind === 'system' ? 90 : kind === 'test' ? 80 : 10),
      createdAt: now,
      viewerUniqueId: meta.viewerUniqueId,
      engine: options.engine
    };
    // 嚴格 FIFO：一律依照事件接收序號播放，禁止任何事件插隊
    this.queue.push(utterance);
    this.emit('queued', utterance);
    return utterance;
  }

  next(): Utterance | null {
    const now = Date.now();
    // 自動清理逾時語音（避免卡在佇列裡讓直播語音延遲累積）
    this.queue = this.queue.filter((u) => now - u.createdAt < MAX_UTTERANCE_MS);
    const next = this.queue.shift() ?? null;
    if (next) this.emit('dequeued', next);
    return next;
  }

  peekAll(): Utterance[] {
    return [...this.queue];
  }

  clearQueue(): void {
    this.queue = [];
    this.emit('cleared');
  }

  /** 產生語音（含備援鏈）。回傳實際使用的引擎。 */
  async synthesize(text: string, options: TtsOptions): Promise<SynthesisResult> {
    const chain: TtsEngine[] = [options.engine, ...options.fallbackChain.filter((e) => e !== options.engine)];
    let lastResult: SynthesisResult | null = null;

    for (const engine of chain) {
      const breaker = this.breakers[engine];
      if (breaker.isOpen) {
        logger.warn('tts', `${engine} 熔斷中，跳過（${Math.ceil(breaker.retryAfterMs / 1000)} 秒後恢復）`);
        continue;
      }
      try {
        const result = await this.synthesizeWith(engine, text, options);
        if (result.ok) {
          if (engine !== options.engine) {
            this.fallbackCount += 1;
            logger.info('tts', `主要語音服務不可用，已切換備援：${engine}`);
          }
          this.activeEngine = result.engine;
          breaker.success();
          this.dispatched += 1;
          return result;
        }
        lastResult = result;
        if (result.errorCode === 'E_TTS_NO_KEY' || result.errorCode === 'E_TTS_NO_CHINESE_VOICE') {
          // 沒有金鑰不是錯誤，直接換下一個
          continue;
        }
        breaker.failure();
      } catch (err) {
        breaker.failure();
        this.failed += 1;
        logger.warn('tts', `${engine} 合成失敗：${String((err as Error)?.message ?? err)}`);
      }
    }

    this.failed += 1;
    return (
      lastResult ?? { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'webspeech', errorCode: 'E_TTS_ENGINE_FAILED' }
    );
  }

  private async synthesizeWith(engine: TtsEngine, text: string, options: TtsOptions): Promise<SynthesisResult> {
    switch (engine) {
      case 'edge':
        return this.synthesizeEdgeService(text, options);
      case 'google':
        return this.synthesizeGoogle(text, options);
      case 'azure':
        return this.synthesizeAzure(text, options);
      case 'windows':
        return this.synthesizeWindows(text, options);
      case 'webspeech':
      default:
        // 交由音訊主機用瀏覽器內建語音朗讀，永遠可用
        return { ok: true, audioBase64: null, mime: 'text/plain', engine: 'webspeech' };
    }
  }

  /**
   * 免金鑰引擎：Microsoft Edge 朗讀服務（不是 Google 官方語音，介面如實標示）
   * 這是預設引擎，因此必須「真的合成出音訊」才算成功。
   */
  private async synthesizeEdgeService(text: string, options: TtsOptions): Promise<SynthesisResult> {
    const voice = /^zh-(TW|CN|HK)-/.test(options.voiceId) ? options.voiceId : 'zh-TW-HsiaoChenNeural';
    try {
      const buffer = await synthesizeEdge(text, {
        voice,
        rate: clamp(options.rate, 0.5, 2),
        pitch: clamp(options.pitch, -50, 50),
        volume: clamp(options.volume, 0, 100),
        timeoutMs: 12_000
      });
      return { ok: true, audioBase64: buffer.toString('base64'), mime: 'audio/mpeg', engine: 'edge' };
    } catch (err) {
      logger.warn('tts', `Edge 語音合成失敗：${String((err as Error)?.message ?? err)}`);
      return { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'edge', errorCode: 'E_TTS_ENGINE_FAILED' };
    }
  }

  private async synthesizeGoogle(text: string, options: TtsOptions): Promise<SynthesisResult> {
    const apiKey = vault.get('googleTtsApiKey');
    if (!apiKey) return { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'google', errorCode: 'E_TTS_NO_KEY' };

    const body = {
      input: { text },
      voice: { languageCode: options.voiceId.startsWith('cmn-TW') ? 'cmn-TW' : 'cmn-CN', name: options.voiceId },
      audioConfig: {
        audioEncoding: 'MP3',
        speakingRate: clamp(options.rate, 0.25, 4),
        pitch: clamp(options.pitch, -20, 20),
        volumeGainDb: volumeToDb(options.volume)
      }
    };
    const res = await postJson(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`,
      body,
      12_000
    );
    if (!res.ok) {
      const code = res.status === 400 || res.status === 403 ? 'E_TTS_KEY_INVALID' : 'E_TTS_ENGINE_FAILED';
      return { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'google', errorCode: code };
    }
    const audioContent = (res.data as { audioContent?: string }).audioContent;
    if (!audioContent) {
      return { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'google', errorCode: 'E_TTS_ENGINE_FAILED' };
    }
    return { ok: true, audioBase64: audioContent, mime: 'audio/mpeg', engine: 'google' };
  }

  private async synthesizeAzure(text: string, options: TtsOptions): Promise<SynthesisResult> {
    const key = vault.get('azureTtsKey');
    const region = vault.get('azureTtsRegion') || 'eastasia';
    if (!key) return { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'azure', errorCode: 'E_TTS_NO_KEY' };

    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-TW">
      <voice name="${options.voiceId}">
        <prosody rate="${rateToPercent(options.rate)}" pitch="${options.pitch >= 0 ? '+' : ''}${options.pitch}%" volume="${volumeToPercent(options.volume)}">${escaped}</prosody>
      </voice></speak>`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
          'User-Agent': 'TikTokLiveAssistant'
        },
        body: ssml
      });
      if (!res.ok) {
        const code = res.status === 401 || res.status === 403 ? 'E_TTS_KEY_INVALID' : 'E_TTS_ENGINE_FAILED';
        return { ok: false, audioBase64: null, mime: 'audio/mpeg', engine: 'azure', errorCode: code };
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      return { ok: true, audioBase64: buffer.toString('base64'), mime: 'audio/mpeg', engine: 'azure' };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Windows 本機語音：透過系統內建 SpeechSynthesizer 產生 WAV。
   * 使用者不需要開啟命令提示字元或輸入任何指令，一切由程式在背景完成。
   */
  private async synthesizeWindows(text: string, options: TtsOptions): Promise<SynthesisResult> {
    if (process.platform !== 'win32') {
      return { ok: false, audioBase64: null, mime: 'audio/wav', engine: 'windows', errorCode: 'E_TTS_NO_CHINESE_VOICE' };
    }
    const tmp = path.join(os.tmpdir(), `tla-tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`);
    const safeText = text.replace(/'/g, "''").replace(/[\r\n]/g, ' ');
    const ratePercent = Math.round((options.rate - 1) * 100);
    const psScript = [
      'Add-Type -AssemblyName System.Speech;',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
      "$voices = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' };",
      'if ($voices) { $s.SelectVoice($voices[0].VoiceInfo.Name) }',
      `$s.Rate = ${clamp(ratePercent, -10, 10)};`,
      `$s.Volume = ${clamp(Math.round(options.volume), 0, 100)};`,
      `$s.SetOutputToWaveFile('${tmp.replace(/\\/g, '\\\\')}');`,
      `$s.Speak('${safeText}');`,
      '$s.Dispose();'
    ].join(' ');

    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { timeout: 20_000, windowsHide: true }
      );
      const buffer = await fs.promises.readFile(tmp);
      await fs.promises.rm(tmp, { force: true });
      return { ok: true, audioBase64: buffer.toString('base64'), mime: 'audio/wav', engine: 'windows' };
    } catch (err) {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
      logger.warn('tts', `Windows 語音失敗：${String((err as Error)?.message ?? err)}`);
      return { ok: false, audioBase64: null, mime: 'audio/wav', engine: 'windows', errorCode: 'E_TTS_NO_CHINESE_VOICE' };
    }
  }

  /** 產生要朗讀的文字（帶敏感詞遮罩） */
  prepareText(template: string, values: Record<string, string>, profanityWords: string[]): string {
    let out = template;
    for (const [key, value] of Object.entries(values)) {
      out = out.split(`{${key}}`).join(value);
    }
    return maskSensitive(sanitizeText(out, 300), profanityWords);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function volumeToDb(volume: number): number {
  const v = clamp(volume, 0, 100) / 100;
  if (v <= 0.001) return -96;
  return Math.max(-20, 20 * Math.log10(v) * 0.5);
}

function volumeToPercent(volume: number): string {
  return `${clamp(Math.round(volume), 0, 100)}`;
}

function rateToPercent(rate: number): string {
  const pct = Math.round((clamp(rate, 0.5, 2) - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

async function postJson(
  url: string,
  body: unknown,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    let data: unknown = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export const tts = new TtsService();
