# PROGRESS.md — 第三階段（獨立審查缺陷修復）

> 版本：**1.0.1**　更新：2026-12-27
> 原則不變：模擬不算真實通過；沒有證據不標完成；按鈕可以點不代表功能可用。

## 一、本輪測試結果（全部可重跑）

| 項目 | 結果 | 證據 |
| --- | --- | --- |
| 單元＋整合 | **57 / 57** | `npm test` |
| 端對端三條鏈 | **6 / 6，全部 REAL_PASS** | `npm run test:e2e`、`docs/evidence/e2e-results.json` |
| JSON 儲存耐久度 | **7 / 7**（連續重跑 3 次皆 7/7） | `npm run test:storage` |
| 測試中心（19 項，含新增 1 項） | **15 REAL_PASS / 2 SIM_PASS / 0 FAIL / 1 NOT_TESTED / 1 BLOCKED**（10.2 秒） | `docs/evidence/selftest-report.md`、`selftest-live.json` |
| Windows 免安裝版 1.0.1 | 建置成功（106 檔、SHA-256 已產生） | `release/TikTokLiveAssistant-1.0.1-win-unpacked.zip.sha256.txt` |
| 依賴漏洞（執行期） | **0** | `npm audit --omit=dev` |

## 二、P0 修復對照（審查意見 → 實際處理）

### 1. Windows 交付缺失 → 已補齊
- 產出 **原始碼 ZIP** 與 **免安裝版 ZIP**（1.0.1，106 檔，含 dll／resources／docs／tools／一鍵驗證.bat）。
- 兩者都放在本機服務的 `/downloads/` 頁面可直接下載（不再只有校驗值）：
  `http://127.0.0.1:17777/downloads/`
- SHA-256 於 `release/*.sha256.txt`；EXE 安裝程式：本沙箱 `BLOCKED`（缺 wine／記憶體），設定與 CI 已備妥。

### 2. YouTube 播放器合規性 → 已修正（這是實質違規，不只是外觀）
- 舊版：`#player` 1×1、`opacity:0.01`、`controls:0`、`yt.Player{height:'1',width:'1'}`、視窗 `show:false + skipTaskbar` → 等於用隱藏播放器取得純背景音訊。
- 新版（`audio-host.html`、`src/audio-host.ts`、`electron/main.ts`）：
  - 播放器可見、不透明、最小 320×180、16:9 自適應（實測 **598×337、opacity 1**）。
  - 保留官方控制列（`controls: 1`），`origin` 明確指定，不覆蓋、不遮蓋、不變透明。
  - 視窗改為**可見**（560×620、可縮到角落、不再 skipTaskbar），標題「音樂播放器與音訊主機（請保持開啟）」。
  - 自動播放被瀏覽器阻擋時**如實回報** `E_AUTOPLAY_BLOCKED`，並在畫面上提示「請按一次播放鍵」，不假裝正在播放。
  - 不繞過廣告、DRM 或任何播放限制。
- **合規的背景音樂方案**：新增「本機音樂」——上傳自己的授權音樂檔（mp3／wav／m4a）加入播放佇列，走 `<audio>` 而非 YouTube，完全沒有播放器規範問題；UI 另列合法素材來源建議。
- 重新測試：搜尋（仍 `BLOCKED`，需金鑰）、貼網址點歌、實際播放（時間確實前進）、切歌、本機音樂、音量協調（朗讀時 70→21→70）全部實測。

### 3. 測試誤判（`checkOverlayRender` 假 REAL_PASS）→ 已修正並全面稽核
- 舊版：送出動畫後 `sleep(600)` 就回 `REAL_PASS`，**沒有客戶端確認**。
- 新版：圖層回報帶唯一 `probeId` 的五段生命週期 `received → started → ended → cleaned`，
  且 `cleaned` 需附「自己的圖層數 = 0」；少一步即 `FAIL`，逾時即 `NOT_TESTED`。
  動畫若要 `started` 必須真的載入（影片 `canplay`／圖片 `load`／內建 CSS 下一幀）。
- 同類誤判一併稽核與強化：
  | 檢查 | 舊版判定 | 新版判定 |
  | --- | --- | --- |
  | `audio.chain` | 收到任何 `effect.started` 就通過 | 必須是同一個 `probeId` 的 started **與** ended |
  | `tts.playback` | 收到任意 voice 事件 | 以語音 id 比對 started／ended；無系統語音時改用可發聲引擎重驗並如實標示 |
  | `youtube.playback` | 收到 `music.started` 就通過 | 必須是同一 `videoId` 且 `music.progress` 的播放秒數 **> 0** |
  | `overlay.page` | 只看 HTTP 200 | 需含圖層舞台 `id="stage"` **且**載入打包後的 JS |
