# ARCHITECTURE.md — 系統架構、模組關係、資料流

> 對應版本 1.0.1。所有路徑相對於 `source/`。

---

## 一、整體形態

單一 Windows 應用程式（Electron），**所有服務都跑在使用者本機**：

```
┌───────────────────────────── Electron 主程序（Node） ─────────────────────────────┐
│  bootstrap.ts ─ 建立視窗 / 單一實例 / 開機自啟 / 崩潰處理                          │
│  main.ts ─ 視窗管理、可見的「音樂播放器」視窗、IPC 註冊、優雅關閉                    │
│  preload.ts ─ contextBridge 暴露有限 API（無 nodeIntegration）                      │
│                                                                                   │
│  services/server.ts（HTTP + WebSocket，127.0.0.1:17777）                            │
│      ├─ 靜態：React 前端 dist/web、圖層 overlay/view.html、音訊主機 audio-host.html │
│      ├─ /api/*（權杖分級）                                                          │
│      └─ /ws（即時推送：事件、狀態、佇列、動畫）                                      │
│                                                                                   │
│  services/runtime.ts ─ 事件總管：事件 → 指令 → 動畫／語音／點歌 → 廣播 + 八態狀態     │
│  adapters/tiktok-connector.ts ─ 真實 TikTok 連線（tiktok-live-connector）            │
│  adapters/tiktok-simulator.ts ─ 模擬事件（測試／預覽，事件 id 以 soak-/sim- 區隔）     │
│  services/{animations,audio,tts,tts-edge,queue,youtube,obs,overlays,watchdog,soak}   │
│  services/{store,settings,backup,vault,logger,diagnostics,localtoken,retry,...}      │
└───────────────────────────────────────────────────────────────────────────────────┘
        │ WebSocket + HTTP                         │ HTTP
        ▼                                          ▼
┌──────────────────┐                    ┌──────────────────────────┐
│ 圖層頁 overlay/   │                    │ 音訊主機 audio-host.html │
│ （在 LIVE Studio  │                    │ （在獨立可見視窗中）      │
│  或 OBS 的瀏覽器   │                    │  YouTube iframe、TTS、音效│
│   來源內載入）     │                    │  AnalyserNode 訊號量測    │
└──────────────────┘                    └──────────────────────────┘
```

為什麼要拆成「三個前端」：

| 前端 | 位置 | 原因 |
| --- | --- | --- |
| 控制台（React） | Electron 視窗 | 給使用者操作 |
| 圖層（overlay） | LIVE Studio 的瀏覽器來源 | 必須是透明、無邊框、獨立縮放的網頁 |
| 音訊主機（audio-host） | 另一個可見視窗 | YouTube 必須用官方可見播放器（合規），且要有 Web Audio 才能混音與量測 |

---

## 二、模組清單（主程序）

| 檔案 | 責任 | 關鍵點 |
| --- | --- | --- |
| `electron/bootstrap.ts` | 啟動流程、單一實例、資料目錄健檢 | 崩潰重啟時保留日誌 |
| `electron/main.ts` | 視窗、IPC、音樂播放器視窗（可見、不可隱藏） | 關閉音樂視窗會提示但不破壞播放 |
| `electron/preload.ts` | `contextBridge` 白名單 API | 前端拿不到 Node |
| `electron/headless.ts` | 無視窗模式（測試／預覽），印出 `TLA_READY {url,token...}` | E2E 靠這個抓權杖 |
| `electron/selftest-cli.ts` | `app.exe --selftest [--out md] [--quiet]` | 離開碼 0/2/1 |
| `electron/adapters/tiktok-connector.ts` | 真實連線、重連、事件轉換 | 事件有唯一 id |
| `electron/adapters/tiktok-simulator.ts` | 模擬事件產生器 | 標記 `source:'simulator'` |
| `electron/services/runtime.ts` | 事件 → 指令 → 動畫／語音／音樂；`serviceStates()` 八態 | 核心，改動要小心 |
| `electron/services/server.ts` | 全部 HTTP 路由、權杖檢查、靜態檔 | 路由依 method 分區，插錯區會 TS 報錯 |
| `electron/services/animations.ts` | 動畫規則、佇列、生命週期 | `animation.lifecycle` 五階段 |
| `electron/services/audio.ts` | 音訊路由、混音、閃避（ducking） | 語音期間音樂音量降低 |
| `electron/services/tts.ts` / `tts-edge.ts` | 語音引擎選擇、佇列 | 預設 edge（免金鑰） |
| `electron/services/queue.ts` / `queue-helpers.ts` | 點歌佇列、審核、上限、冷卻 | 持久化到 `queue.json` |
| `electron/services/youtube.ts` | oEmbed 取標題、Data API 搜尋、播放控制 | 無金鑰時只支援貼網址 |
| `electron/services/overlays.ts` | 圖層清單、網址、權杖、OBS 同步 | 權杖固定（LIVE Studio 會記住網址） |
| `electron/services/watchdog.ts` | 每 5 秒巡檢：卡住的動畫、逾時語音、閃避殘留、記憶體 | 自動修復並記錄 |
| `electron/services/soak.ts` | 1／8／24 小時穩定度測試引擎 | 注入模擬事件、CPU／記憶體取樣、產報告 |
| `electron/services/selftest.ts` | 19 項自我測試的**唯一判定來源** | 見第五節 |
| `electron/services/store.ts` | 原子寫入（temp + rename）、備份、還原 | 每個檔都有備份 |
| `electron/services/settings.ts` | 設定讀寫、schema 升版、預設值 | `shared/defaults.ts` |
| `electron/services/vault.ts` | AES-256-GCM 密鑰保險箱 + DPAPI（safeStorage） | 無 DPAPI 時只存記憶體 |
| `electron/services/backup.ts` | 定期／手動備份、還原 | `backups/` |
| `electron/services/diagnostics.ts` | 一鍵診斷與修復 | 產生可分享報告 |
| `electron/services/logger.ts` | 分級日誌、輪替 | `logs/` |
| `electron/services/obs.ts` | OBS WebSocket 自動加入圖層（選用） | 不碰使用者既有來源 |
| `electron/services/retry.ts` | 退避重試 | 連線與 API 共用 |
| `electron/services/localtoken.ts` | 權杖產生與分級 | api / overlay / audio |

