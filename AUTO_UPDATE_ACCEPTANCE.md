# 線上自動更新驗收報告（AUTO_UPDATE_ACCEPTANCE.md）

- **分支**：`arena/c2c07668-tiktok-center-contro`
- **日期**：2026-12-27
- **更新來源**：GitHub Releases（`jason96012/tiktok-center-contro`）

## 一、已完成與驗證項目

| 項目 | 狀態 | 說明 |
| --- | --- | --- |
| `electron-builder.yml` 更新來源指向 GitHub Releases（Draft） | **PASS** | `provider: github`、`owner: jason96012`、`repo: tiktok-center-contro`、`releaseType: draft` |
| `electron/services/updater.ts` 更新管理器 | **PASS** | 僅信任官方 Repo、支援 `stable`/`beta` 通道、預設 30 分鐘定期檢查 |
| 禁止未授權降版（`compareSemver`） | **PASS** | 新版本低於或等於目前版本時維持 `up_to_date` |
| 直播期間禁止強制重新啟動（`setLiveGuard`） | **PASS** | 直播／音樂／動畫／TTS 期間回傳拒絕原因 |
| 禁止打包 GitHub Token／簽章憑證至客戶端 | **PASS** | 僅於客戶端查詢公開 Releases API |
| GitHub Actions Draft Release Workflow | **PASS** | `.github/workflows/release-windows.yml` 僅於 `v*` Tag 或手動觸發，測試失敗不得發布，僅建立 Draft Release |

## 二、阻礙與尚未實機驗證項目（`NOT_VERIFIED`）

- **正式 Windows 程式碼簽章憑證**：目前無 EV/OV 簽章憑證（`codeSigningConfigured: false`），正式公開發布前需補齊簽章憑證。
- **尚未完成的實機／雙版本測試**：兩組測試版本實機自動升級、blockmap 差分下載實際位元組量、斷線續傳、損毀檔案拒絕安裝、磁碟空間不足與更新後設定保留確認皆標記為 **`NOT_VERIFIED`**。
- **前端介面串接**：`設定 → 軟體更新` 頁面尚未串接至 `src/App.tsx`。
