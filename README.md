# TikTok LIVE 智慧直播助手

一套給「完全不懂電腦」的主播使用的 Windows 直播助手。整合 **TikTok LIVE 事件、YouTube 自動點歌、Google 小姐風格語音朗讀、進場動畫、送禮特效、OBS／TikTok LIVE Studio 圖層**，完成設定後每天只要按一個按鈕。

> 本專案是可實際運作的完整程式（Electron + React + TypeScript + Node.js），不是展示用靜態頁面。
> 所有對外服務的限制、無法自動化的部分，都在文件中如實說明，並在程式介面中明確標示。

---

## 目前狀態總覽（2026-12-27 **1.0.1 第三階段更新**）

| 項目 | 狀態 | 證據 |
| --- | --- | --- |
| 單元＋整合測試 | ✅ **57 / 57 通過** | `npm test` |
| 端對端三條鏈（送禮動畫／點歌播放／語音＋音樂閃避） | ✅ **6 / 6 通過，全部 REAL_PASS** | `npm run test:e2e`、`docs/evidence/e2e-results.json` |
| JSON 儲存耐久度（並行、SIGKILL、ENOSPC、損壞還原、清理、效能） | ✅ **7 / 7 通過** | `npm run test:storage` |
| 圖形化測試中心（一鍵 19 項） | ✅ 15 REAL_PASS / 2 SIM_PASS / 0 FAIL / 1 NOT_TESTED / 1 BLOCKED | `docs/evidence/selftest-report.md`、`docs/screenshots/10-測試中心.png` |
| 圖層渲染驗證（probeId 五段生命週期） | ✅ 客戶端實際回報 received→started→ended→cleaned | 測試中心 `overlay.render` evidence |
| YouTube 播放器合規（可見、保留控制列、不隱藏） | ✅ 598×337、opacity 1 | `docs/screenshots/12-音樂播放器（可見）.png` |
| 純背景音樂（本機音樂，自有授權檔） | ✅ REAL_PASS | 測試中心 `music.local` |
| 1／8／24 小時穩定度（真背景工作） | ✅ 機制可跑（短跑驗證；長跑需實機） | `electron/services/soak.ts`、`docs/evidence/soak-smoke.md` |
| 服務八態健康判定 | ✅ 每態附判定依據 | `/api/status` → `serviceStates` |
| LIVE Studio 一鍵檢查 | ✅ 4 客觀 + 2 人工確認 | `docs/screenshots/11-LIVE-Studio檢查.png` |
| 免金鑰語音（微軟曉臻，非 Google 官方） | ✅ 實際合成 21 024 bytes 並播放 | 測試中心 `tts.edge`、`tts.playback` |
| YouTube 貼網址點歌／實際播放／佇列／音量 | ✅ REAL_PASS | E2E 鏈 4、測試中心 `youtube.*` |
| YouTube 關鍵字搜尋 | ⛔ BLOCKED（需自備 API 金鑰，已提供設定精靈） | 測試中心 `youtube.search` |
| LIVE Studio 固定圖層網址／透明圖層／動畫渲染 | ✅ REAL_PASS | 測試中心 `overlay.page`、`overlay.render` |
| TikTok 真實帳號事件接收 | ⚠️ **NOT_TESTED**（沙箱無開播房間；不用模擬冒充） | `docs/evidence/tiktok-probe.txt` |
| 在真實 LIVE Studio 中顯示 | ⚠️ NOT_TESTED（需 Windows 實機） | 教學 + 一鍵驗證工具已備妥 |
| Windows 免安裝版 ZIP（1.0.1） | ✅ 建置成功（106 檔、156.4 MB、SHA-256 已產生） | `release/TikTokLiveAssistant-1.0.1-win-unpacked.zip.sha256.txt` |
| 完整原始碼 ZIP（1.0.1） | ✅ | `release/TikTokLiveAssistant-1.0.1-source.zip` |
| Windows EXE 安裝程式 | ⛔ BLOCKED（沙箱缺 wine／記憶體）；已備妥 NSIS 設定與 GitHub Actions | `.github/workflows/build-windows.yml` |
| 依賴漏洞（執行期） | ✅ 0 個（`ws` 已升到 8.23.4） | `npm audit --omit=dev` |

完整測試紀錄與證據見 [`docs/03-測試報告.md`](docs/03-測試報告.md)、`docs/evidence/`。
進度、任務、限制與交接：[`PROGRESS.md`](PROGRESS.md)、[`TASKS.md`](TASKS.md)、[`TEST_MATRIX.md`](TEST_MATRIX.md)、[`KNOWN_ISSUES.md`](KNOWN_ISSUES.md)、[`HANDOVER.md`](HANDOVER.md)。

