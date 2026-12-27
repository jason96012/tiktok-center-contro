# INTEGRATION_REPORT.md — `development/1.0.5` 與 PR #1 版本整合報告

> 整合日期：2026-12-27 ｜ 工作分支：`arena/c2c07668-tiktok-center-contro`（未推送、未合併 PR）

## 版本關係

- 基準 `development/1.0.4`：`048e9f8`
- PR #1（本分支既有提交）：`8a1dc06`
- 上游 `development/1.0.5`：`8b8df8a`（含 `0210f3c`、`d4d591f`、`8b8df8a`）

## 衝突解決原則

完整保留 `development/1.0.5` 的架構與既有功能（音效獨立設定、OGG 匯入、播放器確認回報、佇列候選保留），並保留 PR #1 的有效修復：

| 檔案 | 處理方式 |
| --- | --- |
| `shared/types.ts` | 保留 `1.0.5` 的 `soundAsset?: string`，併入 PR #1 的 `customText?: string` |
| `electron/services/animations.ts` | 保留 `1.0.5` 的 `profile()`、`resolveSound()`、`randomUUID()`、`test`、`visible`，併入 PR #1 的 VIP 專屬文字與 `customText` `{nickname}` 範本替換 |
| `overlay/main.ts` | 保留 `1.0.5` 的 `animation.remove`、`animation.clear`（`{ ids, testOnly }`）、`seenAnimations`、`animationLayers`，並保留 PR #1 的 `wrap.appendChild(sparkles())` 粒子清理修復 |
| `tests/unit.test.mjs` | 保留 `1.0.5` 的 2 個點歌佇列測試，並保留 PR #1 的 `clearAll` 與 VIP/自訂文字測試 |

## 驗證結果

- `npm run typecheck`：**PASS**（0 錯誤）
- `npm run build`：**PASS**（`dist/main`、`dist/web`）
- `npm test`：**PASS**（**64 / 64**）
- `npm run test:storage`：**PASS**（**7 / 7**）
- `node --test tests/effects-regression.test.mjs`：**BLOCKED**（沙箱未安裝 Playwright Chromium 執行檔）
