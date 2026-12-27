# HANDOVER.md — 技術交接文件

> 版本 1.0.1（第三階段完成）。閱讀順序：本文件 → `TASKS.md`（做了什麼）→ `TEST_MATRIX.md`（怎麼驗的）→ `KNOWN_ISSUES.md`（還缺什麼）。

## 1. 這是什麼

Windows 桌面程式（Electron + React + TypeScript），把 TikTok LIVE 的留言／進場／送禮事件，轉成
①圖層動畫（給 LIVE Studio 用）②語音朗讀 ③YouTube 點歌播放。
**全部在本機執行**，只連三個成熟服務：TikTok（唯讀事件）、YouTube（官方播放器）、微軟 Edge 朗讀（免金鑰）。
使用者不需要架伺服器、不需要終端機、不需要買金幣。

## 2. 目錄與職責

```
shared/            共用型別與預設值（前後端共用，勿放 node 專屬程式碼）
electron/
  main.ts          桌面版入口：主視窗、系統匣、音訊主機隱藏視窗、單一實例、--selftest 分流
  headless.ts      無頭入口（測試／瀏覽器預覽用，正式使用者不會看到）
  selftest-cli.ts  一鍵驗證模式（--selftest），跑完 18 項並輸出繁中報告
  bootstrap.ts     共用啟動流程（Electron 與無頭共用，保證行為一致）
  testkit.ts       測試用匯出（僅測試呼叫）
  adapters/        tiktok-connector（真實）、tiktok-simulator（模擬）、tiktok-types
  services/
    server.ts      本機 HTTP + WebSocket，權杖分級、API、事件等待器
    selftest.ts    19 項自我測試（判定唯一來源；含 probeId 生命週期驗證）
    soak.ts        長時間穩定度測試引擎（1/8/24h，模擬事件隔離、自動報告）
    selftest-types.ts 狀態與報告型別
    runtime.ts     事件總管：事件 → 指令 → 動畫／語音／點歌 → 廣播；含八態服務判定 serviceStates()
    tts.ts / tts-edge.ts  語音引擎與備援鏈
    youtube.ts     oEmbed 查詢、搜尋、佇列整合
    animations.ts  規則比對、佇列、音效、素材
    store.ts       原子寫入 JSON + 故障注入
    vault.ts       金鑰儲存（DPAPI；無 DPAPI 時只留記憶體）
    localtoken.ts  固定圖層權杖
    diagnostics.ts 診斷與修復
    watchdog.ts    長時運作看門狗
src/               控制台 UI（React + Tailwind，14 個頁面，含 TestCenter.tsx）
overlay/main.ts    圖層頁面（透明背景、六種類型）
audio-host.html + src/audio-host.ts  音訊主機（播放語音／音樂／音效、回報事件）
tests/             unit/integration（57）、e2e（6）、storage（7）、soak
tools/             一鍵驗證.bat + verify-windows.ps1（給使用者雙擊）
docs/              使用者文件、測試報告、證據、截圖、LIVE Studio 教學
scripts/           build-main / build-tests / dev / headless / make-zip / make-icon
```

## 3. 開發環境（3 個指令）

```bash
npm ci
npm run build      # build:main（esbuild）+ build:web（vite）
npm start          # 桌面版（需要 GUI；沙箱沒有）
```

沒有 GUI 時用無頭模式（工程用，不是給使用者）：

```bash
node scripts/build-main.mjs
TLA_PREVIEW=1 TLA_DATA_DIR=$PWD/.preview-data TLA_PORT=17777 node dist/main/headless.js
# 標準輸出會印出 TLA_READY { url, port, overlayUrl, audioUrl }，權杖在 URL 裡
```

## 4. 測試與證據

| 指令 | 內容 | 目前結果 |
| --- | --- | --- |
| `npm test` | 單元＋整合 | 57 / 57 |
| `npm run test:storage` | JSON 耐久度（並行、SIGKILL、ENOSPC、損壞、清理、效能） | 7 / 7 |
| `npm run test:e2e` | 三條端對端鏈 + 權杖分級 + 固定網址 | 6 / 6，全部 `REAL_PASS` |
| 瀏覽器開「測試中心」→ 一鍵測試全部 | 19 項自我測試 | 15 REAL / 2 SIM / 0 FAIL / 1 NOT_TESTED / 1 BLOCKED |
| 測試中心 → 穩定度（1/8/24h） | 真的背景工作，產報告 | 短跑機制驗證通過（見 `docs/evidence/soak-smoke.md`） |

證據位置：`docs/evidence/`（`selftest-live.json`、`selftest-report.md`、`e2e-results.json`、`e2e-animation-gift.png`、`recon-*.txt`、`tiktok-probe.txt`）、`docs/screenshots/`。

**重跑自我測試的三步驟**（本機無 GUI 也能跑）：
1. `node scripts/build-main.mjs && npx vite build`
2. 啟動 headless，取得 `TLA_READY` 的 api 權杖與 audio／overlay 網址
3. 用瀏覽器（Playwright）開 `audio-host.html?t=…` 與 `overlay/view.html?t=…`，再 `GET /api/selftest`（帶 `x-tla-token`）

> 為什麼一定要開音訊主機與圖層？因為 `tts.playback`、`audio.chain`、`overlay.render` 必須有真實客戶端回應才算 `REAL_PASS`；沒開就只能是 `NOT_TESTED`。

