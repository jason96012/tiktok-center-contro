/**
 * 音訊主機（可見的音樂播放器視窗）
 *
 * 合規說明（2026-12 修正）：
 *  - 舊版把 YouTube 播放器縮成 1×1 並把視窗隱藏，只為取得背景音訊，這違反 YouTube 官方規範。
 *  - 現在播放器是可見的 16:9 區域（最小 320×180、不透明、不遮蓋），保留官方控制列，
 *    視窗本身也是可見的（可縮小但不可隱藏成純音訊）。
 *  - 沒有規避任何廣告、DRM 或播放限制；無法播放時如實回報原因。
 *  - 需要「純背景音樂」的使用者，請改用合規的本機／授權音樂來源（本機音樂功能），
 *    本機音樂不經過 YouTube，也沒有播放器規範問題。
 *
 * 為什麼需要它：Electron 主程序不能直接播放聲音，而直播需要「統一」的音訊控制。
 * 這裡用 Web Audio 建立單一混音鏈：
 *   語音 / 特效 → 各自 GainNode → 壓縮器（防爆音）→ 主音量 → 喇叭
 *   YouTube 音樂 → 官方 IFrame Player（無法繞過也刻意不繞過）→ 音量以程式平滑調整
 *
 * 閃避（ducking）由這裡回報「開始說話／結束說話」，主程序再決定音樂音量，
 * 確保不會出現「音樂一直很小聲」的卡住狀況。
 */

import { websocketUrl, tokenFromUrl } from './lib/api.js';

/** 音訊主機自己的權杖（用於抓取 /media 素材，權限與控制台不同） */
const TOKEN = tokenFromUrl();

type Mix = {
  master: number;
  music: number;
  voice: number;
  effect: number;
  system: number;
  ducking: boolean;
  fadeMs: number;
  limiter: boolean;
};

const logEl = document.getElementById('log');

function log(message: string): void {
  if (logEl) {
    const line = document.createElement('div');
    line.textContent = `[${new Date().toLocaleTimeString('zh-TW', { hour12: false })}] ${message}`;
    logEl.appendChild(line);
    while (logEl.childElementCount > 20) logEl.firstElementChild?.remove();
  }
}

/* ------------------------------ 音訊鏈 ------------------------------ */

let context: AudioContext | null = null;
let masterGain: GainNode | null = null;
let voiceGain: GainNode | null = null;
let effectGain: GainNode | null = null;
let limiter: DynamicsCompressorNode | null = null;
let analyser: AnalyserNode | null = null;

let mix: Mix = { master: 100, music: 70, voice: 90, effect: 80, system: 60, ducking: false, fadeMs: 450, limiter: true };

let outputDeviceId = '';
async function applyOutput(target: AudioContext | HTMLMediaElement, deviceId: string): Promise<void> {
  const device = target as typeof target & { setSinkId?: (id: string) => Promise<void> };
  if (!device.setSinkId || !deviceId && outputDeviceId === '') return;
  try {
    await device.setSinkId(deviceId);
  } catch {
    await device.setSinkId('').catch(() => undefined);
    send('audio.output.error', { message: '無法使用指定裝置，已改用預設輸出' });
  }
}

function ensureContext(): AudioContext {
  if (context) return context;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  context = new Ctor();
  if (outputDeviceId) void applyOutput(context, outputDeviceId);
  masterGain = context.createGain();
  voiceGain = context.createGain();
  effectGain = context.createGain();
  limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 12;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;

  voiceGain.connect(masterGain);
  effectGain.connect(masterGain);
  // 量測點：實際送到喇叭前的訊號（供「是否真的有聲音」的客觀驗證）
  analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  if (mix.limiter) masterGain.connect(limiter);
  (mix.limiter ? limiter : masterGain).connect(analyser);
  analyser.connect(context.destination);
  applyMix();
  return context;
}

