# BUILD.md — Windows 建置、打包與交付驗證

> 版本 1.0.1。**先看第八節的交付流程**，那是上次事故（EXE 被截斷）的防線。

---

## 一、環境需求

| 項目 | 版本 | 備註 |
| --- | --- | --- |
| Node.js | 20.x（實測 v20.20.2） | 需 `npm ci` 支援 lockfile |
| npm | 10.x（實測 10.8.2） | |
| 作業系統 | Windows 10/11 x64（正式建置） | Linux 可交叉建置免安裝版，不能建 NSIS |
| 記憶體 | ≥ 4 GB（NSIS 建議 8 GB） | 沙箱 2 GB 會 OOM |

```bash
npm ci
npm run typecheck
```

---

## 二、建置順序（一定要照這個順序）

```bash
npm run build:main   # esbuild 打包 Electron 主程序 → dist/main/
npm run build:web    # vite 打包 React 前端 → dist/web/
# 或一次做完
npm run build
```

⚠️ **`vite build` 會清空整個 `dist/web/`**。如果你把下載頁、`downloads/` 之類的檔案放在 `dist/web` 底下，
每次重建都會消失，必須重跑 `npm run publish:downloads` 補回。

---

## 三、免安裝版（Linux 交叉建置可行）

```bash
npx electron-builder --win --x64 --dir --config.directories.output=/var/tmp/rel1
```

- 輸出：`/var/tmp/rel1/win-unpacked/`（110 個檔案、EXE 250,922,496 bytes）
- **不要**把 output 指到 `/tmp`：沙箱的 `/tmp` 是 tmpfs（992 MB），會直接被 OOM Killer 殺掉。

ZIP 打包（專案內腳本）：

```bash
npm run dist:win:zip     # 建置 + 打包，輸出在 release/
```

---

## 四、NSIS 安裝程式（需 Windows）

```bash
npm run dist:win                  # NSIS 安裝程式（Windows）
npm run dist:portable             # 單一 portable exe（Windows）
```

Linux 上要以 wine 跑 makensis，需 `apt-get install wine64` 且記憶體 ≥ 2 GB；沙箱實測會 OOM，故標 `BLOCKED`。

**GitHub Actions（已備妥）**：`.github/workflows/build-windows.yml`，push tag 或在 Actions 手動執行即可
在 Windows runner 產出安裝程式與免安裝版 artifact。

---

## 五、PE 完整性驗證（**每次建置必做**）

```bash
node tools/pe-verify.mjs release/win-unpacked
```

預期輸出（1.0.1 實測）：

```
PASS  .../TikTok LIVE 智慧直播助手.exe — 250,922,496 bytes，15 個區段全部在檔案範圍內（完整性 100%）
PASS  .../d3dcompiler_47.dll  —   4,753,864 bytes，8 個區段…
PASS  .../dxcompiler.dll      —  25,784,320 bytes，9 個區段…
PASS  .../electron_wer.dll    —     425,472 bytes，8 個區段…
PASS  .../ffmpeg.dll          —   3,098,112 bytes，8 個區段…
PASS  .../vk_swiftshader.dll  —   5,456,896 bytes，9 個區段…
PASS  .../vulkan-1.dll        —     957,440 bytes，9 個區段…
共 7 個 PE 檔案，7 通過、0 失敗
```

判讀方式：若某檔的「最後區段結束位置」大於「實際檔案大小」，就是**被截斷**（上次事故的症狀）。
離開碼 0 = 全部通過；1 = 有問題。

---

## 六、預期檔案清單（缺一不可）

| 項目 | 預期 |
| --- | --- |
| `TikTok LIVE 智慧直播助手.exe` | 250,922,496 bytes |
| `vulkan-1.dll` | 957,440 bytes |
| `vk_swiftshader.dll` | 5,456,896 bytes |
| `dxcompiler.dll` | 25,784,320 bytes |
| `d3dcompiler_47.dll` | 4,753,864 bytes |
| `ffmpeg.dll` | 3,098,112 bytes |
| `electron_wer.dll` | 425,472 bytes |
| `locales/` | 55 個語系 .pak |
| `resources/app.asar` | 約 16 MB（含前端與主程序） |
| `resources/docs/`、`resources/tools/` | 文件與驗證工具 |
| `一鍵驗證.bat`、`verify-windows.ps1` | exe 旁邊（extraFiles） |
| 檔案總數 | **110** |

