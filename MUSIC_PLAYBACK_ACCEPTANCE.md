# MUSIC_PLAYBACK_ACCEPTANCE.md — 音樂播放驗收紀錄

> 更新日期：2026-12-27 ｜ 環境：Linux 無頭沙箱（無實體音效卡、無 LIVE Studio、無外網 YouTube 播放環境）

## 一、自動化邏輯驗收（PASS）

| 測試項目 | 位置 | 結果 |
| --- | --- | --- |
| 載入階段不誤標播放；Error 150 自動切換候選；舊 `requestId` 回報不跳歌 | `tests/unit.test.mjs` | **PASS** |
| 不同本機素材不共用同一影片 ID | `tests/unit.test.mjs` | **PASS** |
| Error 101/150 無可嵌入備選時保留歌曲並提供官方網頁播放備援 | `tests/unit.test.mjs` | **PASS** |
| 貼網址點歌 / 無效網址攔截 / 免金鑰手動模式 | `tests/integration.test.mjs` | **PASS** |
| 音訊閃避（ducking）與 Watchdog 殘留清除 | `tests/unit.test.mjs` | **PASS** |

## 二、真實 20 首歌曲與實機音訊輸出驗收（NOT_VERIFIED）

以下項目受限於無頭 Linux 沙箱（無實體音效卡、無 Windows LIVE Studio、無法連線至 YouTube 播放器播放音訊），依規範誠實標記為 **`NOT_VERIFIED`**，不得宣稱 `PASS`：

- 20 首跨語言（中／英／日／韓）歌曲之真實音訊輸出與自動切歌驗證：**`NOT_VERIFIED`**
- 指定實機失敗曲目（*關喆 Grady－想你的夜（未眠版）*）於真實 YouTube IFrame / 官方網頁播放器之實際出聲驗證：**`NOT_VERIFIED`**
- Windows 10/11 免安裝版 ZIP 解壓後開箱即用音訊擷取（LIVE Studio / OBS）：**`NOT_VERIFIED`**

請於 Windows 實機依 `WINDOWS_ACCEPTANCE_CHECKLIST.md` 執行並補登實際結果。