function applyMix(): void {
  if (!context || !masterGain || !voiceGain || !effectGain) return;
  const now = context.currentTime;
  masterGain.gain.cancelScheduledValues(now);
  masterGain.gain.linearRampToValueAtTime(mix.master / 100, now + 0.15);
  voiceGain.gain.linearRampToValueAtTime(mix.voice * voicePlaybackVolume / 10_000, now + 0.15);
  effectGain.gain.linearRampToValueAtTime(mix.effect / 100, now + 0.15);
  applyMusicVolume();
}

/**
 * 診斷用的唯讀狀態（不影響播放行為）
 *
 * 為什麼需要：只有「真的量到聲音訊號」才能說語音／音樂有輸出，
 * 因此提供 RMS 量測給自動測試與「測試中心」使用，而不是只憑程式碼猜測。
 */
interface AudioDebugState {
  contextState: string;
  sampleRate: number;
  mix: Mix;
  voicePlaying: boolean;
  lastVoiceEngine: string | null;
  lastVoiceBytes: number;
  effectCount: number;
  musicReady: boolean;
  musicState: number;
  musicTime: number;
  /** YouTube 播放器目前的實際音量（用來證明「朗讀時音樂真的變小聲」） */
  musicVolume: number;
}

let lastVoiceEngine: string | null = null;
let lastVoiceBytes = 0;
let effectPlayCount = 0;

function safeCall<T>(fn: (() => T) | undefined, fallback: T): T {
  try {
    return typeof fn === 'function' ? fn() : fallback;
  } catch {
    return fallback;
  }
}

function debugState(): AudioDebugState {
  return {
    contextState: context?.state ?? 'none',
    sampleRate: context?.sampleRate ?? 0,
    mix: { ...mix },
    voicePlaying: Boolean(currentVoiceSource),
    lastVoiceEngine,
    lastVoiceBytes,
    effectCount: effectPlayCount,
    musicReady: playerReady,
    // 播放器在初始化過程中可能還沒有完整方法，這裡一律做防護
    musicState: localAudio ? (localAudio.paused ? 2 : 1) : player && playerReady ? Number(safeCall(() => player?.getPlayerState(), -1) ?? -1) : -1,
    musicTime: localAudio ? localAudio.currentTime : player && playerReady ? Number(safeCall(() => player?.getCurrentTime(), 0) ?? 0) : 0,
    musicVolume: localAudio ? localAudio.volume * 100 : player && playerReady ? Number(safeCall(() => player?.getVolume(), -1) ?? -1) : -1
  };
}

/** 量測 300 ms 內的平均 RMS（0 = 完全無聲） */
async function measureRms(ms = 300): Promise<number> {
  const node = analyser;
  if (!node) return 0;
  const buffer = new Float32Array(node.fftSize);
  const deadline = performance.now() + ms;
  let peak = 0;
  let samples = 0;
  while (performance.now() < deadline) {
    node.getFloatTimeDomainData(buffer);
    let sum = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const value = buffer[i] ?? 0;
      sum += value * value;
    }
    peak = Math.max(peak, Math.sqrt(sum / buffer.length));
    samples += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return samples ? Number(peak.toFixed(5)) : 0;
}

declare global {
  interface Window {
    __TLA_AUDIO__?: {
      state: () => AudioDebugState;
      rms: (ms?: number) => Promise<number>;
    };
  }
}

window.__TLA_AUDIO__ = { state: debugState, rms: measureRms };

/* ------------------------------ 音樂（YouTube IFrame） ------------------------------ */

interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  loadVideoById(options: { videoId: string; startSeconds?: number }): void;
  setVolume(volume: number): void;
  getVolume(): number;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoUrl(): string;
  destroy(): void;
}

let player: YTPlayer | null = null;
let playerReady = false;
type MusicRequest = { videoId: string; startSec?: number; volume: number; requestId?: string };
let pendingVideo: MusicRequest | null = null;
let playerInit: Promise<void> | null = null;
let apiLoad: Promise<void> | null = null;
let playbackTimer: ReturnType<typeof setTimeout> | undefined;
let currentMusic: { requestId?: string; videoId?: string; assetId?: string } | null = null;
let progressTimer: ReturnType<typeof setInterval> | null = null;
let baseMusicVolume = 70;
let musicFade: ReturnType<typeof setInterval> | undefined;

