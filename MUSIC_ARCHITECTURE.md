# 音樂架構與決策

QiGo 公開文件確認 YouTube／Spotify 可用 Vox 播放，酷狗／QQ 音樂是其他來源。文件描述已安裝播放器可由控制台開啟並自動連線，允許自訂點歌前綴、限制觀眾並擺放歌詞與佇列。公開頁未提供 Vox 控制協定、搜尋後端、可再散布授權、音訊路由 API，或可供本專案使用的歌詞授權。單憑操作說明無法證實它如何取得 YouTube Music 資料。沒有內嵌 Vox 或仿造其私有程序。 [QiGo 官網](https://qigo.tv) · [音樂指南](https://qigo.tv/guide/music) · [直播點歌](https://qigo.tv/song-requests) · [完整指南](https://qigo.tv/guide/qigo/)

| 元件 | 1.0.6 路徑 |
| --- | --- |
| Music Provider | `music-providers.ts` 統一 Pear 搜尋與本機音訊素材搜尋。兩個來源都無須 Google Cloud 金鑰，搜尋可限制為本機。 |
| Player Adapter | `music-player.ts` 封裝 Pear 的選曲、查詢、播放、暫停與音量。主程式的本機音訊則由音訊主機及既有 WebSocket 協定控制。 |
| Request Engine | `commands.ts`、`song-permissions.ts` 和 `runtime.ts` 接受 # 前綴及既有指令，走相同權限、冷卻與審核規則。 |
| Queue Manager | `queue.ts` 共用主播及觀眾的資料，保存待播與有界歷史。下播將當前曲目放回等待佇列。 |
| Audio Controller | 音樂、音效、語音分開。助手可選擇 Chromium 支援的輸出裝置。Pear 與系統語音請在 Windows 音量混音程式分別指定。 |
| Lyrics Provider | `lyrics-provider.ts` 讀取主播匯入且確認具直播顯示權的 LRC。未提供 LRC 時隱藏歌詞。 |
| Music Overlay | 既有「目前播放歌曲」與「待播歌單」網址保留，新增即時佇列、封面、歌詞及外觀選項。使用本機權杖，圖層未取得管理 API 權限。 |
| Music Watchdog | Pear 管理器監看程序及 API。播放路徑監看真正的時鐘進度，重連時可重選一次。失敗時試有限候選，再跳下一首。 |

## 來源取捨與限制

- Pear 固定官方釋出版本及 SHA256，在程式資料目錄用內附工具解壓驗證。使用該上游公開的 loopback 授權 API。沒有變更服務存取控制或廣告行為。YouTube Music 的地區、帳號與播放限制仍適用。 [Pear Desktop 原始碼](https://github.com/pear-devs/pear-desktop)
- 正式關鍵字選曲優先使用獨立播放器。既有貼網址保留官方嵌入方式；嵌入被拒絕時符合條件的備選會依序試播，耗盡後跳下一首。沒有另開播放視窗繞過限制。 [YouTube IFrame API](https://developers.google.com/youtube/iframe_api_reference)
- 本機音訊素材可搜尋並設定成備用歌單。搜尋只取曲目中繼資料，測試使用本機校準訊號驗證播放。直播公開播送和歌詞顯示均須具備適當權利。