- 一般瀏覽器測試**不再冒充** LIVE Studio：`overlay.render` 的證據中明寫「這是瀏覽器引擎載入的圖層頁面；LIVE Studio 內的最終顯示仍需 Windows 實機確認」。

### 4. 虛假正常狀態 → 改為八態真實判定
- `runtime.serviceStates()` 依真實訊號（連線狀態、客戶端回報、最近成功／失敗時間、圖層連線數）判定：
  `正常運作 / 模擬模式 / 等待開播 / 尚未設定 / 尚未驗證 / 連線中斷 / 自動修復中 / 功能異常`。
- 每態都附 **evidence 字串**（例：「音訊主機已回報實際播放（引擎：edge）」），UI 標題列 5 個狀態膠囊改用八態，滑過可看依據。
- 不再以「功能開關打開」判定正常：例如語音開關開著但從未播放 → 顯示「尚未驗證」；音訊主機未連線 → 「連線中斷」。

### 5. LIVE Studio 真實相容性 → 一鍵檢查
- 新增 `GET /api/livestudio/check` 與「直播圖層管理 → LIVE Studio 一鍵檢查」按鈕：
  本機圖層網址可開啟、權杖固定、圖層實際連線、音訊主機在線（**客觀訊號**）；
  透明背景與「聲音有沒有進直播」標為**需人工確認**並給明確步驟，不假裝通過。
- 教學與精靈維持全繁體中文；`docs/08-LIVE-Studio-設定教學.md` 已補「先按一鍵檢查」。
- Windows 實機驗證工具同步擴充（`tools/verify-windows.ps1`），未驗證項目保留 `NOT_TESTED`。

### 6. 1／8／24 小時穩定度 → 真的會跑
- 新增 `electron/services/soak.ts`：開始／停止、即時進度、剩餘時間、每 5 秒注入模擬事件、
  每分鐘異常恢復演練、CPU／記憶體／佇列取樣、結束時自動輸出 Markdown＋JSON 報告（存 `reports/`）。
- **與正式直播隔離**：只注入 `soak-` 模擬事件；若目前是真實連線且已連上，直接拒絕啟動。
- TestCenter 按鈕改為呼叫 API 並顯示真實進度條與數據；停止後自動下載報告。

### 7. 降低使用門檻
- 首頁新增「**一鍵啟動全部已設定功能**」（`POST /api/start-all`）：真的啟動執行流程，
  並列出「已啟用／需要注意／受限」三類說明（例如沒有金鑰只影響搜尋，不影響貼網址點歌）。
- 「本機音樂」讓沒有 YouTube 金鑰的使用者也能有背景音樂；所有功能都不需要終端機。

## 三、仍然存在的阻礙（未變、也未造假）
| 項目 | 狀態 | 需要什麼 |
| --- | --- | --- |
| 真實 TikTok 事件（留言／進場／送禮／重連） | NOT_TESTED | Windows 實機＋開播帳號 |
| LIVE Studio 畫面內的透明圖層與聲音擷取 | NOT_TESTED（本機訊號已通過、畫面需人眼） | 使用者在 LIVE Studio 看一眼 |
| Windows 系統語音（SAPI）、DPAPI | NOT_TESTED | Windows 實機（一鍵驗證工具已備） |
| YouTube 關鍵字搜尋 | BLOCKED | 使用者自備 Data API 金鑰 |
| 1／8／24 小時實機長時間 | 引擎已可跑，沙箱只做了短時驗證 | Windows 實機長跑 |
| NSIS 安裝程式 | BLOCKED（沙箱） | Windows 或 GitHub Actions |

## 四、下一步
1. Windows 實機：解壓 1.0.1 → 雙擊 `一鍵驗證.bat` → 跑 1 小時穩定度 → 貼回報告。
2. LIVE Studio 內開一次圖層，按「一鍵檢查」＋肉眼確認透明與聲音。
3. 需要搜尋者填 YouTube 金鑰（精靈已就緒）。

## 1.0.2 更新

本版本的修改、回歸結果與待驗收項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁其餘內容為上一版交接紀錄。