declare global {
  interface Window {
    YT?: {
      Player: new (element: HTMLElement | string, options: Record<string, unknown>) => YTPlayer;
      PlayerState: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number; CUED: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  apiLoad ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      delete window.onYouTubeIframeAPIReady;
      reject(new Error('YouTube IFrame API 無法載入，請檢查網路連線'));
    };
    const timeout = setTimeout(fail, 10000);
    script.onerror = fail;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      delete window.onYouTubeIframeAPIReady;
      resolve();
    };
    document.head.appendChild(script);
  }).catch((error) => {
    apiLoad = null;
    throw error;
  });
  return apiLoad;
}

function ensurePlayer(): Promise<void> {
  if (player && playerReady) return Promise.resolve();
  playerInit ??= createPlayer().finally(() => { playerInit = null; });
  return playerInit;
}

async function createPlayer(): Promise<void> {
  await loadYouTubeApi();
  const YT = window.YT;
  if (!YT) throw new Error('YouTube IFrame API 未就緒');
  const holder = document.getElementById('player');
  if (!holder) throw new Error('找不到可見的 YouTube 播放器');
  const frame = document.getElementById('playerFrame');
  const width = Math.max(320, Math.round(frame?.clientWidth ?? 480));
  const height = Math.max(200, Math.round(frame?.clientHeight ?? Math.round((width * 9) / 16)));
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      player?.destroy();
      player = null;
      playerReady = false;
      const replacement = document.createElement('div');
      replacement.id = 'player';
      frame?.appendChild(replacement);
      reject(new Error('YouTube 播放器初始化逾時'));
    }, 10000);
    player = new YT.Player(holder, {
    width,
    height,
    // 官方規範：播放器必須可見且不可被縮到看不見；控制列保留給使用者（也讓廣告可正常顯示）
    playerVars: {
      autoplay: 0,
      controls: 1,
      disablekb: 0,
      modestbranding: 1,
      rel: 0,
      playsinline: 1,
      origin: window.location.origin
    },
    events: {
      onReady: () => {
        playerReady = true;
        log('YouTube 播放器就緒');
        clearTimeout(timeout);
        resolve();
      },
      onStateChange: (event: { data: number }) => {
        const state = window.YT?.PlayerState;
        if (!state || !currentMusic?.videoId) return;
        if (event.data === state.PLAYING || event.data === state.ENDED) {
          const url = player?.getVideoUrl?.();
          if (url && new URL(url).searchParams.get('v') !== currentMusic.videoId) return;
          clearTimeout(playbackTimer);
        }
        if (event.data === state.ENDED) {
          log('音樂播放結束');
          sendMusic('music.ended', { source: 'youtube' });
          stopProgress();
        } else if (event.data === state.PLAYING) {
          setMode('播放中');
          sendMusic('music.started', { source: 'youtube' });
          startProgress();
        } else if (event.data === state.PAUSED) {
          setMode('已暫停');
          stopProgress();
          sendMusic('music.paused', {});
        } else if (event.data === state.BUFFERING) {
          setMode('載入中');
        }
      },
      onAutoplayBlocked: () => {
        if (!currentMusic?.videoId) return;
        clearTimeout(playbackTimer);
        showHint();
        setMode('等待手動播放');
        sendMusic('music.waiting', { code: 'E_AUTOPLAY_BLOCKED', message: '請在音訊視窗的 YouTube 播放器按下播放' });
      },
      onError: (event: { data: number }) => {
        if (!currentMusic?.videoId) return;
        clearTimeout(playbackTimer);
        const reason = errorReason(event.data);
        log(`播放失敗（${event.data}）：${reason}`);
        sendMusic('music.error', { code: event.data, message: reason });
        stopProgress();
      }
    }
    });
  });
}

function sendMusic(type: string, detail: Record<string, unknown>): void {
  if (currentMusic) send(type, { ...currentMusic, ...detail });
}