前端（`src/`）：`App.tsx` 版面與路由、`pages/*` 11 個頁面、`components/ui.tsx` 設計系統
（含 `StateChip` 八態膠囊）、`lib/api.ts`（帶 `x-tla-token` 的 fetch）、`lib/store.ts`（zustand）、
`audio-host.ts`（音訊主機邏輯）、`overlay/main.ts`（圖層渲染與生命週期回報）。

---

## 三、資料流（最重要的一條：送禮 → 畫面）

```
TikTok 連線（或模擬器）
   │  adapter 產生 LiveEvent { id, ts, type, source, ... }
   ▼
runtime.ingest(event)
   │ 1. 記錄到事件列表（前端 /api/events + WS）
   │ 2. 規則比對：animations.match(event) → 取得要播的動畫
   │ 3. 語音：tts.speak(文案)  → audioRouter 讓音樂閃避
   │ 4. 點歌：comment 內有 YouTube 網址／關鍵字 → queue.add
   ▼
bus / WS 廣播 ──┬─→ 控制台（即時事件、佇列、狀態）
                ├─→ 圖層（overlay）：播放動畫，回報 animation.lifecycle
                └─→ 音訊主機：播音效、播語音、播 YouTube
   ▼
watchdog 每 5 秒巡檢；store 原子寫入；logger 記錄
```

狀態（八態）由 `runtime.serviceStates()` 依**真實訊號**判定：
連線狀態、圖層客戶端數、最近一次成功／失敗時間、音訊主機回報。
每個狀態都附 `evidence` 字串，UI 直接顯示「為什麼是這個狀態」。

---

## 四、資料目錄（`%APPDATA%/TikTokLiveAssistant`；可用 `TLA_DATA_DIR` 覆寫）

| 檔案／目錄 | 內容 |
| --- | --- |
| `settings.json` | 全部設定（不含機密） |
| `secrets.bin` | 加密後的機密（AES-256-GCM，DPAPI 保護主金鑰） |
| `queue.json` | 點歌佇列 |
| `assets.json`、`assets/` | 使用者上傳素材（含本機音樂） |
| `logs/` | 分級日誌（自動輪替） |
| `backups/` | 設定與佇列備份 |
| `runtime/session.json` | TikTok 連線 session（可關閉） |
| `runtime/last-diagnostics.txt` | 上次診斷 |
| `overlay-token.txt` | 圖層固定權杖 |
| `reports/soak-*.md|json` | 穩定度測試報告 |

---

## 五、測試可信度設計（審查重點，不可退化）

| 機制 | 做法 |
| --- | --- |
| 唯一事件 id | 每個動畫／音效／語音／播放都有 id，自我測試**用 id 比對**，不看「有沒有事件」 |
| 圖層五階段生命週期 | `animation.lifecycle` 回報 `received → started → ended → cleaned`，`cleaned` 需附「自己的圖層數 = 0」 |
| 動畫真的播過 | `started` 必須在媒體載入後（影片 `canplay`／圖片 `load`／CSS 下一幀）才送出 |
| YouTube 真的播過 | 需同 `videoId` 且 `music.progress` 的播放秒數 > 0 |
| 不冒充 LIVE Studio | 證據字串明寫「此為瀏覽器引擎載入的圖層頁面，LIVE Studio 最終顯示需實機確認」 |
| 模擬標記 | 模擬事件 `source:'simulator'`、id 以 `sim-`／`soak-` 開頭，報告中一律標 `SIM_PASS` |

---

## 六、執行模式

| 模式 | 指令 | 用途 |
| --- | --- | --- |
| 開發 | `npm run dev` | 建置 + 開 Electron |
| 無視窗 | `npm run serve:headless` | 測試、遠端預覽（印出含權杖網址） |
| 自我測試 | `app.exe --selftest` | 不開 GUI，跑 19 項檢查並產報告 |
| 穩定度 | 測試中心按鈕 → `POST /api/soak/start` | 背景長跑並產報告 |

## 1.0.2 更新

目前的實作、驗證結果及未完成項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁前文保留原交接內容。
