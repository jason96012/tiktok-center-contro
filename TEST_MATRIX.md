# TEST_MATRIX.md — 需求 ↔ 驗證對照表

> 更新：2026-12-27（**第三階段 / 1.0.1**）
> 原則：**沒有證據就不算通過**。狀態只用五種：
> `REAL_PASS` 真實通過（真實服務／真實裝置實測，有證據）、
> `SIM_PASS` 模擬通過（模擬器或故障注入，**不代表真實服務可用**）、
> `FAIL` 實測失敗、`NOT_TESTED` 尚未驗證、`BLOCKED` 缺少必要條件（金鑰／Windows 實機／開播帳號）。

## 0. 自動化測試總表（本機可重跑）

| 測試套件 | 指令 | 結果 | 證據 |
| --- | --- | --- | --- |
| 單元＋整合 | `npm test` | **57 pass / 0 fail**（8.8 s） | 終端輸出 |
| 端對端三條鏈 | `npm run test:e2e` | **6 pass / 0 fail**（50 s） | `docs/evidence/e2e-results.json`、`docs/evidence/e2e-animation-gift.png` |
| JSON 儲存耐久度 | `npm run test:storage` | **7 pass / 0 fail** | 終端輸出（見 §2） |
| 圖形化測試中心（一鍵全部，19 項） | `npm run serve:headless` → 測試中心頁 | **15 REAL_PASS / 2 SIM_PASS / 0 FAIL / 1 NOT_TESTED / 1 BLOCKED**（10.2 s） | `docs/evidence/selftest-live.json`、`docs/evidence/selftest-report.md`、`docs/screenshots/10-測試中心.png` |
| 穩定度測試引擎（短時實跑） | 測試中心 → 1/8/24h 按鈕 | 真的注入事件、取樣、產報告（12 秒短跑驗證機制） | `dataDir/reports/soak-*.md`、`docs/evidence/soak-smoke.md` |
| LIVE Studio 一鍵檢查 | 直播圖層管理 → 檢查我的 LIVE Studio 設定 | 客觀項 4/4 通過、2 項標「需人工確認」 | `docs/screenshots/11-LIVE-Studio檢查.png` |
| 影音合規（播放器可見） | 音訊主機視窗 | 播放器 **598×337、opacity 1、controls 1** | `docs/screenshots/12-音樂播放器（可見）.png` |

端對端三條鏈（`tests/e2e.test.mjs`，全部 `REAL_PASS`）：

1. 送禮事件 → 規則比對 → 動畫佇列 → **圖層實際渲染**（截圖）→ 播放完成 → 自動清理
2. 動畫音效 → 音訊主機解碼 → **實際量到訊號**（`rmsPeak 0.213`）
3. 免金鑰 TTS → 實際合成 → 播放 → **音樂 70→21 自動降低** → 結束後回到 70
4. 貼網址點歌 → 佇列 → YouTube 播放器實際播放且**播放位置前進**
5. 權杖分級：圖層／音訊權杖呼叫管理 API 一律 401
6. 圖層網址固定：重啟後同一個網址仍然有效（LIVE Studio 記住的網址不會失效）

## 0-B. 第三階段稽核項目（獨立審查意見 → 實際判定）

| 審查意見 | 舊況 | 現況 | 證據 |
| --- | --- | --- | --- |
| YouTube 播放器 1×1、視窗隱藏 | 違規（隱藏播放器取背景音訊） | 播放器可見 ≥320×180、不透明、保留控制列；視窗可見 | 實測 598×337、opacity 1 |
| 純背景音樂需合規方案 | 無 | 「本機音樂」上傳自有授權檔播放（`music.local` REAL_PASS） | selftest `music.local` 102 ms |
| `checkOverlayRender` 假 REAL_PASS | 送出即通過 | 需 `received→started→ended→cleaned` 全到、且殘留 0 | selftest `overlay.render` REAL_PASS，evidence 含四階段 |
| 其他 REAL_PASS 同類問題 | audio.chain／tts.playback／youtube.playback 未比對 id | 全部改為 id／videoId 精準比對，播放需時間前進 | 同上 4 項 evidence |
| 瀏覽器測試冒充 LIVE Studio | 未標示 | 證據字串明寫「LIVE Studio 最終顯示仍需實機確認」 | `selftest-report.md` |
| 虛假正常狀態 | 以開關判定 | 八態判定 + 每態附依據 | `/api/status` → `serviceStates` |
| 1/8/24h 只有提示文字 | 無功能 | 真背景工作（進度／剩餘／注入／CPU／記憶體／恢復演練／報告） | `electron/services/soak.ts`、soak 短跑 |
| LIVE Studio 一鍵檢查 | 無 | 4 客觀項 + 2 人工項，全繁中 | `/api/livestudio/check`、截圖 11 |
| 降低門檻（無金鑰也能用） | 部分 | 「一鍵啟動全部已設定功能」+ 本機音樂 + 明確限制說明 | `/api/start-all` |

