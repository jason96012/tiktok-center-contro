/**
 * 免金鑰的線上語音引擎（Microsoft Edge 朗讀服務）
 *
 * 為什麼要有這個引擎：
 *  - 「Google 小姐」風格的高品質語音需要 Google Cloud 金鑰（要信用卡開通），
 *    對一般主播門檻太高；沒有金鑰時若只退回系統內建語音，聲音會很機械。
 *  - Microsoft Edge 的朗讀服務提供同樣等級的神經網路語音（含台灣中文女聲
 *    曉臻／曉羽），不需要申請金鑰、不需要付費，因此在這裡作為預設引擎。
 *
 * 誠實標示（不得混淆）：
 *  - 這是【Microsoft 語音】，不是 Google 官方語音，介面上會明確標示來源。
 *  - 這是社群普遍使用的朗讀介面，屬於微軟服務的非官方串接方式，
 *    可能隨時被關閉；因此保留 Windows 內建語音與瀏覽器語音兩層離線備援。
 */
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export interface EdgeSynthOptions {
  voice: string;
  /** 1 = 正常速度 */
  rate: number;
  /** 相對音高百分比，例如 0 = 不變、+10 = 高一點 */
  pitch: number;
  /** 0-100 */
  volume: number;
  timeoutMs?: number;
}

let instance: MsEdgeTTS | null = null;
let instanceVoice = '';

function resetInstance(): void {
  try {
    instance?.close();
  } catch {
    /* 關閉失敗不影響流程 */
  }
  instance = null;
  instanceVoice = '';
}

/** 取得可重複使用的連線（同一語音時沿用，避免每次朗讀都重新握手） */
async function getInstance(voice: string): Promise<MsEdgeTTS> {
  if (instance && instanceVoice === voice) return instance;
  resetInstance();
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 8000, synthesisTimeoutMs: 12000 });
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  instance = tts;
  instanceVoice = voice;
  return tts;
}

/**
 * 合成語音，回傳 MP3 位元組。
 * 失敗時丟出錯誤，由上層的備援鏈接手（不會讓直播中斷）。
 */
export async function synthesizeEdge(text: string, options: EdgeSynthOptions): Promise<Buffer> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const tts = await getInstance(options.voice);
  const { audioStream } = tts.toStream(text, {
    rate: `${Math.round((Number.isFinite(options.rate) ? options.rate : 1) - 1) * 100}%`,
    pitch: `${Math.round(options.pitch)}%`,
    volume: Math.max(0, Math.min(100, Math.round(options.volume)))
  });

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        // 逾時或錯誤後連線狀態不可信，直接丟棄實例，下次重新握手
        resetInstance();
        reject(err);
        return;
      }
      const buffer = Buffer.concat(chunks);
      if (buffer.length < 512) {
        resetInstance();
        reject(new Error(`語音資料為空（${buffer.length} bytes）`));
        return;
      }
      resolve(buffer);
    };
    const timer = setTimeout(() => finish(new Error(`語音合成逾時（${timeoutMs} ms）`)), timeoutMs);
    audioStream.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    audioStream.on('end', () => finish());
    audioStream.on('error', (err: Error) => finish(err));
  });
}

/** 供診斷使用：確認服務是否可用（合成一小段並檢查長度） */
export async function probeEdge(voice = 'zh-TW-HsiaoChenNeural'): Promise<{ ok: boolean; bytes: number; ms: number; error?: string }> {
  const started = Date.now();
  try {
    const buffer = await synthesizeEdge('語音測試', { voice, rate: 1, pitch: 0, volume: 100, timeoutMs: 10_000 });
    return { ok: true, bytes: buffer.length, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, bytes: 0, ms: Date.now() - started, error: String((err as Error)?.message ?? err) };
  }
}

export function disposeEdge(): void {
  resetInstance();
}