## 5. 安全模型（改動前必讀）

- **權杖三級**：`api`（控制台，可操作全部）、`overlay`（固定不變，只能載入圖層與素材）、`audio`（每次啟動更換，只能載入音訊主機並回報事件）。圖層權杖呼叫 `/api/*` 一律 401。
- **不寫明文金鑰**：`vault.ts` 若沒有 `safeStorage`，主金鑰只留記憶體、`persist()` 直接返回；另提供 `scanForPlaintextLeaks()`。
- **外部網址**：`app:open-external` 只允許 `http(s)`；素材路徑一律 `isInsideRoot()` 檢查。
- **輸入淨化**：暱稱、留言、指令都有長度與控制字元過濾（`sanitize*`）。
- **不繞過平台限制**：YouTube 用官方 iframe；TikTok 只讀事件；不送禮、不買幣。

## 6. 關鍵設計決策（為什麼這樣做）

| 決策 | 理由 | 備註 |
| --- | --- | --- |
| JSON + 原子寫入 + 輪替備份（不用 SQLite） | 單機、免安裝資料庫、使用者可直接看／搬檔案；已用 7 項耐久度測試證明可用 | 事件量成長再看 SQLite |
| 音訊主機獨立視窗 | 主視窗關掉、縮到系統匣也要能繼續播音 | 關閉主視窗不等於關程式 |
| 語音備援鏈 edge → windows → webspeech | 沒有 Google／Azure 金鑰也能實際發聲 | UI 一定標示實際引擎，不冒充 Google |
| 自我測試判定集中在 `selftest.ts` | UI、CLI、API 三方結果一致 | 每項都回傳 `evidence` |
| 固定圖層權杖 | LIVE Studio 記住的網址不會因為重啟失效 | `TLA_ROTATE_OVERLAY_TOKEN=1` 可手動輪替 |
| `--selftest` 走 HTTP API 而非直接呼叫服務 | 與 UI 完全相同的路徑，避免「測試過了實機沒過」 | 失敗會 exit code 2 |
| YouTube 播放器必須可見（≥320×180、保留控制列） | 官方規範；不得用隱藏播放器提供純背景音訊 | 需要純背景音樂請用「本機音樂」 |
| 自我測試一律帶 probeId 比對事件 | 避免其他動畫／音效／播放事件被誤判成通過 | 圖層需回報 received→started→ended→cleaned |
| 服務狀態用八態而非開關 | 開關只代表「有開」，不代表「真的能用」 | 每態都有 evidence 字串 |

## 7. 打包

```bash
npm run dist:win:zip   # win-unpacked + ZIP + SHA-256（release/）
npm run dist:win       # NSIS 安裝程式（需 Windows；沙箱 BLOCKED）
```

- 產物一定要整包（`resources/`、dll、`一鍵驗證.bat` 都必要），**不能只給 exe**。
- 未簽章 → SmartScreen 會提示，文件已說明按「仍要執行」；**不要求關閉防毒**。
- ZIP 156 MB，不進版本庫；`release/*.sha256.txt` 記錄校驗值與重建方式。

## 8. 接手後第一件事（按順序）

1. 在 Windows 實機：解壓 → 雙擊 `一鍵驗證.bat` → 看報告中的 `NOT_TESTED` 項目是否轉為 `REAL_PASS`。
2. 開一次 LIVE Studio，照 `docs/08-LIVE-Studio-設定教學.md` 加「瀏覽器來源」，確認透明背景與動畫。
3. 有開播帳號時，測真實留言／進場／送禮與斷線重連。
4. 需要關鍵字搜尋時，在「系統設定」填 YouTube Data API 金鑰。
5. Windows 上跑 `npm run dist:win` 產出安裝程式，並在乾淨機器測安裝／移除。

## 9. 已知坑（別重踩）

- `ALL_CHECKS` 的項目一律要 `async () => …`，回傳同步值會被 TS 擋（TS2739）。
- `createBackup().file` 是**絕對路徑**，不要再 join `backupsDir()`。
- 音訊主機若沒 `send('voice.started')`／`effect.started`，對應測試永遠 `NOT_TESTED`。
- 沙箱（本環境）不能跑 Electron GUI、不能跑 1/8/24 小時 soak、不能產 NSIS、沒有 Windows 語音與 DPAPI → 這些一律標 `BLOCKED`／`NOT_TESTED`，不要造假。
- `/tmp` 是 tmpfs（吃記憶體），大型建置請輸出到 `/var/tmp` 或磁碟路徑，否則會被 OOM Kill。
- e2e／headless 測試請用明確埠（20000–39999），`TLA_PORT=0` 不會回報真實埠。
- 圖層動畫的驗證事件是 `animation.lifecycle`（帶 id 與 stage）；只回報 `animation.ended` 不足以證明播放過。
- 音訊主機的音效／語音事件都帶 id，自我測試靠 id 比對；新增事件請維持帶 id 的慣例。
- 大型建置不要輸出到 `/tmp`（tmpfs 吃記憶體會 OOM），用 `/var/tmp` 或磁碟路徑。

## 1.0.2 更新

本版本的修改、回歸結果與待驗收項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁其餘內容為上一版交接紀錄。