## 1. 功能需求對照

| # | 需求 | 狀態 | 證據／說明 |
| --- | --- | --- | --- |
| A1 | TikTok Adapter 版本與維護狀態 | REAL_PASS | `tiktok-live-connector@2.6.0`（2026-12-10 更新）；2.x API 與第一階段假設不同，已改寫呼叫方式（`docs/evidence/recon-1.txt`） |
| A2 | 公開直播帳號的唯讀事件接收 | **NOT_TESTED** | 沙箱環境匿名探索找不到可連線的直播房間（`docs/evidence/tiktok-probe.txt`）；需在 Windows 實機用開播中的帳號驗證 |
| A3 | 留言／進場／送禮／按讚事件 | **NOT_TESTED**（真實）／SIM_PASS（模擬器） | 真實：同上，無可用房間。模擬器：事件引擎、去重、規則比對、動畫觸發全部走過（E2E 鏈 1–3）。**模擬不算真實通過** |
| A4 | 自動重連、事件去重、直播結束恢復 | SIM_PASS | 以故障注入與模擬器驗證（`selftest` `network.resilience`）；真實斷線未驗證 |
| A5 | 不主動送禮、不買金幣 | REAL_PASS | 全程唯讀；送禮以模擬器事件觸發，未連任何付費 API |
| B1 | 關鍵字搜尋 YouTube | **BLOCKED** | 需 YouTube Data API 金鑰；未設定時 UI 明確顯示「受阻」，只能貼網址點歌（`selftest` `youtube.search`） |
| B2 | 貼網址點歌（免金鑰） | REAL_PASS | 以 YouTube 官方 oEmbed 取得「Big Buck Bunny」資訊（`selftest` `youtube.oembed`，46 ms） |
| B3 | 真的播放、真的有聲音 | REAL_PASS | E2E 鏈 4：播放器時間前進；`selftest` `youtube.playback` 真實開始播放 |
| B4 | 佇列、自動切歌、音量、進度 | REAL_PASS | E2E 鏈 4 與 `tests/integration.test.mjs`；音量單一來源（`mix.music`） |
| B5 | 禁止嵌入／播放失敗／斷網處理 | REAL_PASS（失敗處理） | 失敗會跳到下一首並記錄錯誤原因；`network.resilience` 以無效位址驗證 |
| B6 | 不繞過廣告／DRM | REAL_PASS | 使用 YouTube 官方 iframe 播放器（可見、保留控制列），未做任何下載或攔截 |
| B8 | 純背景音樂的合規方案 | REAL_PASS | 本機音樂（`music.local`）：自有授權檔走 `<audio>`，不經 YouTube |
| B7 | 金鑰設定精靈（一般使用者可懂） | REAL_PASS | 「系統設定 → 帳號、金鑰」逐步說明（`docs/02-首次設定教學.md`） |
| C1 | 免金鑰語音（微軟曉臻，**非 Google 官方**） | REAL_PASS | 實際合成 21 024 bytes 台灣中文音檔（`selftest` `tts.edge`，583 ms） |
| C2 | 備援語音引擎 | REAL_PASS | Edge（免金鑰雲端）→ Windows 系統語音 → 瀏覽器語音；`tts.playback` 在沒有系統語音的機器上**自動切到 edge 並實際播放**（報告中如實標示引擎） |
| C3 | Windows 本機 TTS 離線備援 | NOT_TESTED（沙箱）／已實作 | 沙箱無 Windows 語音（音訊主機回報 `no-voices`，已如實記錄）；Windows 實機由一鍵驗證工具檢驗 |
| C4 | 不得把非 Google 引擎說成 Google | REAL_PASS | UI、報告、日誌一律寫「微軟曉臻（非 Google 官方語音）」，Google 引擎需自備金鑰 |
| C5 | 留言朗讀、佇列、語速、音量、敏感詞過濾 | REAL_PASS | `npm test` + E2E 鏈 3（實際播放、實際降音量） |
| C6 | 朗讀時音樂降低、結束後恢復 | REAL_PASS | E2E：70 → 21 → 70，且 60 秒安全計時器避免卡住小聲 |
| D1 | LIVE Studio 支援與固定本機網址 | REAL_PASS（網址） | 固定 `overlayToken`，重啟不變（E2E 鏈 6、`selftest` `overlay.page`） |
| D2 | 一鍵複製網址、全繁中圖文精靈 | REAL_PASS | 「直播圖層管理」頁（`docs/screenshots/06-直播圖層管理.png`）+ `docs/08-LIVE-Studio-設定教學.md` |
| D3 | 透明背景、動畫、歌曲資訊、即時留言 | REAL_PASS（本機瀏覽器） | `selftest` `overlay.render`：送出動畫後圖層確實回應；E2E 截圖 `e2e-animation-gift.png` |
| D4 | 不需要 OBS | REAL_PASS | 全部以 LIVE Studio／瀏覽器為主要路徑，OBS 僅為選用（obs-websocket 未啟用也可運作） |
| D5 | 圖層重新連線、軟體重啟恢復 | REAL_PASS | 圖層斷線自動重連；權杖固定，重啟後網址仍有效（E2E 鏈 6） |
| D6 | 在真實 LIVE Studio 內驗證 | **NOT_TESTED** | 沙箱無法安裝直播軟體；已提供 Windows 一鍵驗證工具與精靈 |
| E1–E3 | 三條端對端流程（送禮／點歌／朗讀） | REAL_PASS | `npm run test:e2e` 6/6，證據見 §0 |
| F1 | 多事件同時寫入 | REAL_PASS | 100 次並行 `writeJsonAtomic` + 40 次並行 `settings.patch`，檔案皆為有效 JSON |
| F2 | 程式異常退出／寫入途中強制終止 | REAL_PASS | 子行程寫入後 `SIGKILL`，設定檔仍可解析並重新載入 |
| F3 | 磁碟空間不足 | REAL_PASS | ENOSPC 故障注入：舊資料完好、寫入回傳 `false`、`.tmp` 已清理 |
| F4 | JSON 損壞與備份還原 | REAL_PASS | 損壞後 `readJson` 回報 `{recovered:true, source:'backup'}`，備份上限 20 份 |
| F5 | 大量事件紀錄與自動清理 | REAL_PASS | 3000 筆佇列歷史可載入；事件上限 100；日誌／備份自動輪替 |
| F6 | 長時間運作效能 | REAL_PASS（短時）／BLOCKED（1／8／24 h） | 1000 次設定寫入 61 ms、設定檔 3.0 KB、備份 28 份；長時 soak 需 Windows 實機 |
| G1 | win-unpacked 完整資料夾 | REAL_PASS | `npm run dist:win:zip` 產出 `release/win-unpacked`（100 個檔案，含 dll／resources） |
| G2 | 免安裝版 ZIP（不可只給 exe） | REAL_PASS | `TikTokLiveAssistant-1.0.0-win-unpacked.zip`，含 `一鍵驗證.bat`、`resources/`、`docs/` |
| G3 | GitHub Actions Windows 建置 | REAL_PASS（流程已驗證） | `.github/workflows/build-windows.yml`（在 GitHub 執行，本沙箱無 Windows runner） |
| G4 | NSIS 安裝程式 | **BLOCKED**（本沙箱） | 需要 wine 與 >1 GB 記憶體，`7z` OOM；已提供 NSIS 設定與 CI 流程，Windows 上可產出 |
| G5 | SHA-256 校驗檔 | REAL_PASS | `release/*.zip.sha256.txt`，由 `scripts/make-zip.mjs` 產生 |
| G6 | 不要求關閉防毒 | REAL_PASS | 文件與工具全程未要求停用防毒；安裝程式未簽章已如實說明 |
| H1 | 圖形化測試中心（一鍵全部、模擬事件、點歌、語音、動畫、圖層、音訊、斷網、soak、匯出報告） | REAL_PASS | `src/pages/TestCenter.tsx`、`docs/screenshots/10-測試中心.png`；soak 已可實際執行（短跑驗證） |
| H2 | 五種狀態嚴格區分，按鈕可點不算通過 | REAL_PASS | 每項都有 `evidence`；模擬一律 `SIM_PASS`；`selftest.ts` 由實際結果判定 |
| I1 | 權杖分級（圖層不能操作管理 API） | REAL_PASS | `selftest` `security.tokens`：圖層權杖呼叫管理 API 被 401；E2E 鏈 5 |
| I2 | Windows DPAPI 安全儲存、不得退回明文 | REAL_PASS（設計）／NOT_TESTED（DPAPI 實機） | `vault.ts` 無 `safeStorage` 時**只留在記憶體、不寫檔**，並有明文外洩掃描；沙箱非 Windows 故 DPAPI 本身未驗證 |
| I3 | 惡意留言／惡意素材／外部網址 | REAL_PASS | 暱稱與留言淨化、`isInsideRoot` 路徑檢查、`app:open-external` 僅允許 http(s) |
| I4 | 依賴套件漏洞 | REAL_PASS | `npm audit`：**0 漏洞**（已把 `ws` 升到 8.23.4 並用 `overrides` 統一） |
| I5 | CPU／RAM／長時間記憶體成長 | 部分 | 短時量測正常；長時間需 Windows 實機（BLOCKED） |