驗證指令（PowerShell）：

```powershell
(Get-ChildItem .\win-unpacked -Recurse -File).Count
Get-FileHash .\win-unpacked\"TikTok LIVE 智慧直播助手.exe" -Algorithm SHA256
```

---

## 七、SHA-256 產生

```bash
# 單檔
sha256sum release/TikTokLiveAssistant-1.0.1-win-unpacked.zip
# 整個資料夾逐檔
find win-unpacked -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS.txt
```

PowerShell 等價寫法：

```powershell
Get-ChildItem .\win-unpacked -Recurse -File |
  ForEach-Object { "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash)  $($_.FullName)" } |
  Set-Content SHA256SUMS.txt
```

---

## 八、交付流程（**上次事故的防線，必照做**）

事故回顧：以單一 116～157 MB 檔案交付 → 下載通道截斷 → 使用者拿到 45.9 MB 的 EXE、缺 `vulkan-1.dll`。

**正確流程**：

1. **分卷**，每卷 ≤ 40 MB：
   ```bash
   split -b 40m -d -a 2 TikTokLiveAssistant-1.0.1-win-unpacked.zip part-
   ```
   （或用 `zip -s 40m` 產生 `.z01/.zip` 標準分卷，需 7-Zip／WinRAR 解壓。）
2. **逐卷產生 SHA-256**，寫進 `SHA256SUMS-parts.txt`：
   ```bash
   sha256sum part-* > SHA256SUMS-parts.txt
   ```
3. 附一支合併腳本，**先驗每卷再合併**（避免再把截斷檔當成好檔）。
4. 接收端流程：
   ```powershell
   # 1) 逐卷核對
   Get-Content SHA256SUMS-parts.txt | ForEach-Object {
     $h,$f = $_ -split '\s+',2
     if ((Get-FileHash $f -Algorithm SHA256).Hash -ne $h.ToUpper()) { Write-Host "壞檔：$f" }
   }
   # 2) 合併
   cmd /c copy /b part-00+part-01+part-02 full.zip
   # 3) 解壓
   tar -xf full.zip
   # 4) PE 驗證（關鍵一步）
   node tools\pe-verify.mjs win-unpacked
   ```
5. 任務才算完成：`pe-verify` 必須 **7/7 PASS**。

---

## 九、建置後自我測試

```powershell
.\win-unpacked\"TikTok LIVE 智慧直播助手.exe" --selftest --out selftest.md
echo $LASTEXITCODE   # 0 = 無 FAIL；2 = 有 FAIL；1 = 崩潰
```

在 Windows 上，原本 `NOT_TESTED` 的項目（系統語音、DPAPI、實機事件）預期會轉為 `REAL_PASS` 或 `FAIL`；
請把結果更新回 `TEST_MATRIX.md`，**不要直接沿用本包內的舊結果**。

---

## 十、常見錯誤

| 症狀 | 原因 | 解法 |
| --- | --- | --- |
| electron-builder `Killed` | 輸出到 tmpfs 或記憶體不足 | 改 `--config.directories.output=/var/tmp/...` |
| `Cannot find module 'axios'` 等 ESM 錯誤 | 主程序被打成 ESM | 確認 `scripts/build-main.mjs` 使用 `--format=cjs` |
| 前端白畫面 | `dist/web` 被清空或路徑錯 | 重跑 `npm run build:web` |
| 圖層網址在 LIVE Studio 失效 | 權杖被輪換 | 確認 `TLA_ROTATE_OVERLAY_TOKEN` 未開啟 |
| EXE 無法啟動、缺 dll | 只拿出 exe，沒整包解壓 | 整包解壓後再執行 |

## 1.0.2 更新

目前的實作、驗證結果及未完成項目見 [版本驗證與交接](docs/10-版本驗證與交接.md)。本頁前文保留原交接內容。
