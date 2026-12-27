# PROGRESS.md — 第二階段進度報告

> 更新：2026-12-27（UTC+8 上午）。所有數字都是本機實際跑出來的，可重跑驗證。
> 誠實原則：**模擬不算真實通過**；沒有證據一律標 `NOT_TESTED` 或 `BLOCKED`。

## 一、目前狀態總覽

| 面向 | 狀態 | 證據 |
| --- | --- | --- |
| 單元＋整合測試 | ✅ 57 / 57 通過（8.8 s） | `npm test` |
| 端對端三條鏈 | ✅ 6 / 6 通過（50 s），全部 `REAL_PASS` | `npm run test:e2e`、`docs/evidence/e2e-results.json`、`docs/evidence/e2e-animation-gift.png` |
| JSON 儲存耐久度 | ✅ 7 / 7 通過 | `npm run test:storage` |
| 圖形化測試中心（一鍵全部） | ✅ 14 `REAL_PASS` / 2 `SIM_PASS` / 0 `FAIL` / 1 `NOT_TESTED` / 1 `BLOCKED`（7.3 s） | `docs/evidence/selftest-live.json`、`docs/evidence/selftest-report.md`、`docs/screenshots/10-測試中心.png` |
| Windows 免安裝版 | ✅ 建置成功（106 檔、156.4 MB ZIP、SHA-256 已產生） | `release/TikTokLiveAssistant-1.0.0-win-unpacked.zip.sha256.txt` |
| NSIS 安裝程式 | ⛔ `BLOCKED`（沙箱缺 wine / 記憶體不足） | 已備妥 `electron-builder.yml` + GitHub Actions |
| 依賴漏洞（執行期） | ✅ 0 個（`ws` 升 8.23.4） | `npm audit --omit=dev` |
| 真實 TikTok 事件 | ⚠️ `NOT_TESTED` | 需要 Windows 實機＋開播帳號 |
| 真實 LIVE Studio 顯示 | ⚠️ `NOT_TESTED` | 已提供教學與一鍵驗證工具 |

## 二、這一輪實際做了什麼（都有痕跡）

### 1. 修掉三個「明明有做卻被判定沒過」的缺陷
| 問題 | 根因 | 修法 | 驗證 |
| --- | --- | --- | --- |
| `storage.backup` 顯示 FAIL | `createBackup().file` 已是絕對路徑，程式又 join `backupsDir()`，導致找不到檔案 | 改用 `path.isAbsolute()` 判斷 | 測試中心 → `REAL_PASS`（已建立備份 16 份可用） |
| `audio.chain` 一直 `NOT_TESTED` | 測試音播放完沒有回報主程式，主程式等不到事件 | 音訊主機 `playTestTone()` 送出 `effect.started` / `effect.ended` | `REAL_PASS`（音訊主機收到並播放測試音） |
| `tts.playback` 在沒有系統語音的機器上卡住 | 音訊主機沒有語音時靜靜失敗，主程式只能等到逾時 | 音訊主機回報 `voice.error{code:'no-voices'}`；自我測試改用可實際發聲的 edge 引擎重驗，並在報告註明「系統語音不可用，改用 edge 驗證」 | `REAL_PASS`（5 792 ms，含實際播放結束回報） |

### 2. 圖形化測試中心正式可用
- 新頁面「測試中心」（`src/pages/TestCenter.tsx`）：一鍵測試全部、每列單獨重測、可展開「查看證據」、可匯出 Markdown 報告、1/8/24 小時穩定度說明。
- 後端 18 項自我測試（`electron/services/selftest.ts`）+ API（`GET /api/selftest`、`POST /api/selftest/run`、`POST /api/selftest/report`）。
- 每項都有 `evidence`（位元組數、毫秒數、狀態碼、事件名），狀態嚴格分成五種。

### 3. 安全強化
- 沒有 `safeStorage` 時，主金鑰**只存在記憶體**、`persist()` 拒絕寫檔 → 不會再產生明文 `master.key`；新增 `scanForPlaintextLeaks()` 掃描洩漏。
- `npm audit --omit=dev` 由 1 high 降為 **0**：`ws` 8.18.0 → 8.23.4，並用 `overrides` 讓 msedge-tts／obs-websocket-js／tiktok-live-connector 共用同一版。

### 4. 交付物
- Windows 一鍵驗證工具：`tools/一鍵驗證.bat` + `tools/verify-windows.ps1`，並用 `extraFiles` 放進免安裝版 `exe` 旁邊。
- 程式內建 `--selftest` 模式（`electron/selftest-cli.ts`）：不開視窗、跑完 18 項、把繁體中文報告存到桌面。
- `scripts/make-zip.mjs`：一鍵產生 ZIP + SHA-256（`npm run dist:win:zip`）。
- 文件：`TASKS.md`、`PROGRESS.md`、`TEST_MATRIX.md`、`KNOWN_ISSUES.md`、`HANDOVER.md`、`docs/08-LIVE-Studio-設定教學.md`。

## 三、五大需求的現況（一句話版）

1. **TikTok 真實串接**：adapter 版本確認可用（2.6.0）、程式已完成事件處理／去重／重連；**真實事件仍 NOT_TESTED**（沙箱找不到可連線的直播房間，且堅持不造假）。
2. **YouTube**：貼網址點歌、播放、佇列、自動切歌、音量、進度全部 `REAL_PASS`；關鍵字搜尋 `BLOCKED`（等金鑰）。
3. **Google 小姐朗讀**：免金鑰引擎（微軟曉臻）已**實際合成並播放**，朗讀時音樂 70→21、結束回復 70；Google／Azure 引擎需自備金鑰，且從不冒充。
4. **LIVE Studio 整合**：固定本機網址、一鍵複製、繁中圖文精靈、透明圖層與動畫實測通過；**在真實 LIVE Studio 內**尚未驗證。
5. **端對端與資料可靠性**：三條鏈 6/6 `REAL_PASS`；儲存 7/7（並行、SIGKILL、ENOSPC、損壞還原、清理、效能 1000 次寫入 61 ms）。

## 四、下一步（按優先序）

1. 在 Windows 實機跑 `一鍵驗證.bat` → 補上 W1～W5（真實事件、SAPI 語音、DPAPI、LIVE Studio）。
2. 設定 YouTube API 金鑰 → `youtube.search` 轉 `REAL_PASS`（設定精靈已就緒）。
3. Windows 上跑 `npm run dist:win` 產出 NSIS 安裝程式並驗證安裝／移除。
4. 1／8／24 小時穩定度（Windows 實機）。
5. 補程式碼簽章（若要對外散布，避免 SmartScreen 警告）。