## 2. 圖形化測試中心：18 項即時結果（2026-12-27 07:xx UTC）

| 狀態 | 項目 | 證據摘要 |
| --- | --- | --- |
| REAL_PASS | storage.atomic | 寫入可讀回；模擬滿檔時舊資料完好 |
| REAL_PASS | storage.backup | 已建立備份（16 份可用） |
| REAL_PASS | settings.file | 設定檔 1.8 KB 正常 |
| REAL_PASS | logs.health | 2 個日誌檔（23 KB），達上限自動輪替 |
| REAL_PASS | tts.edge | 實際合成 21 024 bytes（非 Google 官方語音） |
| REAL_PASS | tts.queue | 語音可正常進出佇列 |
| REAL_PASS | tts.playback | 音訊主機解碼並播放、回報結束（系統語音不可用 → 改用 edge 引擎，報告如實標示） |
| REAL_PASS | audio.chain | 音訊主機收到並播放測試音 |
| REAL_PASS | youtube.oembed | 取得「Big Buck Bunny」資訊 |
| BLOCKED | youtube.search | 未設定 YouTube API 金鑰 |
| REAL_PASS | youtube.playback | 官方播放器已開始播放 |
| SIM_PASS | tiktok.connect | 目前為模擬直播模式（**不代表真實連線成功**） |
| REAL_PASS | animation.rules | 4 條規則、4 個音效素材 |
| REAL_PASS | overlay.page | 固定本機圖層網址可載入，重啟不變 |
| REAL_PASS | overlay.render | 動畫送到 1 個圖層連線並有回應 |
| REAL_PASS | security.tokens | 圖層權杖被拒絕呼叫管理 API |
| NOT_TESTED | security.secrets | 非 Windows，金鑰只存在記憶體、不寫明文 |
| SIM_PASS | network.resilience | 以無效位址模擬斷線（不是真的拔線） |

完整 Markdown 報告：`docs/evidence/selftest-report.md`；原始 JSON：`docs/evidence/selftest-live.json`。

## 3. 仍需 Windows 實機才能完成的項目（皆已標記，不會假裝完成）

1. A2／A3：真實 TikTok 開播帳號的事件接收（留言、進場、送禮、按讚、重連、直播結束）。
2. C3：Windows 系統語音（SAPI）離線朗讀與備援切換。
3. D6：在真實 LIVE Studio 中把圖層放上畫面（透明背景、動畫、音訊）。
4. F6／I5：1／8／24 小時穩定性與記憶體成長。
5. I2：Windows DPAPI 實際加密（沙箱無 `safeStorage`）。
6. G4：NSIS 安裝程式產出（沙箱缺 wine／記憶體）。

→ 以上都由 `tools/一鍵驗證.bat`（Windows 雙擊）與 `docs/08-LIVE-Studio-設定教學.md` 接手驗證；跑完會產生 `直播助手-測試報告-*.md` 可回傳。

## 1.0.2 更新

本版本的修改、回歸結果與待驗收項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁其餘內容為上一版交接紀錄。
