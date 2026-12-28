# 接手稽核與剩餘任務

工作分支 `arena/c2c07668-tiktok-center-contro`。接手基準 `a45d76b980145ee9ff263de4f612f62daef48c4b`，對應仍開啟的 PR #1。

## 驗收狀態

- `REAL_PASS` 表示已觀測到指定實際行為。
- `SIM_PASS` 表示自動測試使用模擬服務、事件或回報。
- `FAIL` 表示已執行但不符合預期。
- `NOT_IMPLEMENTED` 表示功能仍缺實作。
- `NOT_VERIFIED` 表示程式路徑已有實作，需要執行指定驗收。
- `BLOCKED` 表示驗收欠缺明確的環境或授權。

| 功能 | 狀態 | 證據或剩餘工作 |
| --- | --- | --- |
| Pear 固定版本下載 | REAL_PASS | GitHub v3.12.1 資產實際下載 133,031,340 bytes，SHA256 與官方發行資產 digest 一致。 |
| Pear 隨包解壓與安裝快取 | NOT_VERIFIED | Windows x64 內附 7za，下載串流比對固定雜湊，檢查封裝路徑，在暫存目錄解壓並核對快取清單。待驗證 Windows 實際解壓、快取修復與重用。 |
| Pear 授權、啟動與異常修復 | NOT_VERIFIED | 專用設定目錄、loopback JWT、API 連線等待與修復路由已接線。Windows 實機需確認實際設定路徑、首次啟動和斷線恢復。 |
| 主播與觀眾搜尋、選播、切換及拖曳 | NOT_VERIFIED | 共用 Pear 搜尋解析及主佇列。Pear 的選曲、進度與和舊播放器交接需以實機驗證。 |
| 觀眾佇列規則與審核 | NOT_VERIFIED | 正式觀眾路徑採用點歌權限設定中的排程、限制、送禮優先與審核規則。實際 TikTok 身分仍需實機測試。 |
| 進階觀眾權限動作 | NOT_VERIFIED | `priority`、`insert_now`、`remove_other`、撤銷與查詢各有正式執行分支。需驗證自訂別名與多角色實際操作。 |
| 三通道、動畫與 TTS | NOT_VERIFIED | 增加通道開關／靜音與序列化語音派送。實際聲音捕捉和直播應用程式輸出需 Windows、OBS 與 TikTok LIVE Studio。 |
| 簽章更新與差分 | BLOCKED | 簽章 NSIS 路徑已接入 electron-updater。兩個有效簽章版本、Windows 實機和可用更新來源為實際下載／安裝／差分驗收必要條件。 |
| TikTok 正式直播 | BLOCKED | 需具備直播資格的測試帳號及有真實角色／送禮的測試場。 |
| Windows DPAPI | NOT_VERIFIED | 自測區分 Windows Electron 與其他環境。需用 Windows 實際寫入並重啟驗證。 |

[Windows 實機驗收操作指南](WINDOWS_ACCEPTANCE_CHECKLIST.md)

## 1.0.6 續接

- 主播旅程與 QiGo 公開資料研究已納入此版。參見 [驗收](FINAL_ACCEPTANCE.md) 與 [差距](FEATURE_GAP_ANALYSIS.md)。
- 需由具備測試帳號且有授權音源的 Windows 10／11 實機驗證真實 TikTok 發送端、授權串流歌曲、外接音訊、三通道同時擷取、睡眠／喚醒及完整 8 小時。
- 已簽章安裝與實際差分更新需提供受信任簽章及隔離更新來源。Windows Runner 產物不作正式發行。
- Vox 或其他服務可在取得官方公開控制介面與可使用的授權後評估。
