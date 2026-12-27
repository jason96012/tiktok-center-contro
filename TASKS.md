# TASKS.md — 任務清單與完成證據

> 更新：2026-12-27（第三階段 / 1.0.1）。勾選 = **有實際證據**；沒證據的一律不勾。
> 狀態用語：`REAL_PASS`（真實通過）、`SIM_PASS`（模擬通過，不代表真實可用）、`FAIL`、`NOT_TESTED`、`BLOCKED`。

## P0 — 開發方向

- [x] LIVE Studio 為主要直播軟體、OBS 選用（UI 分頁順序與文件皆以 LIVE Studio 為第一；OBS 自動設定為選用區塊）
- [x] 全部在本機執行，只連成熟網路服務（TikTok、YouTube、微軟語音）；無自架伺服器需求
- [x] 一般使用者不需要終端機（雙擊 `一鍵驗證.bat`／安裝後開程式即可）
- [x] 不要求購買金幣（全程唯讀；送禮以模擬事件驗證）
- [x] 模擬不得標成真實（`SIM_PASS` 與 `REAL_PASS` 在引擎與 UI 都分開）
- [x] 無證據不算完成（測試中心每項都有 evidence 欄位）

## P0 — TikTok 真實串接

- [x] 確認 adapter 版本與維護狀態：`tiktok-live-connector@2.6.0`（2026-12-10 發布）
- [x] 依 2.x API 改寫連線與事件處理（`electron/adapters/*`）
- [x] 留言／進場／送禮／按讚事件正規化與去重（去重窗口 8 秒，重複事件不重複觸發）
- [x] 自動重連（指數退避）、直播結束後恢復（`SIM_PASS`，故障注入）
- [ ] **真實帳號唯讀事件接收** → `NOT_TESTED`（沙箱無可連線房間；需 Windows 實機＋開播帳號）
- [x] 不送禮、不買幣、只讀取事件

## P0 — YouTube 真實播放

- [x] 確認搜尋能力：需 Data API 金鑰 → 未設定時 `BLOCKED`，UI 說明清楚
- [x] 貼網址點歌（官方 oEmbed，免金鑰）`REAL_PASS`
- [x] 實際播放且時間前進 `REAL_PASS`
- [x] 佇列、自動切歌、音量、進度 `REAL_PASS`
- [x] 禁止嵌入／播放失敗／斷網處理（跳下一首並記錄原因）
- [x] 不繞過廣告／DRM／存取限制（使用官方 iframe 播放器）
- [x] 金鑰設定精靈（繁中、逐步、可跳過）

## P0 — 語音朗讀

- [x] 免金鑰引擎實際合成並播放：微軟曉臻 21 024 bytes `REAL_PASS`
- [x] 備援鏈：edge → windows → webspeech，且 UI／報告如實標示「非 Google 官方語音」
- [ ] Windows 系統語音（SAPI）實機驗證 → `NOT_TESTED`（沙箱無語音；已回報 `no-voices`）
- [x] 留言朗讀、語音佇列、語速、音量、敏感詞過濾 `REAL_PASS`
- [x] 朗讀時音樂降低、結束恢復（70 → 21 → 70，含 60 秒安全計時器）`REAL_PASS`
- [ ] Google／Azure 官方語音 → `BLOCKED`（需使用者自備金鑰；不冒充）

## P0 — LIVE Studio 整合

- [x] 固定本機圖層網址（權杖固定、重啟不變）`REAL_PASS`
- [x] 一鍵複製網址（6 種圖層各自複製按鈕）
- [x] 全繁體中文圖文精靈（程式內 4 步引導 + `docs/08-LIVE-Studio-設定教學.md`）
- [x] 不需要 OBS
- [x] 透明背景、動畫、歌曲資訊、即時留言（圖層頁面與渲染 `REAL_PASS`）
- [x] 聲音輸出方式說明（桌面音訊／應用程式音訊／虛擬音效卡三種）
- [x] 圖層重新連線、程式重啟恢復 `REAL_PASS`
- [ ] 在**真實 LIVE Studio** 畫面中確認 → `NOT_TESTED`（已提供教學與 Windows 一鍵驗證）

## P0 — 端對端（可重現證據）

