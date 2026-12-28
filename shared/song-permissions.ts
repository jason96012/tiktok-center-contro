/**
 * 點歌權限與規則系統（共用型別與預設值）
 * 支援身分矩陣、中英文指令、送禮解鎖、佇列防濫用與投票跳歌。
 */

export type ViewerRole =
  | 'ALL'
  | 'FOLLOWER'
  | 'FAN_CLUB'
  | 'SUBSCRIBER'
  | 'VIP'
  | 'MODERATOR'
  | 'HOST'
  | 'WHITELIST'
  | 'BLACKLIST'
  | 'UNKNOWN';

export type SongAction =
  | 'request'
  | 'skip'
  | 'vote_skip'
  | 'priority'
  | 'insert_now'
  | 'cancel_own'
  | 'remove_other'
  | 'pause'
  | 'resume'
  | 'clear'
  | 'query_song'
  | 'query_queue'
  | 'query_wait'
  | 'volume';

export interface ViewerIdentity {
  uniqueId: string;
  nickname: string;
  /** true = 主播本機操作 */
  isHost?: boolean;
  /** 未提供或無法可靠辨識時請傳 undefined（系統會標記 UNKNOWN） */
  isFollower?: boolean;
  isFanClub?: boolean;
  fanClubLevel?: number;
  isSubscriber?: boolean;
  isVip?: boolean;
  isModerator?: boolean;
}

export interface CommandConfig {
  action: SongAction;
  label: string;
  enabled: boolean;
  aliases: string[];
  cooldownSec: number;
}

export type GiftUnlockEffect = 'unlock_request' | 'unlock_skip' | 'priority_own' | 'insert_now';

export interface GiftUnlockRule {
  id: string;
  name: string;
  enabled: boolean;
  giftName?: string;
  giftId?: string;
  minSingleDiamonds: number;
  minTotalDiamonds: number;
  minCount: number;
  requireComboEnd: boolean;
  effect: GiftUnlockEffect;
  durationSec: number;
  maxUses: number;
  cooldownSec: number;
}

export type QueueMode = 'fifo' | 'vip_first' | 'gift_first' | 'fair_round_robin';

export interface QueuePolicy {
  mode: QueueMode;
  globalMax: number;
  maxPerUser: number;
  userCooldownSec: number;
  globalCooldownSec: number;
  minDurationSec: number;
  maxDurationSec: number;
  duplicateLimit: boolean;
  vipExemptLimits: boolean;
  requireApproval: boolean;
  voteSkipThreshold: number;
  maxConsecutiveInserts: number;
  blockedTitles: string[];
  blockedArtists: string[];
  blockedVideoIds: string[];
  fallbackPlaylistEnabled: boolean;
}

export interface SongPermissionSettings {
  enabled: boolean;
  minFanClubLevel: number;
  whitelist: string[];
  blacklist: string[];
  actionRoles: Record<SongAction, ViewerRole[]>;
  commands: CommandConfig[];
  /** 所有送禮點歌功能預設關閉，由主播自行啟用 */
  giftUnlockEnabled: boolean;
  giftUnlockRules: GiftUnlockRule[];
  queuePolicy: QueuePolicy;
}

export const SONG_ACTION_LABELS: Record<SongAction, string> = {
  request: '點歌',
  skip: '直接跳歌',
  vote_skip: '投票跳歌',
  priority: '優先排隊',
  insert_now: '立即插播',
  cancel_own: '撤銷自己的歌曲',
  remove_other: '刪除他人的歌曲',
  pause: '暫停',
  resume: '繼續',
  clear: '清空佇列',
  query_song: '查詢目前歌曲',
  query_queue: '查詢待播歌單',
  query_wait: '查詢等待時間',
  volume: '調整音樂音量'
};

export const ROLE_LABELS: Record<ViewerRole, string> = {
  ALL: '所有觀眾',
  FOLLOWER: '追蹤粉絲',
  FAN_CLUB: '粉絲團成員',
  SUBSCRIBER: '訂閱會員',
  VIP: 'VIP',
  MODERATOR: '直播管理員',
  HOST: '主播',
  WHITELIST: '白名單',
  BLACKLIST: '黑名單',
  UNKNOWN: '未知身分 (UNKNOWN)'
};

export const DEFAULT_SONG_PERMISSION_SETTINGS: SongPermissionSettings = {
  enabled: true,
  minFanClubLevel: 1,
  whitelist: [],
  blacklist: [],
  actionRoles: {
    request: ['ALL'],
    skip: ['MODERATOR', 'HOST'],
    vote_skip: ['ALL'],
    priority: ['VIP', 'MODERATOR', 'HOST'],
    insert_now: ['MODERATOR', 'HOST'],
    cancel_own: ['ALL'],
    remove_other: ['MODERATOR', 'HOST'],
    pause: ['MODERATOR', 'HOST'],
    resume: ['MODERATOR', 'HOST'],
    clear: ['MODERATOR', 'HOST'],
    query_song: ['ALL'],
    query_queue: ['ALL'],
    query_wait: ['ALL'],
    volume: ['HOST']
  },
  commands: [
    { action: 'request', label: '點歌', enabled: true, aliases: ['!點歌', '!sr', '!play'], cooldownSec: 5 },
    { action: 'skip', label: '直接跳歌', enabled: true, aliases: ['!跳歌', '!skip'], cooldownSec: 3 },
    { action: 'insert_now', label: '立即插播', enabled: true, aliases: ['!插播'], cooldownSec: 5 },
    { action: 'cancel_own', label: '撤銷自己的歌曲', enabled: true, aliases: ['!取消'], cooldownSec: 2 },
    { action: 'query_queue', label: '查詢歌單', enabled: true, aliases: ['!歌單'], cooldownSec: 3 },
    { action: 'query_song', label: '查詢歌曲', enabled: true, aliases: ['!歌曲'], cooldownSec: 3 },
    { action: 'vote_skip', label: '投票跳歌', enabled: true, aliases: ['!投票跳歌'], cooldownSec: 5 },
    { action: 'pause', label: '暫停', enabled: true, aliases: ['!暫停'], cooldownSec: 2 },
    { action: 'resume', label: '繼續', enabled: true, aliases: ['!繼續'], cooldownSec: 2 },
    { action: 'clear', label: '清空佇列', enabled: true, aliases: ['!清空'], cooldownSec: 3 },
    { action: 'volume', label: '調整音量', enabled: true, aliases: ['!音量'], cooldownSec: 2 }
  ],
  giftUnlockEnabled: false,
  giftUnlockRules: [],
  queuePolicy: {
    mode: 'vip_first',
    globalMax: 50,
    maxPerUser: 3,
    userCooldownSec: 10,
    globalCooldownSec: 0,
    minDurationSec: 30,
    maxDurationSec: 420,
    duplicateLimit: true,
    vipExemptLimits: true,
    requireApproval: false,
    voteSkipThreshold: 3,
    maxConsecutiveInserts: 2,
    blockedTitles: [],
    blockedArtists: [],
    blockedVideoIds: [],
    fallbackPlaylistEnabled: true
  }
};
