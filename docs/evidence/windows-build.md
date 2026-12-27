# Windows 免安裝版建置證據（1.0.1）

- 建置時間：2026-12-27（Linux 沙箱 + electron-builder 交叉建置）
- 指令：`npx electron-builder --win --x64 --dir`（= `npm run dist:win:zip` 的前半段）
- 輸出：`win-unpacked/`，**110 個檔案**
- 內容確認：
  - `TikTok LIVE 智慧直播助手.exe`
  - 必要相依：`ffmpeg.dll`、`d3dcompiler_47.dll`、`dxcompiler.dll`、`vulkan-1.dll`、`vk_swiftshader*`、`locales/`、`resources.pak`、`icudtl.dat` …
  - `resources/app.asar`（主程序 + 前端，含 1.0.1 的合規修正）
  - `resources/default-assets`、`resources/docs`（含 `09-影音合規與本機音樂.md`）、`resources/tools`
  - exe 旁邊：`一鍵驗證.bat`、`verify-windows.ps1`（extraFiles）
- 打包：`zip -qr` → `TikTokLiveAssistant-1.0.1-win-unpacked.zip`，**156.9 MB**
- SHA-256：
  - ZIP：`a2786f6441777d860a7d0002c7355c70a7a7e0870397d8c0393ae97ae1a76d32`
  - exe：`88ca09f2cb6e168b855a2586eea7ab0e4f1f228e4879c9c325eb15589a3d0ca9`
  - app.asar：`396cfe48e728232ce67142c73bf096f4adaa49916245b34a847a568cd0560316`
- 下載位置（本機服務）：`http://127.0.0.1:17777/downloads/TikTokLiveAssistant-1.0.1-win-unpacked.zip`
- ZIP 不進版本庫（156.9 MB）；`release/TikTokLiveAssistant-1.0.1-win-unpacked.zip.sha256.txt` 記錄校驗值與重建指令。
- 未驗證：在真實 Windows 上雙擊執行（沙箱無 Windows；需實機）。
- NSIS 安裝程式：本沙箱 `BLOCKED`（缺 wine、`7z` 記憶體不足）。設定與 GitHub Actions 已備妥。
