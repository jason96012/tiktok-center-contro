import type { AppSettings, OverlayKind, OverlaySettings, TtsEngine } from './types.js';

export const SETTINGS_SCHEMA_VERSION = 2;
export const DEFAULT_PORT = 17777;

export const APP_NAME = 'TikTok LIVE 智慧直播助手';
export const APP_VERSION = '1.0.6';

const overlay = (partial: Partial<OverlaySettings> = {}): OverlaySettings => ({
  enabled: true,
  x: 0,
  y: 0,
  w: 1080,
  h: 1920,
  fontScale: 100,
  theme: 'dark',
  showAvatar: true,
  ...partial
});

export function createDefaultSettings(): AppSettings {
  return {
    version: SETTINGS_SCHEMA_VERSION,
    theme: 'dark',
    simpleMode: true,
    reduceMotion: false,
    autoLaunch: false,
    autoUpdate: true,
    aspect: 'portrait',
    tiktok: {
      eventDiagnostics: false,
      username: '',
      enabled: true,
      adapter: 'connector',
      autoConnect: true,
      autoStartOnLive: true,
      storeSession: true
    },
    youtube: {
      enabled: true,
      regionCode: 'TW',
      autoApprove: true,
      vipPriority: true,
      maxPerUser: 3,
      maxDurationSec: 600,
      duplicateFilter: true,
      cooldownSec: 30,
      blacklistKeywords: [],
      defaultPlaylistUrl: '',
      musicVolume: 70,
      searchCacheTtlHours: 12,
      searchSource: 'auto'
    },
    tts: {
      enabled: true,
      engine: 'edge',
      voiceId: 'zh-TW-HsiaoChenNeural',
      rate: 1,
      pitch: 0,
      volume: 85,
      readComments: true,
      readViewerNames: true,
      welcomeEnabled: true,
      followThanksEnabled: true,
      giftThanksEnabled: true,
      minGiftDiamonds: 1,
      welcomeTemplate: '歡迎 {nickname} 來到直播間',
      giftTemplate: '謝謝 {nickname} 送出 {gift}',
      followTemplate: '謝謝 {nickname} 的追蹤',
      maxCommentLength: 80,
      dedupeWindowSec: 20,
      filterProfanity: true,
      skipCommands: true,
      fallbackChain: ['windows', 'webspeech']
    },
    audio: {
      masterVolume: 100,
      musicVolume: 70,
      voiceVolume: 90,
      effectVolume: 80,
      duckEnabled: false,
      duckPercent: 30,
      fadeMs: 450,
      limiterEnabled: true
    },
    obs: {
      enabled: false,
      host: '127.0.0.1',
      port: 4455,
      autoSetup: false,
      sceneName: '直播主畫面'
    },
    overlays: {
      entry: overlay({ x: 40, y: 120, w: 520, h: 320 }),
      gift: overlay({ x: 300, y: 700, w: 480, h: 480 }),
      nowplaying: overlay({ x: 60, y: 1640, w: 960, h: 180 }),
      queue: overlay({ x: 700, y: 120, w: 340, h: 520, fontScale: 90 }),
      comments: overlay({ x: 40, y: 480, w: 480, h: 900, fontScale: 95 }),
      notifications: overlay({ x: 40, y: 1560, w: 600, h: 240 })
    } as Record<OverlayKind, OverlaySettings>,
    effects: {
      member: { animation: true, sound: true, voice: true, soundAsset: 'builtin', volume: 60, maxSeconds: 5 },
      vip_member: { animation: true, sound: true, voice: true, soundAsset: 'builtin', volume: 70, maxSeconds: 5 },
      gift: { animation: true, sound: true, voice: true, soundAsset: 'builtin', volume: 80, maxSeconds: 5 }
    },
    animations: [],
    vipViewers: [],
    adminViewers: [],
    blacklistViewers: [],
    profanityWords: [
      '幹你', '靠北', '白痴', '智障', '低能', '賤人', 'fuck', 'shit', 'bitch', '智障兒'
    ],
    wizardCompleted: false
  };
}

