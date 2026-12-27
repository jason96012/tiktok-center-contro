/**
 * 自動測試中心（引擎）
 *
 * 目的：讓「一般使用者」也能按一個按鈕，就知道每一個功能現在到底能不能用，
 * 而且不會把「按鈕可以按」誤當成「功能正常」。
 *
 * 狀態定義（嚴格區分，不得混用）：
 *   REAL_PASS   真實服務／真實輸出已驗證（有具體證據）
 *   SIM_PASS    只用模擬或故障注入驗證過（會在畫面上明確標示）
 *   FAIL        實測失敗
 *   NOT_TESTED  此環境無法驗證（例如需要真實開播帳號、需要喇叭）
 *   BLOCKED     缺少必要條件（金鑰、Windows 環境、時間）
 */

export type CheckStatus = 'REAL_PASS' | 'SIM_PASS' | 'FAIL' | 'NOT_TESTED' | 'BLOCKED';

export interface SelfTestCheck {
  id: string;
  category: '核心' | '語音' | '點歌' | '動畫' | '圖層' | '安全' | '資料' | '穩定度';
  name: string;
  status: CheckStatus;
  /** 白話說明（使用者看得懂） */
  detail: string;
  /** 客觀證據（數字、位元組、狀態碼等） */
  evidence?: Record<string, unknown>;
  /** 失敗或無法測試時的具體下一步 */
  fix?: string;
  durationMs?: number;
}

export interface SelfTestContext {
  platform: string;
  port: number;
  overlayToken: string;
  overlayUrl: string;
  clientCount(): { ui: number; overlay: number; audio: number };
  /** 送訊息給音訊主機並等待回報（用於驗證真的能播放）；match 用來確認是「同一個 probe」的事件 */
  waitForAudioEvent: (
    types: string[],
    timeoutMs: number,
    match?: (data: unknown) => boolean
  ) => Promise<{ type: string; data?: unknown } | null>;
  emit: (target: 'ui' | 'overlay' | 'audio', type: string, data?: unknown) => void;
  waitForOverlayEvent?: (
    types: string[],
    timeoutMs: number,
    match?: (data: unknown) => boolean
  ) => Promise<{ type: string; data?: unknown } | null>;
}

export interface SelfTestReport {
  ranAt: number;
  version: string;
  platform: string;
  checks: SelfTestCheck[];
  summary: Record<CheckStatus, number>;
  totalMs: number;
}
