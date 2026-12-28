# REMAINING_ISSUES.md — 尚未驗證與環境限制項目

| 項目 | 狀態 | 原因 | 建議下一步 |
| --- | --- | --- | --- |
| `tests/effects-regression.test.mjs` 與 Chromium UI 整合測試 | **BLOCKED** | Linux 沙箱未安裝 Playwright Chromium（`chrome-headless-shell-linux64`），且外網受限無法下載 | 在具備 Chromium 的開發機或 GitHub Actions 執行 `npx playwright install chromium && node --test tests/effects-regression.test.mjs` |
| Windows EXE 安裝版 / 免安裝版打包 | **BLOCKED** | Linux 沙箱無 wine / Windows 環境 | 透過 GitHub Actions（`.github/workflows/build-windows.yml`）或 Windows 實機建置 |
| LIVE Studio / OBS 實體音訊擷取與觀眾收聽 | **NOT_TESTED** | 需真實 Windows 音訊裝置與直播軟體 | 依 `AUDIO_SETUP_GUIDE.md` 進行三層實機驗收 |
| 真實 TikTok 直播事件與斷線重連 | **NOT_TESTED** | 需真實開播帳號 | 於 Windows 實機開播測試 |
| Code coverage（line / branch / function） | **NOT_TESTED** | 尚未於 `package.json` 設定 coverage 工具 | 需要時可加裝或使用 Node 內建 `--experimental-test-coverage` 產生 |