- [x] 送禮 → 事件引擎 → 規則 → 動畫佇列 → 圖層渲染 → 播放完成 → 自動清理（截圖 `docs/evidence/e2e-animation-gift.png`）
- [x] 留言 → 指令解析 → YouTube（貼網址）→ 佇列 → 實際播放 → 音訊輸出
- [x] 留言 → TTS 合成 → 播放 → 音樂降低 → 結束恢復
- [x] 音效 → 音訊主機解碼 → 實際訊號量測（rmsPeak 0.213）

## P1 — JSON 儲存可靠性

- [x] 多事件同時寫入（100 並行寫入 + 40 並行 patch）
- [x] 程式異常退出（重啟後可載入）
- [x] 寫入途中強制終止（SIGKILL 後檔案仍有效）
- [x] 磁碟空間不足（ENOSPC 注入，舊資料完好、回傳 false、暫存檔清除）
- [x] JSON 損壞 → 自動從備份還原（`{recovered:true, source:'backup'}`）
- [x] 備份還原（還原後設定一致）
- [x] 大量事件紀錄（3000 筆佇列歷史）
- [x] 紀錄自動清理（日誌輪替、備份 ≤20、事件上限 100）
- [x] 長時間運作效能（1000 次寫入 61 ms、設定檔 3.0 KB）

## P1 — Windows 打包

- [x] 保留 win-unpacked 建置流程（`npm run dist:win:zip`）
- [x] 完整免安裝資料夾 ZIP（106 檔，含 dll／resources／docs／tools，**不是單一 exe**）
- [x] GitHub Actions Windows 建置（`.github/workflows/build-windows.yml`）
- [x] SHA-256 校驗檔（`release/*.sha256.txt`）
- [x] 不要求關閉防毒（文件明說選「仍要執行」即可）
- [ ] NSIS 安裝程式產出 → `BLOCKED`（沙箱缺 wine／記憶體）；設定與流程已備妥
- [x] 沙箱資源不足時標記 `BLOCKED` 並繼續其他工作

## P1 — 圖形化測試中心

- [x] 一鍵測試全部（18 項，7.3 秒完成）
- [x] 模擬送禮／模擬進場／模擬留言（「即時直播事件」頁 + 測試中心動畫規則檢查）
- [x] 實際點歌播放（測試中心 YouTube 實際播放）
- [x] 實際語音播放（音訊主機回報 started/ended）
- [x] 動畫預覽（圖層渲染驗證）
- [x] LIVE Studio 圖層檢查（固定網址 + 圖層連線）
- [x] 音訊檢查（混音鏈測試音）
- [x] 網路斷線恢復測試（故障注入，`SIM_PASS`）
- [ ] 1／8／24 小時穩定度 → `BLOCKED`（沙箱），按鈕已存在並說明原因
- [x] 一鍵匯出診斷報告（Markdown）

## P1 — 安全與效能

- [x] 本機 HTTP／WebSocket 權杖分級（api / overlay / audio），圖層權杖呼叫 API 一律 401
- [x] 防止惡意留言／素材／外部網址（淨化、路徑越界檢查、只允許 http(s) 開外鏈）
- [x] Windows DPAPI 儲存設計（無 `safeStorage` 時只留記憶體、不寫明文 + 洩漏掃描）
- [ ] DPAPI 實機驗證 → `NOT_TESTED`（需 Windows）
- [x] 依賴漏洞檢查（執行期 0 漏洞；dev 依賴 11 項通告已評估不進執行期）
- [x] 短時 CPU／RAM 觀測（測試中心顯示記憶體與 Watchdog 次數）
- [ ] 長時間記憶體成長 → `BLOCKED`（需 Windows 實機長時間）

## 交付

- [x] `TASKS.md`、`PROGRESS.md`、`TEST_MATRIX.md`、`KNOWN_ISSUES.md`、`HANDOVER.md`
- [x] 實際測試證據（`docs/evidence/*`、`docs/screenshots/10-測試中心.png`）
- [x] LIVE Studio 專用設定教學（`docs/08-LIVE-Studio-設定教學.md`）
- [x] Windows 實機一鍵驗證工具（`tools/一鍵驗證.bat`／`verify-windows.ps1`／程式 `--selftest`）
- [x] 完整原始碼 ZIP（`release/TikTokLiveAssistant-1.0.0-source.zip`）
- [x] Windows 免安裝版 ZIP + SHA-256（ZIP 156.4 MB 不進版本庫，`release/*.sha256.txt` 記錄校驗值與重建指令）
- [ ] EXE 安裝程式（`BLOCKED` 於本沙箱，Windows 上可產出）