function errorReason(code: number): string {
  switch (code) {
    case 2:
      return '影片網址無效';
    case 5:
      return '瀏覽器不支援這個影片格式';
    case 100:
      return '影片已被刪除或設為私人';
    case 101:
    case 150:
      return '影片不允許嵌入播放';
    case 153:
      return 'YouTube 無法辨識嵌入來源（153）';
    default:
      return `YouTube 播放失敗（${code}）`;
  }
}

async function playMusic(payload: MusicRequest): Promise<void> {
  clearTimeout(playbackTimer);
  currentMusic = null;
  stopLocal();
  stopProgress();
  pendingVideo = payload;
  document.getElementById('hint')?.classList.remove('show');
  setMode('載入中');
  try {
    await ensurePlayer();
    if (pendingVideo !== payload || !player) return;
    currentMusic = { requestId: payload.requestId, videoId: payload.videoId };
    baseMusicVolume = payload.volume;

    player.loadVideoById({ videoId: payload.videoId, startSeconds: payload.startSec ?? 0 });
    player.setVolume(Math.round(effectiveMusicVolume()));
    playbackTimer = setTimeout(() => {
      if (pendingVideo !== payload || player?.getPlayerState() === 1) return;
      sendMusic('music.error', { code: 'E_PLAYER_TIMEOUT', message: '播放器在 30 秒內未開始播放' });
    }, 30000);
  } catch (error) {
    if (pendingVideo !== payload) return;
    currentMusic = { requestId: payload.requestId, videoId: payload.videoId };
    sendMusic('music.error', { code: 'E_PLAYER_INIT', message: String(error) });
  }
}

/* ------------------------------ 本機音樂（合規的背景音樂） ------------------------------ */

let localAudio: HTMLAudioElement | null = null;

function setMode(text: string): void {
  const el = document.getElementById('mode');
  if (el) el.textContent = text;
}

function showHint(): void {
  document.getElementById('hint')?.classList.add('show');
}

/** 播放使用者自己的音樂檔（已上傳到素材庫）：不經 YouTube，無播放器規範問題 */
async function playLocal(payload: { assetId?: string; url?: string; title?: string; volume: number; requestId?: string }): Promise<void> {
  const localEl = document.getElementById('localPlayer') as HTMLAudioElement | null;
  if (!localEl) return;
  pendingVideo = null;
  clearTimeout(playbackTimer);
  currentMusic = { requestId: payload.requestId, assetId: payload.assetId };
  player?.stopVideo();
  stopProgress();
  baseMusicVolume = payload.volume;

  localAudio = localEl;
  localEl.src = payload.url ? `${payload.url}${payload.url.includes('?') ? '&' : '?'}t=${encodeURIComponent(TOKEN)}` : '';
  localEl.volume = Math.max(0, Math.min(1, effectiveMusicVolume() / 100));
  try {
    if (outputDeviceId) await applyOutput(localEl, outputDeviceId);
    await localEl.play();
    setMode('播放本機音樂');
    sendMusic('music.started', { source: 'local', assetId: payload.assetId ?? '', title: payload.title ?? '' });
    startLocalProgress();
    log(`播放本機音樂：${payload.title ?? payload.assetId ?? ''}`);
  } catch (err) {
    sendMusic('music.error', { code: 'E_LOCAL_AUTOPLAY_BLOCKED', message: String(err) });
    showHint();
  }
}

function stopLocal(): void {
  if (!localAudio) return;
  try {
    localAudio.pause();
    localAudio.currentTime = 0;
  } catch {
    /* noop */
  }
}

function startLocalProgress(): void {
  stopProgress();
  progressTimer = setInterval(() => {
    if (!localAudio) return;
    sendMusic('music.progress', {
      positionSec: Math.max(0, Math.round(localAudio.currentTime)),
      durationSec: Math.max(0, Math.round(localAudio.duration || 0)),
      source: 'local'
    });
  }, 1000);
}

function effectiveMusicVolume(): number {
  return mix.music * mix.master * baseMusicVolume / 10_000;
}

