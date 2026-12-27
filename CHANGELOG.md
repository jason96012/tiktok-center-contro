# CHANGELOG.md — 版本紀錄

格式參考 Keep a Changelog；每個版本都對應實際測試日誌。

---

## [1.0.1] — 2026-12-27（第三階段：獨立審查缺陷修復）

### 新增
- **八態服務狀態**（正常運作／模擬模式／等待開播／尚未設定／尚未驗證／連線中斷／自動修復中／功能異常），
  每態附「判定依據」字串；前端改以 `StateChip` 顯示（`src/components/ui.tsx`、`electron/services/runtime.ts`）。
- **穩定度測試真引擎** `electron/services/soak.ts`：1／8／24 小時背景工作、進度／剩餘時間、
  每 5 秒注入模擬事件、每分鐘異常恢復演練、CPU／記憶體取樣、自動產出 Markdown＋JSON 報告。
- **LIVE Studio 一鍵檢查**：`GET /api/livestudio/check`（4 項客觀 + 2 項人工確認）與 UI 卡片。
- **一鍵啟動全部已配置功能**：`POST /api/start-all`，逐項回報 ok／warn／blocked。
- **本機音樂**：上傳自有授權 mp3／wav／m4a 加入佇列（`POST /api/queue/add {assetId}`）。
- **PE 完整性驗證工具** `tools/pe-verify.mjs`（無依賴，逐檔檢查 PE 區段是否越界）。
- 文件：`docs/09-影音合規與本機音樂.md`、`evidence/soak-smoke.md`。

### 修正
- **YouTube 播放器合規**：移除 1×1／opacity 0.01／控制列關閉的隱藏播放器與隱藏視窗；
  改為可見 16:9（≥320×180、不透明、保留控制列），實測 598×337。
- **測試誤判**：圖層渲染改為需要 `received → started → ended → cleaned` 五階段與殘留 0；
  `audio.chain`、`tts.playback`、`youtube.playback`、`overlay.page` 全部改為 id／videoId／播放秒數精準比對。
- **瀏覽器測試不再冒充 LIVE Studio**：證據字串明確標示需實機確認。
- **`/media` 對音訊權杖回 403**：允許 audio 權杖讀取（本機音樂與音效抓檔）。
- **狀態誤報**：語音／音樂成功後清除先前的錯誤標記，錯誤只在「最近 5 分鐘且之後沒有成功」才算異常。
- 版本號統一為 1.0.1（`package.json`、`shared/defaults.ts`）。

### 已知未完成
- E2E #4（YouTube 實際播放）於本環境 FAIL；真實 TikTok／LIVE Studio／系統語音／DPAPI／長跑／NSIS 未驗證。
- Windows 交付因通道截斷不合格（程式端建置 PE 驗證 7/7 PASS）。

---

## [1.0.0] — 2026-12-26（第二階段：功能完整化）

### 新增
- 11 個頁面：首頁、即時事件、點歌佇列、YouTube 播放器、語音朗讀、動畫特效、VIP 名單、
  直播圖層管理、音訊控制中心、系統設定、診斷與修復、測試中心、使用說明、首次設定精靈。
- TikTok 事件接取（`tiktok-live-connector`）＋模擬器；點歌（貼網址／關鍵字）＋佇列；
  免金鑰 Edge TTS；動畫與音效引擎；透明圖層（LIVE Studio 主、OBS 選用）。
- 設定／佇列／素材的原子寫入與備份還原；Watchdog；診斷修復；分級日誌。
- 圖形化測試中心（18 項）；`--selftest` CLI；E2E／儲存／UI 測試。
- Windows 免安裝版建置與驗證工具（`一鍵驗證.bat`、`verify-windows.ps1`）。

### 修正
- 圖層權杖可呼叫管理 API 的權限問題（權杖分級）。

---

## 更早的開發歷程

第一階段（雛形）：Electron + React 骨架、事件契約、伺服器與權杖、基本動畫與語音、建置腳本。
詳細任務與證據見 `TASKS.md`（含第一、二、三階段勾選紀錄）。

## 1.0.2 更新

目前的實作、驗證結果及未完成項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁前文保留原交接內容。
