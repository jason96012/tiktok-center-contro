# 發行包體積最佳化報告（SIZE_OPTIMIZATION_REPORT.md）

- **分支**：`arena/c2c07668-tiktok-center-contro`
- **日期**：2026-12-27

## 一、548 MB 發行包組成分析

| 組成項目 | 說明 | 對一般更新的影響 |
| --- | --- | --- |
| 主程式 Electron 執行環境 | 主程式必備 Chromium + Node runtime | 隨主程式版本更新（NSIS blockmap 差分更新） |
| 主程式 JS/HTML/CSS 與預設素材 | `dist/main`、`dist/web`、`resources/default-assets` | 體積小（< 5 MB） |
| **Pear Desktop 完整解壓目錄** | 第二套完整 Electron + Chromium + YouTube Music 執行檔（先前於 `electron-builder.yml` 列入 `extraResources`） | **造成體積暴增與每次更新重複下載的主因** |

## 二、已實施之最佳化措施

1. **將 Pear Desktop 自 `electron-builder.yml` `extraResources` 分離**：
   - 主程式安裝檔與一般更新包不再重複打包 `resources/pear-desktop`。
   - 未變更的 Pear Desktop 在主程式小幅更新時，**額外下載量為 0 MB**。
2. **保留獨立播放器管理架構（`electron/services/pear-manager.ts`）**：
   - 支援自動尋找本機／快取目錄的 Pear Desktop `v3.12.1`（MIT 授權）並自動啟動與健康檢查。
   - 更新主程式時保留使用者快取的播放器元件與所有設定資料。

## 三、體積目標與實測狀態

| 指標 | 目標 | 實測狀態 |
| --- | --- | --- |
| 輕量線上安裝程式（Bootstrapper） | < 5 MB | 尚未導入獨立 Bootstrapper（`NOT_IMPLEMENTED`） |
| 主程式 NSIS 安裝檔（移除內嵌 Pear Desktop 後） | < 100 MB | 待最新 Windows CI 建置完成後實測填入（`PENDING_CI`） |
| 一般小幅更新（blockmap 差分） | < 10 MB | 待兩組已簽章版本實測（`NOT_VERIFIED`） |
| 未變更 Pear Desktop 額外下載量 | 0 MB | **架構上已達成（0 MB）**，因已自 `extraResources` 分離 |