function applyMusicVolume(): void {
  if (localAudio && currentMusic?.assetId) localAudio.volume = Math.max(0, Math.min(1, effectiveMusicVolume() / 100));
  if (!player || !playerReady) return;
  // 音樂音量 = 使用者設定 × 閃避比例；以 250ms 分 10 段平滑過渡，避免「啪」的爆音
  // mix.music 由主程序算出（含閃避），是唯一音量來源，避免兩邊各算一次
  const target = Math.max(0, Math.min(100, Math.round(effectiveMusicVolume())));
  const current = player.getVolume();
  smoothVolume(current, target, mix.fadeMs);
}

function smoothVolume(from: number, to: number, durationMs: number): void {
  if (!player) return;
  const steps = 10;
  const stepMs = Math.max(20, Math.round(durationMs / steps));
  let index = 0;
  clearInterval(musicFade);
  musicFade = setInterval(() => {
    index += 1;
    const value = from + ((to - from) * index) / steps;
    player?.setVolume(Math.max(0, Math.min(100, Math.round(value))));
    if (index >= steps) clearInterval(musicFade);
  }, stepMs);
}

function startProgress(): void {
  stopProgress();
  progressTimer = setInterval(() => {
    if (!player || !playerReady) return;
    sendMusic('music.progress', {
      positionSec: Math.max(0, Math.round(player.getCurrentTime())),
      durationSec: Math.max(0, Math.round(player.getDuration()))
    });
  }, 1000);
}

function stopProgress(): void {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
}

/* ------------------------------ 語音 ------------------------------ */

interface VoicePayload {
  id: string;
  text: string;
  audioBase64: string | null;
  mime: string;
  engine: string;
  rate: number;
  pitch: number;
  volume: number;
}

let voiceGeneration = 0;
let voicePlaybackVolume = 100;
let currentVoiceSource: AudioBufferSourceNode | null = null;

async function playVoice(payload: VoicePayload): Promise<void> {
  ensureContext();
  try {
    if (payload.audioBase64) {
      await playVoiceBuffer(payload);
    } else {
      speakWithBrowser(payload);
    }
  } catch (err) {
    log(`語音播放失敗：${String(err)}`);
    send('voice.error', { id: payload.id });
  }
}