/** 語音引擎目錄 —— 名稱一律如實標示來源，不冒充官方聲音 */
export interface VoiceOption {
  id: string;
  engine: TtsEngine;
  label: string;
  language: string;
  gender: '女聲' | '男聲';
  needsKey: boolean;
  note: string;
}

export const VOICE_CATALOG: VoiceOption[] = [
  {
    id: 'zh-TW-HsiaoChenNeural',
    engine: 'edge',
    label: '曉臻（台灣中文女聲・免金鑰）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: false,
    note: 'Microsoft 神經網路語音，自然度接近雲端付費語音，不需金鑰、不需信用卡，直播最推薦'
  },
  {
    id: 'zh-TW-HsiaoYuNeural',
    engine: 'edge',
    label: '曉羽（台灣中文女聲・免金鑰）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: false,
    note: 'Microsoft 神經網路語音，聲音較柔和'
  },
  {
    id: 'zh-TW-YunJheNeural',
    engine: 'edge',
    label: '雲哲（台灣中文男聲・免金鑰）',
    language: 'zh-TW',
    gender: '男聲',
    needsKey: false,
    note: 'Microsoft 神經網路語音，男聲'
  },
  {
    id: 'cmn-TW-Wavenet-A',
    engine: 'google',
    label: 'Google 雲端女聲（台灣中文・WaveNet A）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: true,
    note: '需 Google Cloud Text-to-Speech API Key，最接近「Google 小姐」的台灣中文女聲'
  },
  {
    id: 'cmn-TW-Standard-A',
    engine: 'google',
    label: 'Google 雲端女聲（台灣中文・標準 A）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: true,
    note: '免費額度較高的標準音質版本'
  },
  {
    id: 'cmn-CN-Wavenet-A',
    engine: 'google',
    label: 'Google 雲端女聲（中國中文・WaveNet A）',
    language: 'zh-CN',
    gender: '女聲',
    needsKey: true,
    note: '腔調與台灣略有不同'
  },
  {
    id: 'zh-TW-HsiaoChenNeural',
    engine: 'azure',
    label: 'Microsoft 曉臻（台灣中文女聲）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: true,
    note: 'Azure 語音服務，非 Google 官方聲音'
  },
  {
    id: 'zh-TW-HsiaoYuNeural',
    engine: 'azure',
    label: 'Microsoft 曉雨（台灣中文女聲）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: true,
    note: 'Azure 語音服務，非 Google 官方聲音'
  },
  {
    id: 'windows-default-zh',
    engine: 'windows',
    label: 'Windows 內建語音（免設定）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: false,
    note: '使用系統已安裝的中文語音，無需網路與金鑰'
  },
  {
    id: 'webspeech',
    engine: 'webspeech',
    label: '瀏覽器內建語音（免設定）',
    language: 'zh-TW',
    gender: '女聲',
    needsKey: false,
    note: 'Chromium 內建語音合成，永遠可用的最後備援'
  }
];

export const DEFAULT_ANIMATION_PRESETS = [
  { trigger: 'member' as const, name: '一般觀眾進場', position: 'top' as const, durationSec: 4, volume: 60 },
  { trigger: 'vip_member' as const, name: 'VIP 進場', position: 'center' as const, durationSec: 6, volume: 70 },
  { trigger: 'gift' as const, name: '送禮特效', position: 'center' as const, durationSec: 5, volume: 80 },
  { trigger: 'follow' as const, name: '追蹤通知', position: 'bottom' as const, durationSec: 4, volume: 50 }
];

export const GIFT_THANK_TIERS = [
  { min: 0, label: '小禮物' },
  { min: 100, label: '中禮物' },
  { min: 1000, label: '大禮物' }
];
