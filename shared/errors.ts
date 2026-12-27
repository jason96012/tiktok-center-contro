/**
 * 錯誤訊息目錄：把所有技術錯誤轉換成一般人看得懂的中文，
 * 並且一定附上「你可以這樣做」的具體步驟。
 * 介面層只顯示 title / message / steps，技術細節收在「技術細節」摺疊區。
 */

export type ErrorCode =
  | 'E_TIKTOK_USER_NOT_FOUND'
  | 'E_TIKTOK_NOT_LIVE'
  | 'E_TIKTOK_CONNECT_FAILED'
  | 'E_TIKTOK_SESSION_INVALID'
  | 'E_TIKTOK_LIB_MISSING'
  | 'E_TIKTOK_UNSUPPORTED'
  | 'E_YT_NO_API_KEY'
  | 'E_YT_QUOTA_EXCEEDED'
  | 'E_YT_KEY_INVALID'
  | 'E_YT_SEARCH_FAILED'
  | 'E_YT_PLAYBACK_FAILED'
  | 'E_YT_URL_INVALID'
  | 'E_TTS_NO_KEY'
  | 'E_TTS_KEY_INVALID'
  | 'E_TTS_ENGINE_FAILED'
  | 'E_TTS_NO_CHINESE_VOICE'
  | 'E_OBS_NOT_RUNNING'
  | 'E_OBS_AUTH_FAILED'
  | 'E_OBS_VERSION_OLD'
  | 'E_OBS_SCENE_MISSING'
  | 'E_PORT_IN_USE'
  | 'E_ASSET_TOO_LARGE'
  | 'E_ASSET_TYPE_UNSUPPORTED'
  | 'E_NETWORK_OFFLINE'
  | 'E_NETWORK_TIMEOUT'
  | 'E_STORAGE_CORRUPT'
  | 'E_STORAGE_WRITE'
  | 'E_UPDATE_FAILED'
  | 'E_UPDATE_ROLLBACK'
  | 'E_UNKNOWN';

export interface FriendlyError {
  code: ErrorCode;
  title: string;
  message: string;
  steps: string[];
}

