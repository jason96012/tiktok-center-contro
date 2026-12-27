# TikTok LIVE 智慧直播助手 — 自動測試報告

- 執行時間：2026/12/27 上午10:19:25
- 版本：1.0.1
- 系統：linux 6.1.190+
- 總耗時：10229 ms

## 總結

| 狀態 | 數量 |
| --- | --- |
| ✅ 真實通過 | 15 |
| 🟡 模擬通過 | 2 |
| ❌ 失敗 | 0 |
| ⚪ 未驗證 | 1 |
| ⛔ 受阻 | 1 |

## 逐項結果

### ✅ 真實通過 — 設定檔原子寫入與失敗保護（資料）

寫入成功可讀回；模擬磁碟滿檔時舊資料完好

```json
{
  "wroteOnce": true,
  "readBackStep": 1,
  "faultWriteReturned": false,
  "afterFaultStep": 1
}
```

### ✅ 真實通過 — 自動備份與還原檔（資料）

已建立備份（29 份可用）

```json
{
  "file": "/home/user/tiktok-live-assistant/.preview-data/backups/tla-backup-2026-12-27T10-19-15-207Z.json",
  "bytes": 3941,
  "backups": 29
}
```

### ✅ 真實通過 — 設定檔可讀寫（資料）

設定檔正常（1.8 KB）

```json
{
  "bytes": 1805
}
```

### ✅ 真實通過 — 日誌與診斷紀錄（資料）

目前有 2 個日誌檔（38 KB），超過上限會自動輪替

```json
{
  "files": 2,
  "totalBytes": 38683
}
```

### ✅ 真實通過 — 免金鑰雲端語音（Microsoft 曉臻）（語音）

已實際合成 21024 bytes 台灣中文音檔（非 Google 官方語音）

```json
{
  "bytes": 21024,
  "ms": 288,
  "engine": "edge",
  "voice": "zh-TW-HsiaoChenNeural"
}
```

### ✅ 真實通過 — 語音佇列與優先權（語音）

語音可正常進出佇列

```json
{
  "queued": true,
  "queueLength": 1,
  "engine": "edge"
}
```

### ✅ 真實通過 — 語音實際播放（音訊主機）（語音）

音訊主機已解碼並播放語音、回報播放結束（系統語音不可用（no-voices），改用 edge 引擎驗證播放）

```json
{
  "engine": "edge",
  "bytes": 32832,
  "fallback": "系統語音不可用（no-voices），改用 edge 引擎驗證播放"
}
```

### ✅ 真實通過 — 音訊混音鏈（音效／閃避）（語音）

音訊主機完整播放這次測試音（開始 → 結束），混音鏈正常

```json
{
  "probeId": "tone-my5p4xt9"
}
```

### ✅ 真實通過 — 貼網址點歌（不用金鑰）（點歌）

已向 YouTube 取得影片資訊：Big Buck Bunny 60fps 4K - Official Blend

```json
{
  "title": "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film",
  "durationSec": 0,
  "videoId": "aqz-KE-bpKQ"
}
```

### ⛔ 受阻 — 關鍵字搜尋（需 YouTube 金鑰）（點歌）

尚未設定 YouTube Data API 金鑰，因此只能貼網址點歌

**下一步**：到「系統設定 → YouTube」按「取得免費金鑰」的 5 步教學，貼上金鑰後再測

### ✅ 真實通過 — YouTube 實際播放（點歌）

官方播放器已開始播放且播放時間確實前進（未繞過廣告或限制）

```json
{
  "videoId": "aqz-KE-bpKQ",
  "positionSec": 1
}
```

### ✅ 真實通過 — 本機音樂（合規的背景音樂）（點歌）

已用本機檔案實際播放（enter-chime）：不需要 YouTube，也沒有播放器規範問題

```json
{
  "assetId": "asset-my4oosdg-f519ad",
  "mime": "audio/wav",
  "bytes": 132344
}
```

### 🟡 模擬通過 — TikTok 直播連線（核心）

目前使用「模擬直播模式」，所有事件都是系統產生的，不代表真實 TikTok 連線成功

```json
{
  "adapter": "simulator"
}
```

**下一步**：要驗證真實連線，請在「系統設定 → TikTok」切換為「真實連線」並輸入帳號

### ✅ 真實通過 — 動畫規則與音效素材（動畫）

4 條規則可用、4 個音效素材已就緒

```json
{
  "rules": 4,
  "soundAssets": 4,
  "hasSound": true
}
```

### ✅ 真實通過 — 本機圖層網址（LIVE Studio 用）（圖層）

固定的本機圖層網址可載入，且頁面含圖層舞台與程式（重啟後網址不變）

```json
{
  "http": 200,
  "bytes": 867,
  "hasStage": true,
  "hasScript": true,
  "url": "http://127.0.0.1:17777/overlay/view.html?t=***&type=entry"
}
```

### ✅ 真實通過 — 圖層實際連線與渲染（圖層）

圖層回報完整生命週期：收到 → 開始播放 → 正常結束 → 清理完成（殘留 0）

```json
{
  "probeId": "selftest-render-my5p4zxk",
  "stages": [
    "received",
    "started",
    "ended",
    "cleaned"
  ],
  "overlayClients": 1,
  "how": "client-confirmed",
  "ownLayersAfter": 0,
  "otherLayersOnStage": 1,
  "note": "這是真實瀏覽器引擎載入的圖層頁面；LIVE Studio 內的最終顯示仍需 Windows 實機確認"
}
```

### ✅ 真實通過 — 權杖分級（圖層不能操作管理功能）（安全）

圖層權杖已被拒絕呼叫管理 API

```json
{
  "status": 401
}
```

### ⚪ 未驗證 — 金鑰加密儲存（Windows DPAPI）（安全）

此環境沒有系統憑證保護機制（非 Windows），金鑰只存在記憶體、不會寫入明文

**下一步**：在 Windows 上執行時會自動使用 DPAPI；此項需在 Windows 實機驗證

### 🟡 模擬通過 — 網路斷線處理（故障注入）（穩定度）

以無效位址模擬斷線：請求失敗被安全接住，程式與設定仍正常（這是模擬，不是真的拔網路線）

```json
{
  "graceful": true,
  "stillAlive": true
}
```

**下一步**：實機斷網測試請在 Windows 上拔掉網路線後觀察狀態列

---

本報告由程式實際執行後產生，狀態依定義嚴格區分：REAL_PASS 代表真實服務已驗證，SIM_PASS 代表只有模擬或故障注入，NOT_TESTED／BLOCKED 代表此環境無法驗證。