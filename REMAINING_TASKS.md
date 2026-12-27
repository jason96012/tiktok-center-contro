# REMAINING_TASKS.md — 剩餘任務與實作／驗證狀態

> 更新日期：2026-12-27 ｜ 工作分支：`arena/c2c07668-tiktok-center-contro`

## 狀態圖例
- **單元測試通過**：已於本沙箱透過 `npm test` 實際驗證通過。
- **CI 通過**：已於 GitHub Actions 通過。
- **已實作未驗證**：程式碼已完成並通過型別檢查／建置，但需 Windows 實機或真實音效卡驗證。
- **未實作**：尚未完成程式碼實作。

## 任務總表

| # | 任務 | 狀態 | 說明 / 證據 |
| --- | --- | --- | --- |
| 1 | P0-01 動畫殘留、重複 ID、`clearAll`、Chromium 100 次回歸 | **CI 通過** | `overlay/main.ts`、`electron/services/runtime.ts`、`tests/effects-regression.test.mjs` |
| 2 | P1-01/02/03 音效開關、無音效、OGG 匯入、VIP/自訂文字 | **單元測試通過** | `electron/services/animations.ts`、`src/pages/Effects.tsx`、`tests/unit.test.mjs` |
| 3 | P1 Windows DPAPI `master.key` 5-byte 標頭修復 | **單元測試通過（待實機）** | `electron/services/vault.ts`（Commit `e453677`） |
| 4 | YouTube Error 101/150 自動候選重試與內建官方 `BrowserWindow` 備援 | **已實作未驗證** | `electron/services/runtime.ts`、`electron/main.ts`（Commit `2cf121e`、`c6b8008`） |
| 5 | TTS 嚴格 FIFO 佇列（100 筆混合事件零插隊） | **單元測試通過** | `electron/services/tts.ts`（Commit `bb41285`） |
| 6 | Audio Ducking 預設關閉 + UI 開關串接 | **單元測試通過** | `shared/types.ts`、`shared/defaults.ts`、`electron/services/audio.ts`、`src/pages/Audio.tsx` |
| 7 | 三條通道獨立靜音 / Windows 實機同時播放 | **已實作未驗證** | 需 Windows 實機搭配 LIVE Studio / OBS 音訊擷取確認 |
| 8 | TTS 非同步合成順序錯亂端到端播放驗證 | **單元測試通過** | `tests/unit.test.mjs`（100 筆零插隊、零重疊、零重複、零遺失） |
| 9 | 免 API Key 關鍵字自動點歌實機穩定性驗證 | **已實作未驗證** | 需於具備外網 YouTube 之 Windows 實機驗證 |
| 10 | Windows 安裝版 EXE / 免安裝版 ZIP / SHA256SUMS.txt | **CI 通過** | 透過 `.github/workflows/build-windows.yml` 產出並校驗 |