async function playVoiceBuffer(payload: VoicePayload): Promise<void> {
  if (!context || !voiceGain) return;
  stopVoice();
  const generation = voiceGeneration;
  const binary = atob(payload.audioBase64 ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const buffer = await context.decodeAudioData(bytes.buffer.slice(0));
  if (generation !== voiceGeneration) return;
  lastVoiceEngine = payload.engine;
  lastVoiceBytes = bytes.length;
  const source = context.createBufferSource();
  source.buffer = buffer;
  voicePlaybackVolume = payload.volume;
  voiceGain.gain.setValueAtTime(mix.voice * voicePlaybackVolume / 10_000, context.currentTime);
  source.connect(voiceGain);
  source.onended = () => {
    if (currentVoiceSource === source) currentVoiceSource = null;
    send('voice.ended', { id: payload.id });
  };
  currentVoiceSource = source;
  send('voice.started', { id: payload.id, engine: payload.engine });
  source.start();
  log(`播放語音（${payload.engine}）：${payload.text.slice(0, 24)}`);
}

function speakWithBrowser(payload: VoicePayload): void {
  if (!('speechSynthesis' in window)) {
    send('voice.error', { id: payload.id });
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(payload.text);
  utterance.lang = 'zh-TW';
  utterance.rate = Math.max(0.5, Math.min(2, payload.rate));
  utterance.pitch = Math.max(0.5, Math.min(2, 1 + payload.pitch / 40));
  utterance.volume = Math.max(0, Math.min(1, (payload.volume / 100) * (mix.voice / 100)));
  const voices = window.speechSynthesis.getVoices();
  const chinese =
    voices.find((v) => v.lang === 'zh-TW' && v.name.includes('Female')) ??
    voices.find((v) => v.lang === 'zh-TW') ??
    voices.find((v) => v.lang.startsWith('zh'));
  if (chinese) utterance.voice = chinese;
  if (voices.length === 0) {
    // 這台電腦沒有安裝系統語音（例如非 Windows 或未安裝語音套件）：明確回報，不要假裝播放成功
    send('voice.error', { id: payload.id, code: 'no-voices' });
    log('系統語音：本機沒有可用的語音，已回報錯誤');
    return;
  }

  utterance.onstart = () => send('voice.started', { id: payload.id, engine: 'webspeech' });
  utterance.onend = () => send('voice.ended', { id: payload.id });
  utterance.onerror = () => send('voice.error', { id: payload.id });
  window.speechSynthesis.speak(utterance);
  log(`瀏覽器語音：${payload.text.slice(0, 24)}`);
}

function stopVoice(): void {
  voiceGeneration += 1;
  if (currentVoiceSource) {
    try {
      currentVoiceSource.stop();
    } catch {
      /* noop */
    }
    currentVoiceSource = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

/* ------------------------------ 音效 ------------------------------ */

interface EffectPlayback {
  id: string;
  group: string;
  test?: boolean;
  url: string;
  volume: number;
  maxSeconds?: number;
}

const activeEffects = new Map<string, { playback: EffectPlayback; stop: () => void }>();

async function playEffect(payload: EffectPlayback): Promise<void> {
  ensureContext();
  if (!context || !effectGain || !payload.id || activeEffects.has(payload.id)) return;
  // 每個事件類別一次只播放一個聲音，避免密集進場互相疊加。
  for (const entry of activeEffects.values()) {
    if (entry.playback.group === payload.group && entry.playback.test === payload.test) entry.stop();
  }
  const audioContext = context;
  const output = effectGain;
  const controller = new AbortController();
  let source: AudioBufferSourceNode | undefined;
  let gain: GainNode | undefined;
  let started = false;
  const stop = () => {
    if (activeEffects.get(payload.id)?.stop !== stop) return;
    activeEffects.delete(payload.id);
    clearTimeout(timeout);
    controller.abort();
    if (source) {
      source.onended = null;
      if (started) source.stop();
      source.disconnect();
    }
    gain?.disconnect();
    if (started) send('effect.ended', { id: payload.id });
  };
  const timeout = setTimeout(stop, 8000);
  activeEffects.set(payload.id, { playback: payload, stop });
  try {
    const res = await fetch(payload.url, { credentials: 'same-origin', headers: { 'x-tla-token': TOKEN }, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await audioContext.decodeAudioData(await res.arrayBuffer());
    if (controller.signal.aborted) return;
    clearTimeout(timeout);
    source = audioContext.createBufferSource();
    source.buffer = buffer;
    gain = audioContext.createGain();
    gain.gain.value = Math.max(0, Math.min(1, payload.volume / 100));
    source.connect(gain).connect(output);
    source.onended = stop;
    source.start(0, 0, Math.min(buffer.duration, payload.maxSeconds ?? 5));
    started = true;
    effectPlayCount += 1;
    send('effect.started', { id: payload.id });
  } catch (err) {
    if (!controller.signal.aborted) log(`音效播放失敗：${String(err)}`);
    stop();
  }
}

/** 測試音：用於「我聽得到、觀眾聽不到」的檢查（帶 id 以便客觀比對） */
function playTestTone(id = 'test-tone'): void {
  ensureContext();
  if (!context || !masterGain) return;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = 660;
  gain.gain.value = 0.18;
  oscillator.connect(gain);
  gain.connect(masterGain);
  oscillator.start();
  // 回報給主程序，讓「音訊檢查」能證明真的有播放
  send('effect.started', { kind: 'test-tone', id });
  oscillator.onended = () => send('effect.ended', { kind: 'test-tone', id });
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 1.2);
  oscillator.stop(context.currentTime + 1.25);
}

/* ------------------------------ WebSocket ------------------------------ */

let socket: WebSocket | null = null;
let retry = 1000;

// 本機音樂播放結束 → 回報主程序切下一首
document.addEventListener('DOMContentLoaded', () => {
  const localEl = document.getElementById('localPlayer') as HTMLAudioElement | null;
  localEl?.addEventListener('ended', () => {
    setMode('待命');
    stopProgress();
    sendMusic('music.ended', { source: 'local' });
  });
  localEl?.addEventListener('error', () => {
    if (!currentMusic?.assetId) return;
    sendMusic('music.error', { code: 'E_LOCAL_DECODE', message: '本機音樂檔無法播放' });
  });
});

function send(type: string, data: unknown): void {
  if (socket?.readyState === 1) socket.send(JSON.stringify({ type, data }));
}

function connect(): void {
  try {
    socket = new WebSocket(websocketUrl('audio'));
  } catch {
    return;
  }
  socket.onopen = () => {
    retry = 1000;
    log('已連線控制台');
  };
  socket.onmessage = (event) => {
    let message: { type?: string; data?: unknown };
    try {
      message = JSON.parse(String(event.data)) as { type?: string; data?: unknown };
    } catch {
      return;
    }
    switch (message.type) {
      case 'voice.play':
        void playVoice(message.data as VoicePayload);
        break;
      case 'voice.stop':
        stopVoice();
        break;
      case 'music.play': {
        const payload = message.data as {
          videoId?: string;
          requestId?: string;
          assetId?: string;
          url?: string;
          title?: string;
          startSec?: number;
          volume: number;
        };
        if (payload.assetId || payload.url) void playLocal({ ...payload, volume: payload.volume });
        else if (payload.videoId) void playMusic({ videoId: payload.videoId, startSec: payload.startSec, volume: payload.volume, requestId: payload.requestId });
        break;
      }
      case 'music.pause':
        if (currentMusic?.assetId) localAudio?.pause(); else player?.pauseVideo();
        break;
      case 'music.resume':
        if (currentMusic?.assetId && localAudio) {
          void localAudio.play().then(() => sendMusic('music.started', { source: 'local' })).catch((error) => {
            sendMusic('music.waiting', { message: String(error) });
          });
        } else player?.playVideo();
        break;
      case 'music.stop':
        pendingVideo = null;
        currentMusic = null;
        clearTimeout(playbackTimer);
        player?.stopVideo();
        stopLocal();
        setMode('待命');
        stopProgress();
        break;
      case 'music.volume': {
        const volume = (message.data as { volume: number }).volume;
        baseMusicVolume = volume;

        applyMusicVolume();
        break;
      }
      case 'effect.play':
        void playEffect(message.data as EffectPlayback);
        break;
      case 'effect.stop': {
        const filter = message.data as { all?: boolean; testOnly?: boolean; groups?: string[] };
        for (const entry of activeEffects.values()) {
          if (filter.all || (filter.testOnly && entry.playback.test) || filter.groups?.includes(entry.playback.group)) entry.stop();
        }
        break;
      }
      case 'test.tone':
        playTestTone((message.data as { id?: string } | undefined)?.id ?? `tone-${Date.now()}`);
        break;
      case 'audio.output': {
        const next = typeof message.data === 'string' ? message.data : '';
        if (next !== outputDeviceId) {
          if (context) void applyOutput(context, next);
          if (localAudio) void applyOutput(localAudio, next);
          outputDeviceId = next;
        }
        break;
      }
      case 'settings': {
        const settings = message.data as { audio?: Mix; youtube?: { musicVolume: number } };
        if (settings.audio) {
          mix = { ...mix, ...settings.audio };
          baseMusicVolume = settings.youtube?.musicVolume ?? baseMusicVolume;
          applyMix();
        }
        break;
      }
      case 'mix':
        mix = { ...mix, ...(message.data as Mix) };
        applyMix();
        applyMusicVolume();
        break;
      default:
        break;
    }
  };
  socket.onclose = () => {
    stopVoice();
    for (const entry of activeEffects.values()) entry.stop();
    setTimeout(connect, Math.min(10_000, retry));
    retry = Math.min(10_000, retry * 1.8);
  };
}

/* ------------------------------ 啟動 ------------------------------ */

connect();
log('音訊主機啟動');

// 瀏覽器語音清單是非同步載入的，先觸發一次
if ('speechSynthesis' in window) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

// 讓主程序知道音訊主機活著（並且在需要時可以喚醒 AudioContext）
document.addEventListener('click', () => {
  void context?.resume();
});
setInterval(() => send('heartbeat', { at: Date.now() }), 30_000);
