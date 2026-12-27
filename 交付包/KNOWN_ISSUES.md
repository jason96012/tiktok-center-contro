# KNOWN_ISSUES.md — 已知問題與限制

> 更新：2026-12-27。這份清單只列「真的還存在」的問題；已修好的會移到檔案最後的「已修復」段落。

## 一、需要 Windows 實機才能完成的驗證（不是程式壞掉）

| # | 項目 | 現況 | 影響 | 怎麼補 |
| --- | --- | --- | --- | --- |
| W1 | 真實 TikTok 事件接收 | **NOT_TESTED** | 無法證明留言／進場／送禮能從真實直播進來 | 在 Windows 開播（或找一個開播中的帳號）→ 測試中心 → 一鍵測試全部 |
| W2 | 真實斷線重連、直播結束恢復 | **NOT_TESTED** | 只驗過模擬器與故障注入（SIM_PASS） | 開播中把網路斷 30 秒再恢復，看是否自動接回 |
| W3 | Windows 系統語音（SAPI）朗讀 | **NOT_TESTED** | 沙箱沒有系統語音，`tts.playback` 改用 edge 引擎驗證；不影響 Windows | 雙擊 `一鍵驗證.bat`，看 `tts.playback` 是否顯示系統語音成功 |
| W4 | Windows DPAPI 金鑰加密 | **NOT_TESTED**（設計已改為絕不寫明文） | 沙箱沒有 `safeStorage`；金鑰只存在記憶體 | 在 Windows 設定金鑰後看 `security.secrets` 是否 `REAL_PASS` |
| W5 | 在真實 LIVE Studio 內顯示圖層 | **NOT_TESTED** | 只驗到「圖層頁面可載入、動畫有回應」 | 照 `docs/08-LIVE-Studio-設定教學.md` 加一次瀏覽器來源 |
| W6 | 1／8／24 小時穩定度 | **BLOCKED** | 沙箱只有 2 核 / 2 GB，長時測試無意義 | Windows 實機用「測試中心」的穩定度按鈕 |
| W7 | NSIS 安裝程式產出 | **BLOCKED**（本沙箱） | 需要 wine 且記憶體 >1 GB（`7z` 曾 OOM） | 在 Windows 執行 `npm run dist:win`，或用 GitHub Actions |

## 二、功能限制（設計如此，已如實標示）

| # | 限制 | 說明 | 使用者會看到什麼 |
| --- | --- | --- | --- |
| L1 | YouTube 關鍵字搜尋需要 API 金鑰 | 沒有金鑰時只能用「貼網址點歌」 | 測試中心顯示 `受阻 (BLOCKED)`；UI 顯示「尚未設定金鑰」 |
| L2 | Google 官方語音需要自備金鑰 | 免金鑰時使用微軟曉臻（Edge）引擎 | 一律標「微軟曉臻（非 Google 官方語音）」，不會冒充 |
| L3 | Azure 語音需要自備金鑰 | 同上，未設定時自動切換引擎 | 語音頁顯示目前使用中的引擎 |
| L4 | TikTok 連線需帳號與開播狀態 | 匿名無法取得房間 | 未連線時只能看模擬模式，且模擬結果標 `SIM_PASS` |
| L5 | 只支援 x64 Windows | 未測 ARM／Win7 | 安裝程式為 x64 |
| L6 | 安裝程式未簽章 | 沒有程式碼簽章憑證 | SmartScreen 可能顯示「不明的發行者和；文件已說明按「仍要執行」，**不要求關閉防毒** |
| L7 | LIVE Studio 的「瀏覽器來源」位置隨版本變動 | 官方未提供自動設定 API | UI 提供 4 步圖文；找不到就改用「視窗擷取」 |

## 三、技術債與風險（已評估，暫時接受）

| # | 項目 | 為什麼暫時接受 | 未來處理 |
| --- | --- | --- | --- |
| T1 | 資料存 JSON＋輪替備份，不是資料庫 | 需求是「單機、免安裝資料庫、使用者要能直接看檔案」；已通過 7 項耐久度測試（並行寫入、SIGKILL、ENOSPC、損壞還原、清理、效能） | 若事件量成長到每秒數百筆再評估 SQLite |
| T2 | 播放 YouTube 使用官方 iframe | 合規、不繞過廣告／DRM；代價是無法取得音訊波形做精準混音 | 目前用播放器音量 + 事件判定解決 |
| T3 | `ws` 套件以 `overrides` 鎖 8.23.4 | 上層套件（msedge-tts、obs-websocket-js）宣告範圍較舊 | 上層套件更新後移除 override |
| T4 | 沙箱端 E2E 使用 Chromium 代理音訊主機與圖層 | 沙箱沒有實體音效卡與 LIVE Studio | Windows 實機的一鍵驗證會用真正的音訊裝置 |
| T5 | 圖層以 `127.0.0.1` 提供 | 只給本機直播軟體用，最小曝露面 | 不做外網穿透（安全考量） |

## 四、依賴套件安全

- `npm audit`（含 dev）：dev 依賴（electron-builder 鏈、esbuild、vite、tar 等）有 11 個 moderate/high/critical 通告，**不進入執行期**（只影響建置機）。
- `npm audit --omit=dev`：**0 漏洞**。先前 `ws 8.18.0` 的 3 個 high 通告（記憶體洩漏／DoS）已升級到 8.23.4 修掉。

## 五、已修復（保留紀錄，避免重工）

| 日期 | 問題 | 修法 |
| --- | --- | --- |
| 2026-12-27 | `storage.backup` 測試誤判失敗 | `createBackup().file` 是絕對路徑，程式又 join 了 `backupsDir()`；改用 `path.isAbsolute` 判斷 |
| 2026-12-27 | `audio.chain` 一直 NOT_TESTED | 測試音播放後沒有回報主程式；音訊主機改為送出 `effect.started` / `effect.ended` |
| 2026-12-27 | 沒有系統語音的機器上 `tts.playback` 卡在 NOT_TESTED | 音訊主機明確回報 `no-voices`，自我測試改用可實際發聲的 edge 引擎重驗，並在報告寫明「系統語音不可用，改用 edge 驗證」 |
| 2026-12-27 | 沒有 `safeStorage` 時會寫出明文金鑰檔 | 金鑰只留記憶體、`persist()` 拒絕寫檔，並新增明文外洩掃描 |
| 2026-12-27 | `ws 8.18.0` 3 個 high 漏洞 | 升到 8.23.4 + `overrides` 統一版本，`npm audit --omit=dev` 歸零 |
| 2026-12-26 | 圖層權杖可以呼叫管理 API | 權杖分級（api / overlay / audio），圖層權杖一律 401 |