export const ERROR_CATALOG: Record<ErrorCode, Omit<FriendlyError, 'code'>> = {
  E_TIKTOK_USER_NOT_FOUND: {
    title: '找不到這個 TikTok 帳號',
    message: '系統連到 TikTok 查詢，但沒有找到你輸入的使用者名稱。',
    steps: [
      '確認使用者名稱拼字正確（不需要加 @，也不要包含空格）',
      '請在手機 TikTok App 的「個人檔案」頁確認帳號名稱',
      '如果你剛剛改過帳號，請等 24 小時後再試'
    ]
  },
  E_TIKTOK_NOT_LIVE: {
    title: '這個帳號目前沒有在直播',
    message: '帳號存在，但 TikTok 顯示目前沒有進行中的直播。',
    steps: [
      '請先在手機 TikTok 按下「開始直播」',
      '開播後回到本軟體，按下「重新檢查」',
      '也可以開啟「自動偵測開播」，系統會每分鐘自動檢查'
    ]
  },
  E_TIKTOK_CONNECT_FAILED: {
    title: '連不上 TikTok 直播間',
    message: '網路或 TikTok 主機暫時沒有回應，或者是 TikTok 端改了連線方式。',
    steps: [
      '確認這台電腦可以正常上網（打開瀏覽器看看 YouTube）',
      '按一下「重新連線」，系統會自動重試 3 次',
      '若連續失敗，請到「診斷與修復中心」按「一鍵修復」',
      '若仍失敗，請改用「模擬直播模式」測試其他功能，並回報問題'
    ]
  },
  E_TIKTOK_SESSION_INVALID: {
    title: 'TikTok 登入資料已失效',
    message: '之前保存的登入資料過期了，這在正常使用下也會發生。',
    steps: ['按「重新登入」依畫面指示操作', '或關閉「保存登入資料」後重新連線']
  },
  E_TIKTOK_LIB_MISSING: {
    title: 'TikTok 連線元件未安裝',
    message: '安裝檔不完整，缺少 TikTok 連線元件。',
    steps: ['請重新執行安裝程式並選擇「修復安裝」', '或到「診斷與修復中心」按「重新安裝元件」']
  },
  E_TIKTOK_UNSUPPORTED: {
    title: 'TikTok 暫時無法使用自動連線',
    message: 'TikTok 調整了連線方式，自動連線目前無法運作（這不是你的問題）。',
    steps: [
      '你仍然可以使用「模擬直播模式」測試語音、動畫與點歌',
      '請到「診斷與修復中心」按「檢查更新」，等待官方修正版',
      '也可先用 TikTok LIVE Studio 內建聊天視窗搭配本軟體的語音功能'
    ]
  },
  E_YT_NO_API_KEY: {
    title: 'YouTube 搜尋金鑰尚未設定',
    message: '沒有金鑰時，系統無法用「歌名」搜尋，但「貼上網址點歌」仍然可用。',
    steps: [
      '到「系統設定 → YouTube」按「取得金鑰的圖文教學」',
      '申請免費的 YouTube Data API v3 金鑰後貼上',
      '或先使用「觀眾貼上 YouTube 網址點歌」的模式'
    ]
  },
  E_YT_QUOTA_EXCEEDED: {
    title: '今天的 YouTube 搜尋額度用完了',
    message: 'Google 每天提供免費搜尋額度，用完後會自動暫停搜尋，隔天恢復。',
    steps: [
      '現在起觀眾仍可「貼上網址」點歌，不會中斷直播',
      '已排入佇列的歌曲照常播放',
      '明天額度會自動恢復，不需要做任何事',
      '若每天都不夠用，可到 Google Cloud 提高配額'
    ]
  },
  E_YT_KEY_INVALID: {
    title: 'YouTube 金鑰無法使用',
    message: 'Google 回覆這組金鑰無效或已被停用。',
    steps: ['請確認複製的是「API 金鑰」而不是「用戶端 ID」', '到 Google Cloud 主控台確認 API 已啟用「YouTube Data API v3」', '重新貼上金鑰後按「測試金鑰」']
  },
  E_YT_SEARCH_FAILED: {
    title: '這次搜尋沒有成功',
    message: '可能是網路不穩或 YouTube 暫時忙碌，系統已自動重試。',
    steps: ['請觀眾再點一次歌', '確認網路連線正常', '若持續發生，到「診斷與修復中心」檢查網路']
  },
  E_YT_PLAYBACK_FAILED: {
    title: '這首歌無法播放',
    message: '影片可能已被刪除、設為私人，或不允許嵌入播放。',
    steps: ['系統會自動跳過並播放下一首', '可請觀眾換一首歌', '若整批都失敗，請確認網路是否正常']
  },
  E_YT_URL_INVALID: {
    title: '這不是有效的 YouTube 網址',
    message: '系統看不懂這個連結，因此沒有加入點歌。',
    steps: ['正確格式例如：https://www.youtube.com/watch?v=XXXXXXXXXXX', '短網址 youtu.be 也支援', '播放清單連結請貼在「系統設定 → 預設歌單」']
  },
  E_TTS_NO_KEY: {
    title: '語音服務金鑰尚未設定',
    message: '目前使用免設定的備援語音，聲音會比較機械。',
    steps: ['到「語音朗讀 → 選擇語音」按「取得金鑰教學」', '或繼續使用 Windows／瀏覽器內建語音（完全免費）']
  },
  E_TTS_KEY_INVALID: {
    title: '語音服務金鑰無法使用',
    message: '語音服務回覆金鑰錯誤，系統已自動切換到備援語音。',
    steps: ['重新貼上金鑰並按「試聽」', '確認該 API 已在雲端主控台啟用', '確認帳單資訊已設定（Google 要求）']
  },
  E_TTS_ENGINE_FAILED: {
    title: '語音引擎暫時沒有回應',
    message: '系統已自動切換到備援語音，直播不會中斷。',
    steps: ['不需要做任何事，系統會自動恢復', '若持續超過 5 分鐘，到「診斷與修復中心」按「修復語音」']
  },
  E_TTS_NO_CHINESE_VOICE: {
    title: '這台電腦沒有安裝中文語音',
    message: 'Windows 內建語音缺少中文聲音，因此改用瀏覽器內建語音。',
    steps: ['開啟「設定 → 時間與語言 → 語言」新增「中文（繁體，台灣）」', '或在「語音朗讀」改用雲端語音（聲音更好聽）']
  },
  E_OBS_NOT_RUNNING: {
    title: '找不到 OBS',
    message: '電腦上似乎沒有正在執行的 OBS，或沒有開啟 WebSocket 功能。',
    steps: [
      '請先開啟 OBS Studio',
      '在 OBS 選「工具 → WebSocket 伺服器設定」並勾選「啟用」',
      '回到本軟體按「重新連線」',
      '不確定怎麼做？按「看圖文教學」'
    ]
  },
  E_OBS_AUTH_FAILED: {
    title: 'OBS 連線密碼不正確',
    message: 'OBS 要求密碼，但輸入的密碼不符。',
    steps: ['在 OBS 的 WebSocket 設定視窗重新複製密碼', '貼到「系統設定 → OBS」後按「測試連線」']
  },
  E_OBS_VERSION_OLD: {
    title: 'OBS 版本太舊',
    message: 'OBS 需要 28 以上版本才支援自動設定。',
    steps: ['到 obsproject.com 下載最新版 OBS', '安裝後重新開啟本軟體', '或改用「手動加入圖層」的圖文教學']
  },
  E_OBS_SCENE_MISSING: {
    title: 'OBS 找不到指定的場景',
    message: '自動設定需要一個場景名稱，目前的名稱不存在。',
    steps: ['在 OBS 建立一個場景（例如「直播主畫面」）', '或在「系統設定 → OBS」改成你現有的場景名稱']
  },
  E_PORT_IN_USE: {
    title: '連接埠被其他程式佔用',
    message: '系統會自動換一個可用的連接埠，通常不需要你處理。',
    steps: ['若畫面一直空白，請關閉本軟體後重新開啟', '或在「診斷與修復中心」按「一鍵修復」']
  },
  E_ASSET_TOO_LARGE: {
    title: '素材檔案太大',
    message: '為了避免直播卡頓，單一素材上限為 60 MB。',
    steps: ['請先壓縮或縮短影片長度', '建議進場動畫長度 3~6 秒、解析度 1080p 以內']
  },
  E_ASSET_TYPE_UNSUPPORTED: {
    title: '不支援這種檔案格式',
    message: '目前支援 MP4、WebM、GIF、PNG、JPG、MP3、WAV、JSON（Lottie）。',
    steps: ['請另存成支援的格式後再拖曳進來', '透明背景建議使用 WebM 或 GIF']
  },
  E_NETWORK_OFFLINE: {
    title: '這台電腦目前沒有連上網路',
    message: '系統偵測不到網路連線，部分功能會暫停。',
    steps: ['檢查 Wi-Fi 或網路線', '確認其他網站可以開啟', '恢復網路後系統會自動重新連線']
  },
  E_NETWORK_TIMEOUT: {
    title: '網路回應太慢',
    message: '外部服務超過等待時間，系統已自動重試。',
    steps: ['稍等幾秒系統會自己再試', '若一直失敗，換一個網路環境（例如手機熱點）試試']
  },
  E_STORAGE_CORRUPT: {
    title: '設定檔損壞，已自動修復',
    message: '系統發現設定檔異常，已自動還原到最近一次正常的備份。',
    steps: ['請確認設定內容是否正確', '到「診斷與修復中心」可查看備份清單並手動還原']
  },
  E_STORAGE_WRITE: {
    title: '設定無法儲存',
    message: '可能是磁碟空間不足，或檔案被其他程式鎖住。',
    steps: ['確認 C 槽還有 500 MB 以上空間', '關閉防毒軟體的即時鎖定後重試', '重新開啟本軟體']
  },
  E_UPDATE_FAILED: {
    title: '更新沒有完成',
    message: '下載或安裝更新時發生問題，你目前使用的版本仍然可以正常運作。',
    steps: ['稍後系統會自動重試', '或到「系統設定 → 關於」按「檢查更新」手動重試']
  },
  E_UPDATE_ROLLBACK: {
    title: '更新後發現問題，已自動回到上一個版本',
    message: '系統偵測到新版本無法正常啟動，已自動還原，直播不受影響。',
    steps: ['你不需要做任何事', '請把畫面上的「回報問題」按鈕按下，協助我們修正']
  },
  E_UNKNOWN: {
    title: '發生了預期外的狀況',
    message: '系統已經記錄下來，通常按一次「一鍵修復」就能解決。',
    steps: ['到「診斷與修復中心」按「一鍵修復」', '若問題持續，按「匯出診斷報告」並回報（敏感資料會自動遮蔽）']
  }
};

