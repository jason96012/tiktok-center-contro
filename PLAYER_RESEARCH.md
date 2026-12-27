# PLAYER_RESEARCH.md — YouTube 點歌播放器架構與合規研究

> 更新日期：2026-12-27 ｜ 分支：`arena/c2c07668-tiktok-center-contro` ｜ 基準 Commit：`2cf121e`

## 一、核心問題

實機測試回報：YouTube 搜尋與加入歌單皆成功，但部分官方 MV（如 *關喆 Grady－想你的夜（未眠版）*）於 IFrame 嵌入播放時觸發 **YouTube Error 150**（影片擁有者禁止嵌入播放）。

## 二、方案比較與合規評估

| 方案 | 免 API Key | 免安裝外部程式 | 合規性 | 錯誤 101/150 處理能力 | 結論 |
| --- | --- | --- | --- | --- | --- |
| **1. YouTube IFrame API + 自動搜尋可嵌入候選** | 是 | 是（Electron 內建） | 高（官方 API） | 自動重試同歌名/歌手之其他候選（上限 4 筆） | **採用（主力）** |
| **2. 官方 YouTube 網頁播放備援（`https://www.youtube.com/watch?v=<id>`）** | 是 | 是 | 高（遵守平台限制與互動要求） | 無可嵌入版本時保留歌曲並提供官方連結與手動切換 | **採用（備援）** |
| **3. 下載音訊 / 擷取受限串流（如 yt-dlp）** | 是 | 需打包外部執行檔 | 低（違反平台條款／有版權風險） | 可繞過嵌入限制 | **禁止採用** |
| **4. 隱藏式 1×1 播放器背景播放** | 是 | 是 | 低（違反 YouTube IFrame 可見性規範） | 同 IFrame | **禁止採用** |

## 三、最終選型與既有架構整合

本專案（`1.0.5` + PR #1）採用 **方案 1（主力）+ 方案 2（合規備援）**：
1. 優先以 YouTube 官方 IFrame 播放器播放指定歌曲（`audio-host.html`，可見尺寸 ≥ 320×180，保留控制列）。
2. 若回報 **Error 101 / 150**，主程序（`electron/services/runtime.ts`）自動依序嘗試 `current.alternatives`（最多 4 筆，避開 `triedCandidates`、檢查長度上限與黑名單）。
3. 若所有候選皆無法嵌入，**不再直接跳歌**：保留目前歌曲（`status: 'paused'`），透過 `errorDetail` 與通知提供官方 `https://www.youtube.com/watch?v=<videoId>` 連結，由使用者決定於官方網頁播放或按「下一首」切換。
4. 完整保留 Electron `sandbox`、`contextIsolation` 與 CSP，不引入額外外部依賴或 API Key 要求。

## 四、限制說明

- **真實音訊輸出**：需於 Windows 實機搭配 TikTok LIVE Studio / OBS 音訊擷取確認（見 `AUDIO_SETUP_GUIDE.md`）。
- **外部專案參考**：本沙箱外網僅開放 `github.com` / `registry.npmjs.org` / `pypi.org`，未能直接抓取 `docs.nightbot.tv` 與 `docs.streamelements.com` 網頁內容；上述比較係依據 YouTube 官方規範與本專案現有程式碼實作整理。
