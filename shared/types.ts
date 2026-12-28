/**
 * 共用型別定義 —— 主程序（Electron / 本機服務）與介面層共用。
 * 所有外部資料（尤其 TikTok 留言）一律視為不可信輸入，型別僅描述預期形狀，
 * 執行期仍需經 sanitizer 處理（見 shared/sanitize.ts）。
 */

export type LiveEventType =
  | 'member'
  | 'comment'
  | 'gift'
  | 'like'
  | 'follow'
  | 'share'
  | 'subscribe'
  | 'live_start'
  | 'live_end'
  | 'viewer_count';

export interface Viewer {
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl?: string;
  isVip?: boolean;
  isModerator?: boolean;
  isSubscriber?: boolean;
  isFollower?: boolean;
}

export interface LiveEvent {
  /** 去重用的穩定識別碼（同一事件重送會被事件匯流排丟棄） */
  id: string;
  type: LiveEventType;
  ts: number;
  viewer?: Viewer;
  comment?: string;
  gift?: {
    giftId: string;
    name: string;
    comboCount: number;
    diamondCount: number;
    repeatEnd: boolean;
    iconUrl?: string;
  };
  like?: { count: number; total: number };
  viewerCount?: number;
  source: 'tiktok' | 'simulator';
}

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

/* ------------------------------------------------------------------ */
/* 設定模型                                                            */
/* ------------------------------------------------------------------ */

/**
 * 語音引擎
 *  edge     → Microsoft Edge 朗讀服務（免金鑰、台灣中文神經網路女聲，本專案預設）
 *  google   → Google Cloud Text-to-Speech（需金鑰；真正的「Google 小姐」風格）
 *  azure    → Microsoft Azure 語音服務（需金鑰）
 *  windows  → Windows 內建語音（離線備援）
 *  webspeech→ 瀏覽器內建語音（最後備援）
 */
export type TtsEngine = 'edge' | 'google' | 'azure' | 'windows' | 'webspeech';
export type TikTokAdapterKind = 'connector' | 'simulator';

export interface TikTokEventReception {
  count: number;
  lastReceivedAt: number;
}

export interface TikTokSettings {
  eventDiagnostics: boolean;
  username: string;
  enabled: boolean;
  adapter: TikTokAdapterKind;
  autoConnect: boolean;
  autoStartOnLive: boolean;
  /** 是否保存登入 Session（用於提高連線成功率），加密儲存，永不寫入日誌 */
  storeSession: boolean;
}

export interface YouTubeSettings {
  enabled: boolean;
  searchSource: 'auto' | 'manual';
  /** 空的 API Key 時僅支援「貼上連結點歌」，不支援關鍵字搜尋 */
  hasApiKey?: boolean;
  regionCode: string;
  autoApprove: boolean;
  vipPriority: boolean;
  maxPerUser: number;
  maxDurationSec: number;
  duplicateFilter: boolean;
  /** 每人同時在佇列中的上限（0 = 無限制） */
  cooldownSec: number;
  blacklistKeywords: string[];
  defaultPlaylistUrl: string;
  fallbackAssetIds?: string[];
  musicVolume: number;
  searchCacheTtlHours: number;
}

export interface TtsSettings {
  enabled: boolean;
  engine: TtsEngine;
  voiceId: string;
  rate: number; // 0.5 - 2.0
  pitch: number; // -20 .. +20 (半音)
  volume: number; // 0 - 100
  readComments: boolean;
  readViewerNames: boolean;
  welcomeEnabled: boolean;
  followThanksEnabled: boolean;
  giftThanksEnabled: boolean;
  minGiftDiamonds: number;
  welcomeTemplate: string;
  giftTemplate: string;
  followTemplate: string;
  maxCommentLength: number;
  dedupeWindowSec: number;
  filterProfanity: boolean;
  skipCommands: boolean;
  /** 備援順序，例如 ['azure','windows','webspeech'] */
  fallbackChain: TtsEngine[];
}

export type AnimationTrigger =
  | 'member'
  | 'vip_member'
  | 'gift'
  | 'follow'
  | 'share'
  | 'subscribe'
  | 'like'
  | 'song_request';

