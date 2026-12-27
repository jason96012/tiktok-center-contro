# 1.0.4 TikTok 接收修復與驗收

## 已確認的根因

鎖定的 tiktok-live-connector 2.6.0 使用 tiktok-live-proto 0.2.4。套件事件列舉為 member、chat、gift、like、follow、share、roomUser、streamEnd，斷線屬於 ControlEvent.disconnected。已核對套件匯出的列舉與事件分派。follow/share 由上游依 social 訊息的顯示類型分派。

v3 留言是 content，v1/v2 相容欄位是 comment。v3 即時人數是 total，v1/v2 是 viewerCount。totalUser 是其他統計，不作為即時觀看人數。v3 使用者帳號優先讀 displayId；禮物資訊也可放在 gift，按讚數可用 count 與 total。舊版對缺少 viewerCount 的 payload 直接讀成零，並漏掉 v3 留言。此缺陷可以重現，尚不能確認它是實機環境唯一的原因。

## 在 Windows 上追查

1. 在「系統設定」開啟「TikTok 事件診斷」，進入「即時事件」。在取得授權的房間進行唯讀觀察。
2. 等待自然進場、留言、送禮、按讚、追蹤及分享，逐項對照事件數和最後時間。沒收到觀看人數時顯示「尚未取得」。
3. 請房間授權測試者留下可辨識的普通留言，再留下已授權影片網址或 ID 的點歌指令。比對直播畫面、即時事件、佇列與音訊主機。測試 Google 語音須有可用的 Google 金鑰，並確認播放的引擎確實是 Google。
4. 在已獲授權的房間重新連線，另切換至第二個獲授權房間，檢查舊連線是否停止供應事件。記錄留言及房間人數更新結果。
5. 診斷日誌依序顯示 connector.decoded、adapter.received、bus.accepted、runtime.received、ws.sent 等階段。adapter.empty／invalid、bus.duplicate／rate-limit、runtime.blacklist 則指出被略過的位置。runtime.command 與 runtime.tts-request 代表分支被呼叫，請從佇列／音訊播放另行驗證結果。ws.sent 代表送到已連線的 UI WebSocket，須用實際畫面確認渲染。
6. 診斷只寫固定階段及事件類型，沒有原文、帳號、房間識別碼、Token 或原始 payload。排查完可關閉此設定。

音訊主機視窗關閉或渲染程序故障後會嘗試重開，最多三次。短暫斷線時保留目前歌曲，主機重連後重新發送仍在載入或播放的項目。尚未驗證 Windows 的故障恢復，也無法由使用者描述確認前一版音訊中斷的確切原因。

YouTube 保留 1.0.3 的免金鑰網址、影片 ID 及手動搜尋。可選用官方 Data API 金鑰自動搜尋。本版不啟用未獲許可的私有搜尋介面。