---

## 第三階段（獨立審查缺陷修復）— 1.0.1

### P0 Windows 交付
- [x] 完整原始碼 ZIP（1.0.1）
- [x] Windows 免安裝版 ZIP（1.0.1，106 檔，含 dll／resources／docs／tools）
- [x] SHA-256 校驗值（`release/*.sha256.txt`）
- [x] 檔案可直接下載（本機 `/downloads/` 頁面，不再只有校驗值）
- [ ] EXE 安裝程式 → `BLOCKED`（沙箱缺 wine／記憶體；NSIS 設定與 GitHub Actions 已備妥）
- [x] 過大檔案分開提供下載（免安裝版 156 MB 獨立於交付包）

### P0 YouTube 播放器合規性
- [x] 移除 1×1 隱藏播放器（改可見 16:9、最小 320×180、opacity 1、保留官方控制列）
- [x] 視窗改為可見（不再 show:false / skipTaskbar）
- [x] 自動播放被擋時如實回報（`E_AUTOPLAY_BLOCKED`）並提示手動按一次
- [x] 不繞過廣告／DRM／播放限制（維持官方 iframe；實測播放時間前進）
- [x] 提供合規純背景音樂來源：本機音樂（自有授權 mp3／wav／m4a）
- [x] 重新測試搜尋、點歌、播放、切歌、音量協調（搜尋仍 `BLOCKED` 需金鑰）

### P0 修正測試誤判
- [x] `checkOverlayRender` 改為 probeId 五段生命週期（received／started／ended／cleaned）
- [x] 沒有客戶端確認不得判定通過（未回應 → `NOT_TESTED`；部分回應 → `FAIL`）
- [x] 全面稽核其他 REAL_PASS：`audio.chain`、`tts.playback`、`youtube.playback`、`overlay.page` 全部改為精準比對
- [x] 瀏覽器測試不再冒充 LIVE Studio（證據字串明確標示）

### P0 修正虛假正常狀態
- [x] 八態服務狀態（正常運作／模擬模式／等待開播／尚未設定／尚未驗證／連線中斷／自動修復中／功能異常）
- [x] 每態附「判定依據」（evidence），UI 直接顯示
- [x] 不再以功能開關推論正常（開著但從未回報 → 尚未驗證）

### P0 LIVE Studio 相容性
- [x] 一鍵檢查 API 與 UI（4 項客觀 + 2 項需人工確認）
- [x] 全繁中圖文教學與精靈（`docs/08-LIVE-Studio-設定教學.md`）
- [x] 無 Windows 環境時提供實機驗證工具（`tools/一鍵驗證.bat`），保留未驗證狀態
- [ ] LIVE Studio 畫面內透明圖層與聲音擷取 → `NOT_TESTED`（需實機人眼確認）

### P1 長時間穩定度
- [x] 真正的背景測試工作（開始／停止、進度、剩餘時間）
- [x] 自動注入模擬事件、CPU／記憶體／佇列監控、每分鐘異常恢復演練
- [x] 自動輸出報告（Markdown＋JSON 存 `reports/`）
- [x] 與正式直播隔離（真實連線時拒絕啟動）
- [ ] 1／8／24 小時實機長跑 → 機制已驗證（短跑），長時間需 Windows

### P1 降低使用門檻
- [x] 一鍵啟動全部已設定功能（`/api/start-all`，含「缺少什麼」的說明）
- [x] 不需金鑰即可用的功能優先（本機音樂、貼網址點歌、免金鑰語音、動畫、圖層）
- [x] 需金鑰功能的圖形化引導與限制說明（設定頁 + 狀態說明）

### 版本與文件
- [x] 版本更新為 1.0.1（`package.json`、`APP_VERSION`）
- [x] 完整回歸測試（`npm test` 57、`test:e2e` 6、`test:storage` 7×3 次）
- [x] 更新 `TEST_MATRIX.md`、`TASKS.md`、`PROGRESS.md`、`KNOWN_ISSUES.md`、`HANDOVER.md`
- [x] 新增 `docs/09-影音合規與本機音樂.md`

## 1.0.2 更新

本版本的修改、回歸結果與待驗收項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁其餘內容為上一版交接紀錄。