> 圖層以 **TikTok LIVE Studio** 為主要直播軟體（OBS 僅選用）。設定教學：[`docs/08-LIVE-Studio-設定教學.md`](docs/08-LIVE-Studio-設定教學.md)
> 影音合規與純背景音樂：[`docs/09-影音合規與本機音樂.md`](docs/09-影音合規與本機音樂.md)
> Windows 實機驗證：解壓免安裝版 → 雙擊 **一鍵驗證.bat** → 桌面會產生 `直播助手-測試報告-*.md`。

---

## 畫面預覽

| 首頁控制台 | 即時直播事件 |
| --- | --- |
| ![首頁](docs/screenshots/01-首頁控制台.png) | ![事件](docs/screenshots/02-即時直播事件.png) |

| 動畫特效管理 | 診斷與修復 |
| --- | --- |
| ![特效](docs/screenshots/05-動畫特效管理.png) | ![診斷](docs/screenshots/09-診斷與修復.png) |

| 測試中心（一鍵全部、每項附證據） |
| --- |
| ![測試中心](docs/screenshots/10-測試中心.png) |

更多畫面在 `docs/screenshots/`（點歌佇列、語音朗讀、圖層管理、音訊控制、系統設定）。

---

## 給使用者（不需要看程式碼）

1. 執行安裝程式 `TikTokLiveAssistant-Setup-1.0.0-x64.exe`（或解壓免安裝版直接開啟）
2. 第一次開啟會跳出「首次啟動精靈」，照著螢幕上的 8 個步驟做
3. 之後每天：開程式 → 按 **開始直播助手**

詳細圖文教學：[`docs/01-使用說明.md`](docs/01-使用說明.md)、[`docs/02-首次設定教學.md`](docs/02-首次設定教學.md)

---

## 給開發者

```bash
npm install          # 安裝依賴
npm run typecheck    # 型別檢查（主程序 + 介面）
npm run build        # 建置主程序與前端
npm start            # 建置後啟動桌面版（需要圖形介面環境）
npm run serve:headless -- --build   # 無頭模式：只啟動本機服務，用瀏覽器預覽控制台
npm test             # 單元 + 整合測試（57 項）
npm run test:ui      # 介面端對端測試（需先 npm i playwright && npx playwright install chromium）
npm run test:soak    # 長時間壓力測試（預設 45 秒）
npm run dist:win     # 打包 Windows 安裝程式（需在 Windows 或已安裝 wine 的環境）
```

### 專案結構

```
electron/            主程序（Electron 與無頭模式共用）
  adapters/          TikTok 事件 Adapter（真實連線 / 模擬器）
  services/          事件匯流排、設定、佇列、語音、動畫、音訊、OBS、診斷、Watchdog…
  bootstrap.ts       共用啟動流程
  main.ts            桌面版進入點（視窗、系統匣、開機自動啟動、IPC）
  headless.ts        無頭模式進入點（測試 / 預覽）
shared/              主程序與介面共用的型別、預設值、錯誤訊息目錄、輸入清理
src/                 React 控制台（14 個頁面）與音訊主機
overlay/             直播圖層（透明背景，給 OBS／LIVE Studio 載入）
tests/               單元、整合、長時間壓力測試
resources/           預設素材（原創音效）
docs/                使用說明、測試報告、架構說明、限制清單
```

---

## 重要設計原則（與需求對照）

1. **零技術門檻**：全繁中、無需命令列、無需設定 Port／IP／防火牆（只綁 127.0.0.1）、設定自動儲存、單一按鈕開播。
2. **誠實**：不宣稱能 100% 抓到進場事件；不把其他語音引擎說成 Google 官方聲音；不繞過 YouTube 廣告／DRM；TikTok LIVE Studio 沒有自動化介面就明確要求手動貼網址。
3. **可恢復**：原子寫入 + 多份備份 + 損壞自動還原；Watchdog 每 15 秒清理卡住的動畫／語音／音量狀態；重試有退避、上限與熔斷。
4. **安全**：金鑰以 Windows DPAPI 加密（Electron `safeStorage`）、本機服務需隨機權杖、Host 驗證、路徑穿越防護、素材以魔術位元組驗證格式、診斷報告自動遮蔽敏感資料。

技術選型理由：[`docs/05-技術架構與選型理由.md`](docs/05-技術架構與選型理由.md)
已知限制：[`docs/04-已知問題與限制.md`](docs/04-已知問題與限制.md)

---

## 授權與素材

- 程式碼：本專案自有。
- 預設音效（`resources/default-assets/*.wav`）：由本專案以程式合成產生，屬原創素材，可自由使用。
- 內建動畫（光環、皇冠、禮物爆裂、愛心、星星等）：以 CSS／SVG 程式繪製，屬原創素材。
- App 圖示（`build/icon.ico`、`dist/web/icon.png`）：以程式繪製產生。
- 第三方套件授權請見 `node_modules` 各套件說明；`tiktok-live-connector` 為非官方專案，使用前請自行評估。

> 直播中播放音樂涉及公開播送授權，請自行確認使用的音樂符合平台與著作權規範。
