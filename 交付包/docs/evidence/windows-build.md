# Windows 免安裝版建置證據

- 建置時間：2026-12-27（本沙箱 Linux + electron-builder 交叉建置）
- 指令：`npx electron-builder --win --x64 --dir`（等同 `npm run dist:win:zip` 的前半段）
- 輸出：`win-unpacked/`，**106 個檔案**
- 內容確認：
  - `TikTok LIVE 智慧直播助手.exe`
  - 必要相依：`ffmpeg.dll`、`d3dcompiler_47.dll`、`dxcompiler.dll`、`vulkan-1.dll`、`vk_swiftshader*`、`locales/`、`resources.pak`、`icudtl.dat` …
  - `resources/app.asar`（主程序 + 前端）
  - `resources/default-assets`（預設音效素材）、`resources/docs`（使用者文件）
  - `resources/tools`、以及放在 exe 旁邊的 `一鍵驗證.bat` 與 `verify-windows.ps1`（extraFiles）
- 打包：`zip -qr` → `TikTokLiveAssistant-1.0.0-win-unpacked.zip`，156.4 MB
- SHA-256：
  - ZIP：`fa63bf59c1ddcc08f1d54caf4094159e6932e4647c93c9024c739ef43e9ed31c`
  - exe：`f3645c20dddde2c7cb56a9b1d401fc19c191a4173be3a9dbd40fe27a4192b22a`
  - app.asar：`f051014fcfd9bfa853e5c22d8076b01b579d2f33f8d4dbd6db31d348cf927bb5`
- ZIP 未放入版本庫（156 MB 超過單檔上限）；校驗值與重建指令見 `release/TikTokLiveAssistant-1.0.0-win-unpacked.zip.sha256.txt`
- 未驗證：在真實 Windows 上雙擊執行（沙箱無 Windows；需實機）
- NSIS 安裝程式：本沙箱 `BLOCKED`（缺 wine、`7z` 記憶體不足）。`electron-builder.yml` 已備妥 NSIS 設定與繁體中文安裝介面，於 Windows 執行 `npm run dist:win` 或 GitHub Actions 即可產出。