export const EFFECT_GROUPS = ['member', 'vip_member', 'gift'] as const;
export type EffectGroup = (typeof EFFECT_GROUPS)[number];

export interface EffectProfile {
  animation: boolean;
  sound: boolean;
  voice: boolean;
  soundAsset: string;
  volume: number;
  maxSeconds: number;
}

export interface AnimationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: AnimationTrigger;
  /** 指定觀眾 uniqueId（空 = 不限） */
  matchViewer: string;
  /** 指定禮物 ID 或名稱（空 = 不限） */
  matchGift: string;
  /** 送禮數量門檻 */
  minGiftCount: number;
  /** 粉絲條件：'any' 不限、'follower' 僅粉絲、'non_follower' 僅非粉絲（未知身分不觸發） */
  followerOnly?: 'any' | 'follower' | 'non_follower';
  /** 單個禮物鑽石價值門檻（未知價值不觸發） */
  minGiftDiamonds?: number;
  /** 累計禮物鑽石價值門檻（diamondCount * comboCount；未知價值不觸發） */
  minTotalDiamonds?: number;
  /** 連擊觸發模式：'any' 不限、'repeat_end' 僅連擊結束、'combo_only' 僅連擊中 */
  comboMode?: 'any' | 'repeat_end' | 'combo_only';
  assetId: string;
  soundAsset?: string;
  /** 自訂顯示文字範本（可使用 {nickname} 變數） */
  customText?: string;
  position: 'fullscreen' | 'top' | 'center' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  scale: number; // 10 - 150 (%)
  durationSec: number;
  volume: number; // 0 - 100
  cooldownSec: number;
  priority: number; // 數字越大越優先
}

export interface AssetRecord {
  id: string;
  name: string;
  kind: 'video' | 'image' | 'audio' | 'lottie';
  fileName: string;
  mime: string;
  sizeBytes: number;
  createdAt: number;
  defaultFor?: AnimationTrigger;
}

export interface AudioSettings {
  outputDeviceId?: string;
  musicEnabled?: boolean;
  voiceEnabled?: boolean;
  effectEnabled?: boolean;
  musicMuted?: boolean;
  voiceMuted?: boolean;
  effectMuted?: boolean;
  masterVolume: number;
  musicVolume: number;
  voiceVolume: number;
  effectVolume: number;
  /** 是否啟用自動降低背景音樂音量（預設關閉） */
  duckEnabled?: boolean;
  /** 語音/特效播放時，背景音樂降到原本的幾 % */
  duckPercent: number;
  fadeMs: number;
  limiterEnabled: boolean;
}

export interface ObsSettings {
  enabled: boolean;
  host: string;
  port: number;
  hasPassword?: boolean;
  autoSetup: boolean;
  sceneName: string;
}

export type OverlayKind = 'entry' | 'gift' | 'nowplaying' | 'queue' | 'comments' | 'notifications';

export interface OverlaySettings {
  enabled: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  fontScale: number;
  theme: 'dark' | 'light' | 'neon';
  showAvatar: boolean;
  transparentMusic?: boolean;
  musicColor?: string;
  musicFont?: 'sans' | 'serif' | 'mono';
  queueCount?: number;
}

export interface AppSettings {
  version: number;
  theme: 'dark' | 'light';
  simpleMode: boolean;
  reduceMotion: boolean;
  autoLaunch: boolean;
  autoUpdate: boolean;
  aspect: 'portrait' | 'landscape';
  tiktok: TikTokSettings;
  youtube: YouTubeSettings;
  tts: TtsSettings;
  audio: AudioSettings;
  obs: ObsSettings;
  overlays: Record<OverlayKind, OverlaySettings>;
  animations: AnimationRule[];
  effects: Record<EffectGroup, EffectProfile>;
  vipViewers: string[];
  /** 管理員（可使用切歌等管理指令） */
  adminViewers: string[];
  blacklistViewers: string[];
  profanityWords: string[];
  wizardCompleted: boolean;
}

/* ------------------------------------------------------------------ */
/* 音樂佇列                                                            */
/* ------------------------------------------------------------------ */

