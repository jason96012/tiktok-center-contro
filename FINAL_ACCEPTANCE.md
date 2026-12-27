# FINAL_ACCEPTANCE.md — 最終整合驗收報告

> 驗收日期：2026-12-27 ｜ 工作分支：`arena/c2c07668-tiktok-center-contro` ｜ PR #1（開啟中，未合併，Base：`development/1.0.5`）

## 一、核心修復總覽

| 項目 | 狀態 | 主要檔案 | Commit |
| --- | --- | --- | --- |
| P0-01 動畫粒子殘留、重複 ID、重複 `cleared`、`animationCleanupTimers`、納入 `overlay/**/*.ts` 型別檢查 | **PASS（CI 通過）** | `overlay/main.ts`、`electron/services/runtime.ts`、`tsconfig.web.json`、`tests/effects-regression.test.mjs` | `8a1dc06`、`ab1d265`、`c0c5a97`、`8bf1fb9` |
| P0-02 YouTube Error 101/150 自動候選重試 + Electron 內建官方 `BrowserWindow` 備援 | **已實作未驗證（實機）** | `electron/services/runtime.ts`、`electron/main.ts` | `2cf121e`、`c6b8008` |
| P0-03 三通道獨立音訊與 `audio.duckEnabled` 預設關閉（含 UI 開關） | **PASS（單元測試）** | `shared/types.ts`、`shared/defaults.ts`、`electron/services/audio.ts`、`src/pages/Audio.tsx` | `699e8f9`、`ff38748` |
| P0-04 TTS 嚴格 FIFO 佇列（100 筆非同步順序錯亂零插隊／零重疊／零遺失） | **PASS（單元測試）** | `electron/services/tts.ts`、`tests/unit.test.mjs` | `bb41285`、`c97cbc2` |
| P1-01/02/03 音效獨立控制、無音效安全降級、OGG 匯入、VIP 與 `{nickname}` 自訂文字 | **PASS（單元測試）** | `electron/services/animations.ts`、`src/pages/Effects.tsx` | `8a1dc06`、`a112981` |
| P1 進場／送禮進階條件（粉絲條件、單個／累計鑽石門檻、連擊模式）+ UI 完整串接 | **PASS（單元測試）** | `shared/types.ts`、`electron/services/animations.ts`、`src/pages/Effects.tsx` | `0f1cd77`、`a112981` |
| P1 Windows DPAPI `master.key` 5-byte 標頭修復 | **已修復（待實機）** | `electron/services/vault.ts` | `e453677` |

## 二、自動化測試結果

- `npm run typecheck`：**PASS**（0 錯誤，含 `overlay/**/*.ts`）
- `npm run build`：**PASS**（`dist/main`、`dist/web`）
- `npm test`：**PASS**（**69 / 69**，含 2000 筆事件壓力測試、100 筆 TTS 非同步 FIFO、三通道獨立控制、粉絲／鑽石／連擊條件邊界測試）
- `npm run test:storage`：**PASS**（**7 / 7**）

## 三、誠實限制標記（`NOT_VERIFIED`）

因本沙箱為無頭 Linux（無實體音效卡、無 LIVE Studio / OBS、無真實 TikTok 開播環境），以下項目誠實標記為 **`NOT_VERIFIED`**：
- Windows 10/11 乾淨環境安裝版 EXE / 免安裝版 ZIP 實機啟動與 `safeStorage` / DPAPI 加密讀寫。
- Electron 內建 YouTube 官方網頁備援視窗之真實出聲、廣告／登入互動行為。
- Music / SFX / TTS 三通道於 TikTok LIVE Studio / OBS 之實際音訊擷取與觀眾收聽。
- 20 首跨語言真實歌曲與真實 TikTok 直播連線。

請下載最新 GitHub Actions `windows-installers`（EXE、ZIP、`SHA256SUMS.txt`）並依 `WINDOWS_ACCEPTANCE_CHECKLIST.md` 完成實機驗收。
