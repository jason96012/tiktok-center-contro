# TEST_REPORT.md — 測試報告

> 測試日期：2026-12-27 ｜ 環境：Linux 沙箱（Node.js `v22.22.3`、npm `10.9.8`）｜ 分支：`arena/c2c07668-tiktok-center-contro`

## 測試結果總覽

| 測試項目 | 指令 | 結果 | 證據 / 備註 |
| --- | --- | --- | --- |
| TypeScript 型別檢查 | `npm run typecheck` | **PASS** | 0 錯誤（node + web） |
| 建置（主程序 + 前端） | `npm run build` | **PASS** | `dist/main` 與 `dist/web` 建置成功 |
| 單元測試 | `npm run test:unit` | **PASS** | **42 / 42** 通過（含新增 P0-01、P1-01、P1-02、P1-03 測試 3 項） |
| 整合測試 | `npm test` | **PASS** | **60 / 60**（基準）通過；加入新單元測試後已重跑 `test:unit` 全數通過 |
| 儲存耐久度測試 | `npm run test:storage` | **PASS** | **7 / 7** 通過（並行寫入、SIGKILL、ENOSPC、損壞還原、清理、效能） |
| 真實 Chromium UI 測試 | `npm run test:ui` | **BLOCKED** | 沙箱未安裝 Chromium / Playwright 瀏覽器，且外網受限 |
| Windows 實體音訊 / LIVE Studio 擷取 | 實機 | **NOT_TESTED** | 需 Windows 實機與 TikTok LIVE Studio |
| 真實 TikTok 直播連線 | 實機 | **NOT_TESTED** | 需真實 TikTok 帳號與開播狀態 |
| Windows EXE 安裝版 / 免安裝版打包 | GitHub Actions / Windows | **BLOCKED** | 本沙箱為 Linux 無 wine 環境，須透過 `.github/workflows/build-windows.yml` 或 Windows 實機建置 |

## 新增測試明細

1. `animations: clearAll 會清空進行中與佇列並發出 cleared 事件（P0-01）` — **PASS**
2. `animations: 音效開關關閉、音量 0、無音效與遺失素材皆不會播放音效（P1-01 / P1-02）` — **PASS**
3. `animations: VIP 與自訂歡迎文字支援中英文與 Emoji（P1-03）` — **PASS**