export interface Song {
  id: string;
  videoId: string;
  title: string;
  channelTitle: string;
  durationSec: number;
  thumbnailUrl: string;
  alternatives?: Array<Pick<Song, 'videoId' | 'title' | 'channelTitle' | 'durationSec' | 'thumbnailUrl'>>;
  source: 'search' | 'url' | 'playlist' | 'simulator' | 'local';
  /** 本機音樂（已上傳的授權音樂檔）才會有這個欄位；有值就不經 YouTube */
  assetId?: string;
  requestedBy?: { uniqueId: string; nickname: string; isVip: boolean };
  addedAt: number;
}

export type QueueItemStatus = 'pending_approval' | 'queued' | 'loading' | 'playing' | 'played' | 'failed' | 'rejected' | 'skipped';

export interface QueueItem extends Song {
  status: QueueItemStatus;
  priority: number;
  failReason?: string;
  playedAt?: number;
}

/* ------------------------------------------------------------------ */
/* 執行期狀態                                                          */
/* ------------------------------------------------------------------ */

export type ServiceHealth = 'off' | 'ok' | 'warn' | 'error' | 'starting';

/**
 * 服務狀態（八種，全部由「真實連線／回報／健康檢查」推導，不是看開關有沒有開）
 *  running        正常運作：真的有連線或真的有心跳回報
 *  simulated      模擬模式：目前事件由模擬器產生，不代表真實服務可用
 *  waiting_live   等待開播：連線正常但直播尚未開始
 *  not_configured 尚未設定：缺少必要設定（帳號、圖層網址、金鑰）
 *  unverified     尚未驗證：功能已開啟但這個環境還沒取得實際證據
 *  disconnected   連線中斷：曾經連上或應該連上，但目前沒有連線
 *  repairing      自動修復中：正在重連或正在執行修復
 *  error          功能異常：有明確錯誤
 */
export type ServiceState8 =
  | 'running'
  | 'simulated'
  | 'waiting_live'
  | 'not_configured'
  | 'unverified'
  | 'disconnected'
  | 'repairing'
  | 'error';

export interface ServiceHealthDetail {
  state8: ServiceState8;
  statusLabel: string;
  /** 這個判定依據的真實訊號（給使用者與測試人員看，不接受「看開關」） */
  evidence: string;
}

export interface ServiceStatus {
  tiktok: { state: ConnectionState; health: ServiceHealth; detail: string; viewerCount?: number; liveStartedAt?: number; reception?: Record<string, TikTokEventReception> };
  youtube: { state: ConnectionState; health: ServiceHealth; detail: string; quotaUsed: number; quotaLimit: number; quotaResetAt: string };
  tts: { state: ConnectionState; health: ServiceHealth; detail: string; engine: TtsEngine; queueLength: number };
  obs: { state: ConnectionState; health: ServiceHealth; detail: string; sceneName: string };
  overlays: { state: ConnectionState; health: ServiceHealth; detail: string; connectedClients: number };
  audio: { state: ConnectionState; health: ServiceHealth; detail: string; ducking: boolean };
  app: { state: ConnectionState; health: ServiceHealth; detail: string; startedAt: number; version: string };
  /** 八態判定（每項含依據），UI 一律優先用這個顯示，避免「開關一開就顯示正常」 */
  serviceStates?: Record<string, ServiceHealthDetail>;
}

export interface DiagnosticsReport {
  generatedAt: string;
  appVersion: string;
  platform: string;
  checks: DiagnosticCheck[];
  summary: { pass: number; warn: number; fail: number };
}

export interface DiagnosticCheck {
  id: string;
  title: string;
  status: 'pass' | 'warn' | 'fail' | 'skipped';
  detail: string;
  fix?: string;
}

export interface LogLine {
  ts: number;
  level: 'info' | 'warn' | 'error' | 'debug';
  scope: string;
  message: string;
}

export interface NowPlayingState {
  item: QueueItem | null;
  status: 'idle' | 'playing' | 'paused' | 'ended' | 'error' | 'loading';
  positionSec: number;
  durationSec: number;
  volume: number;
  errorDetail?: string;
  lyric?: string;
}

export interface OverlayPayload {
  type: 'animation' | 'nowplaying' | 'queue' | 'comments' | 'notification' | 'config' | 'settings';
  data: unknown;
}
