import type { ConnectionState, TikTokEventReception } from '../../shared/types.js';

/**
 * TikTok 事件來源 Adapter 介面
 * 目的：TikTok 非官方連線方式隨時可能變動，只要換掉 adapter 實作，
 * 事件匯流排、語音、動畫、點歌、圖層都不需要改動。
 */

export interface AdapterStatus {
  state: ConnectionState;
  detail: string;
  viewerCount?: number;
  reception?: Record<string, TikTokEventReception>;
  liveStartedAt?: number;
  lastEventAt?: number;
}

export interface TikTokAdapter {
  readonly kind: 'connector' | 'simulator';
  /** 連線（若尚未開播會回報 NOT_LIVE，由外層決定是否進入等待開播模式） */
  connect(username: string): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  status(): AdapterStatus;
  /** 主動檢查帳號是否存在與是否正在直播，不建立長期連線 */
  probe(username: string): Promise<{ exists: boolean; isLive: boolean; roomId?: string; detail: string }>;
  onStatusChange(handler: (status: AdapterStatus) => void): () => void;
}
