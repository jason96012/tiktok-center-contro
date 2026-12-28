# COVERAGE_MATRIX.md — P0/P1 需求覆蓋矩陣

| 需求 | 狀態 | 原始碼位置 | 驗證方式 | 備註 |
| --- | --- | --- | --- | --- |
| P0-01 動畫結束消失 / 無粒子殘留 / 同 ID 不殘留 / 清除全部 | **PASS（邏輯） / BLOCKED（Chromium）** | `overlay/main.ts`、`electron/services/animations.ts`、`electron/services/runtime.ts` | `npm test`（64/64）、`effects-regression.test.mjs`（需 Chromium） | 已整合 `1.0.5` `animation.remove`、`seenAnimations` 與 PR #1 `sparkles()` 修復 |
| P0-02 YouTube 點歌與候選重試 | **PASS（單元/整合） / NOT_TESTED（實機）** | `electron/services/queue.ts`、`electron/services/runtime.ts`、`src/pages/Queue.tsx` | `npm test`（含 `1.0.5` 新增 2 項點歌測試） | 已保留 `1.0.5` 的候選影片 ID 保留與 `music.error` 重試機制 |
| P0-03 統一音訊系統 / 閃避 | **PASS（邏輯） / NOT_TESTED（LIVE Studio）** | `electron/services/audio.ts`、`src/audio-host.ts` | `npm test` | 本機邏輯通過；LIVE Studio 擷取與觀眾實聽需 Windows 實機 |
| P0-04 留言語音朗讀 | **PASS（邏輯） / NOT_TESTED（Windows SAPI）** | `electron/services/tts.ts`、`electron/services/tts-edge.ts` | `npm test` | 無金鑰自動退回備援引擎 |
| P1-01 進場音效開關 / 音量 0 | **PASS（邏輯） / BLOCKED（Chromium）** | `electron/services/animations.ts`、`src/pages/Effects.tsx` | `npm test` | 由 `1.0.5` `resolveSound()` 與 `Effects.tsx` 完整串接 |
| P1-02 自訂音效 / OGG 匯入 / 無音效 | **PASS（邏輯） / BLOCKED（Chromium）** | `electron/services/assets.ts`、`electron/services/animations.ts`、`src/pages/Effects.tsx` | `npm test` | `1.0.5` 已提供前端 OGG 匯入與音效/視覺分離 |
| P1-03 進場文字 / VIP / Emoji | **PASS** | `electron/services/animations.ts`、`shared/types.ts` | `tests/unit.test.mjs` | 支援 `VIP` 專屬文字與 `customText` `{nickname}` 範本 |

> 說明：本環境未執行 c8/istanbul 覆蓋率收集，因此不以測試通過數冒充 line / branch / function coverage。
