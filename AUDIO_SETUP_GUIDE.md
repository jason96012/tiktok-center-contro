# AUDIO_SETUP_GUIDE.md — 直播音訊輸出設定指引

本軟體所有聲音（留言語音朗讀、進場／送禮音效、背景音樂）皆設計為由 **音訊主機（`audio-host.html`）** 統一播放，並透過 `electron/services/audio.ts`（`AudioRouter`）進行主音量、分軌音量與語音閃避（ducking）控制。直播圖層（`overlay/view.html`）只負責畫面顯示，不播放聲音，避免回音與重複播音。

## 一、Windows 輸出裝置選擇

1. 開啟系統「設定 → 系統 → 音效 → 輸出」，確認目前使用的預設輸出裝置（例如耳機、喇叭或 VB-Cable 虛擬線）。
2. 在 **TikTok LIVE 智慧直播助手 → 音訊控制中心** 調整主音量、背景音樂、語音朗讀與特效音效音量。

## 二、TikTok LIVE Studio 串接方式

1. 在 TikTok LIVE Studio 新增「桌面音訊（Desktop Audio）」或「應用程式音訊擷取」。
2. 若希望直播觀眾只聽到本助手聲音而不混入其他電腦通知音，可選用虛擬音訊裝置（如 VB-Cable）並將助手輸出與 LIVE Studio 來源對齊。
3. 在助手點選「測試音訊輸出」，確認 LIVE Studio 音量表有實際跳動。

## 三、OBS Studio 串接方式

1. 在 OBS「來源」新增 **瀏覽器來源（Browser Source）**，貼上控制台提供的圖層網址。
2. 在 OBS「混音器」確認「桌面音訊」有接收到本助手音訊主機的聲音。
3. 開啟「測試語音朗讀」時，背景音樂會自動降到設定的閃避百分比（`duckPercent`），朗讀結束後平滑恢復。

## 四、三層驗收標準（嚴格區分）

| 驗收層級 | 說明 | 本沙箱狀態 |
| --- | --- | --- |
| 1. 本機音訊路由與邏輯 | `AudioRouter` 閃避、恢復、殘留清除、音效開關與 `soundUrl` 抑制 | **PASS**（單元測試驗證） |
| 2. 直播軟體擷取（LIVE Studio / OBS） | 需在 Windows 實機確認音量表有實際跳動 | **NOT_TESTED**（需實機） |
| 3. 直播觀眾實際聽到 | 需實際開播並以另一台裝置收聽確認 | **NOT_TESTED**（需實機） |