export function friendly(code: ErrorCode, technical?: unknown): FriendlyError {
  const base = ERROR_CATALOG[code] ?? ERROR_CATALOG.E_UNKNOWN;
  return { code, ...base };
}

/** 常見技術錯誤字串 → 錯誤代碼（讓使用者永遠不會看到英文堆疊） */
export function classifyError(err: unknown): ErrorCode {
  const text = String((err as { message?: string })?.message ?? err ?? '').toLowerCase();
  if (!text) return 'E_UNKNOWN';
  if (text.includes('quota')) return 'E_YT_QUOTA_EXCEEDED';
  if (text.includes('api key') || text.includes('keyinvalid') || text.includes('unauthorized')) return 'E_YT_KEY_INVALID';
  if (text.includes('enotfound') || text.includes('econnrefused') || text.includes('offline')) return 'E_NETWORK_OFFLINE';
  if (text.includes('etimedout') || text.includes('timeout')) return 'E_NETWORK_TIMEOUT';
  if (text.includes('eaddrinuse')) return 'E_PORT_IN_USE';
  if (text.includes('obs') && text.includes('auth')) return 'E_OBS_AUTH_FAILED';
  if (text.includes('user_not_found') || text.includes('usernotfound')) return 'E_TIKTOK_USER_NOT_FOUND';
  if (text.includes('isn\'t live') || text.includes('not live') || text.includes('offline')) return 'E_TIKTOK_NOT_LIVE';
  return 'E_UNKNOWN';
}
