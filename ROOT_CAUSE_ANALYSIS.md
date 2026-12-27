# ROOT_CAUSE_ANALYSIS.md — 根因分析與修復紀錄

> 更新日期：2026-12-27 ｜ 工作分支：`arena/c2c07668-tiktok-center-contro` ｜ 基準版本：`1.0.4`（`048e9f8`）

## P0-01：動畫觸發後不會消失 / 重複播放

| 項目 | 根因 | 修復方式 | 修改檔案 |
| --- | --- | --- | --- |
| 火花粒子殘留 | `builtinVisual()` 在 `gift-burst`、`star-shower`、`default` 直接呼叫 `stage.appendChild(sparkles())`，動畫結束只移除 `.anim-layer`，導致 `.sparkles` 永久留在畫面上 | 改為 `wrap.appendChild(sparkles())`，隨 `.anim-layer` 一同移除 | `overlay/main.ts` |
| 同 ID 動畫重複殘留 | `playAnimation()` 直接新增 `.anim-layer` 並覆寫/清除 `animationTimers`，舊 DOM 節點失去計時器而永久殘留 | 新增前移除既有 `.anim-layer[data-anim-id="..."]`，並清除對應的播放與清理計時器 | `overlay/main.ts` |
| 清除全部動畫未通知圖層 | `animations.clearAll()` 會發出 `'cleared'` 事件，但 `runtime.ts` 未監聽，前端也沒有 `animation.clear` 處理器 | `runtime.ts` 監聽 `'cleared'` 並廣播 `animation.clear`；`overlay/main.ts` 實作 `clearAllAnimations()` 清除所有計時器與 `.anim-layer, .sparkles` | `electron/services/runtime.ts`、`overlay/main.ts` |
| 送禮動畫重複觸發 | `overlay/main.ts` 的 `case 'event'` 內另有一段硬編碼送禮動畫觸發（`gift-${Date.now()}`），與後端統一派送的 `case 'animation'` 重複 | 移除前端硬編碼觸發，統一由後端規則派送 | `overlay/main.ts` |

## P1-01：進場音效無法關閉

| 項目 | 根因 | 修復方式 | 修改檔案 |
| --- | --- | --- | --- |
| 無獨立音效開關、音量為 0 仍派送音效 | `buildDispatch()` 未檢查 `soundEnabled === false` 或 `volume <= 0`，仍回傳預設內建音效 URL | 在 `AnimationRule` 新增選填 `soundEnabled?: boolean`；當 `soundEnabled === false` 或 `volume <= 0` 時一律回傳 `soundUrl: null`（向下相容舊設定） | `shared/types.ts`、`electron/services/animations.ts` |

## P1-02：自訂音效與「無音效」選項

| 項目 | 根因 | 修復方式 | 修改檔案 |
| --- | --- | --- | --- |
| 選「無音效」仍回退到預設音效 | `rule.assetId === 'none'` 時 `assets.get('none')` 回傳 `null`，程式進入 `else if (!asset)` 分支而播放預設內建音效 | 在 `AnimationRule` 新增選填 `soundAssetId?: string`；當 `soundAssetId === 'none'` 或 `assetId === 'none'` 時不播放任何音效；若指定之音效素材遺失，記錄警告並安全降級為 `null` | `shared/types.ts`、`electron/services/animations.ts` |

## P1-03：進場文字與 VIP 顯示

| 項目 | 根因 | 修復方式 | 修改檔案 |
| --- | --- | --- | --- |
| 缺少 VIP 專屬文字與自訂文字範本 | `enqueue()` 僅以固定文字顯示一般進場，無區分 VIP 或自訂範本 | 新增 `customText?: string`（支援 `{nickname}` 變數、中英文與 Emoji），並為 VIP 進場提供專屬文字 | `shared/types.ts`、`electron/services/animations.ts` |
