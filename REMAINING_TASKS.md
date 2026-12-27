# 剩餘任務與驗證狀態清單（REMAINING_TASKS.md）

- **分支**：`arena/c2c07668-tiktok-center-contro`
- **Pull Request**：PR #1（`OPEN`，未合併，未發布正式 Release）
- **更新日期**：2026-12-27

## 一、已完成並通過自動化測試（`SIM_PASS`）

1. 既有核心修復：P0-01 動畫自動清理、P0-04 TTS 嚴格 FIFO（`seq`）、P1-01/02/03 音效與進場文字、三通道獨立音量與 `duckEnabled` 預設關閉、DPAPI header slice 修正。
2. Pear Desktop 整合：`PearPlayerAdapter`（loopback-only + Bearer Token）、`PearProcessManager`（持久化快取目錄 `dataRoot()/pear-desktop`、自動下載與 SHA-256 計算、`.nsis.7z` 解壓縮呼叫、雙向播放器互斥切換、免 API Key 關鍵字搜尋）。
3. 點歌權限與規則系統：`shared/song-permissions.ts`、`electron/services/song-permissions.ts`、`src/pages/SongPermissions.tsx`、權杖保護 API `/api/song-permissions*`、`runtime.ts` 指令攔截與送禮解鎖、投票綁定 `songId`、1,000 筆混合事件壓力測試。
4. 共用免金鑰搜尋 API：`POST /api/music/search`（優先呼叫 Pear Desktop，備援 YouTube API）。
5. 線上自動更新框架：`electron/services/updater.ts`（GitHub Releases `jason96012/tiktok-center-contro`、禁止降版、直播安全鎖）、`src/pages/Updates.tsx`、`/api/updater*` API、`.github/workflows/release-windows.yml`（Draft Release only）。
5. 發行包瘦身：自 `electron-builder.yml` `extraResources` 移除內嵌 Pear Desktop，主程式更新時未變更播放器下載量為 0 MB。
6. 健康檢查修復：`runtime.ts` 納入 `pearManager.status()`，側邊欄更名為「音樂播放器」。
7. **自動化測試基線**：`npm run typecheck` PASS、`npm run build` PASS、`npm test` **73/73 PASS**。

## 二、尚未實作（`NOT_IMPLEMENTED`）

1. 主播後台快速點歌 UI 完整整合（封面、歌手、長度、立即播放、下一首、拖曳排序）。
2. 免安裝 7-Zip 的純內建/隨包 `.nsis.7z` 解壓器與預先固定之官方可信 SHA-256 常數比對。
3. `electron-updater` 實際下載／安裝／差分更新呼叫整合（目前 `updater.ts` 完成公開 Releases 查詢、版本比對、通道與直播安全鎖）。
4. 播放器點擊異常狀態時顯示原因與一鍵修復面板。
5. 內建自動測試工具（`selftest.ts`）新增 Pear Desktop 正式路徑檢查項目。

## 三、尚需 Windows 實機／外部環境驗證（`NOT_VERIFIED`）

1. 全新 Windows 10/11 環境自動下載啟動 Pear Desktop 與「點歌 想你的夜」／「!sr 周杰倫 晴天」端到端播放。
2. 連續 20 首歌播放與 Error 101/150 受限曲目實測。
3. TikTok LIVE Studio／OBS 三通道音訊同時輸出品質。
4. 真實 TikTok 直播間連線、觀眾身分欄位與真實送禮解鎖。
5. 正式 Windows EV/OV 程式碼簽章憑證取得與簽章驗證（`codeSigningConfigured: false`）。
6. 兩組測試版本實機自動升級、blockmap 差分下載量與瘦身後安裝檔實測大小。
7. Windows DPAPI `safeStorage` 執行期加解密驗證。
