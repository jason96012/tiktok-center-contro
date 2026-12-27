# 最終整合驗收報告（FINAL_ACCEPTANCE.md）

- **分支**：`arena/c2c07668-tiktok-center-contro`
- **功能凍結基準**：`6fe8f10`
- **Pull Request**：PR #1（`OPEN`，未合併，未修改 `main` 或 `development/1.0.5`）
- **日期**：2026-12-27

## 一、自動化驗證總覽

| 項目 | 結果 | 證據 |
| --- | --- | --- |
| `npm run typecheck` | **PASS** | `6fe8f10` 零型別錯誤 |
| `npm run build` | **PASS** | `dist/main` 與 `dist/web` 完整建置 |
| `npm test`（完整單元 + 整合測試） | **PASS（73/73）** | 含 P0-01～P1-03、TTS FIFO、三通道音量、Pear Desktop、權限矩陣與 1,000 筆混合事件壓力測試 |
| Windows 打包（含可攜式 Pear Desktop v3.12.1 + MIT 授權） | **PASS（`fe2e1d7`）** / **IN_PROGRESS（`6fe8f10`）** | Run [`52124487666`](https://github.com/jason96012/tiktok-center-contro/actions/runs/52124487666)（success）、Run [`52125601813`](https://github.com/jason96012/tiktok-center-contro/actions/runs/52125601813)（in_progress） |
| Chromium 動畫回歸測試 | **PASS（`53ac462`）** / **IN_PROGRESS（`6fe8f10`）** | Run [`52125301791`](https://github.com/jason96012/tiktok-center-contro/actions/runs/52125301791)（success）、Run [`52125607889`](https://github.com/jason96012/tiktok-center-contro/actions/runs/52125607889)（in_progress） |

## 二、點歌權限與規則系統驗收矩陣

| 檢查項目 | 狀態 | 說明 |
| --- | --- | --- |
| 唯一權威設定來源 `song-permissions.json` | **PASS** | 已移除 `SongPermissions.tsx` 獨立 `localStorage` |
| HTTP API 權杖與驗證（`GET/POST /api/song-permissions`, `/reset`, `/simulate`） | **PASS** | 已接入 `electron/services/server.ts`，沿用既有權杖與 DNS rebinding 防護 |
| 模擬測試不消耗正式權限／不修改佇列 | **PASS** | `/api/song-permissions/simulate` 呼叫 `checkPermission` 且未傳入 `consumeGrant: true` |
| 身分矩陣、`UNKNOWN` 不推定、黑名單優先、主播最高權限 | **PASS** | 已由 `tests/unit.test.mjs` test 71 驗證 |
| 送禮解鎖預設關閉、去重、連擊結束條件、消耗上限 | **PASS** | 已由 `tests/unit.test.mjs` test 72 與 `runtime.ts` `case 'gift'` 驗證 |
| 投票跳歌綁定歌曲 ID、切歌自動重置 | **PASS** | `castVoteSkip(uniqueId, songId)` 已由 test 72 驗證 |
| 中英文指令解析與 1,000 筆混合事件壓力測試 | **PASS** | 已由 `tests/unit.test.mjs` test 73 驗證 |
| `runtime.ts` 正式攔截（`skip`/`pause`/`resume`/`clear`/`volume`/`vote_skip`） | **PASS** | 通過後端權限檢查才可執行 |
| `priority` / `insert_now` / `cancel_own` / `remove_other` / `query_*` 全數由新引擎統一分派 | **PARTIAL** | 權限矩陣與指令解析已支援；部分操作目前仍透過既有 `handleCommentCommand` 處理 |

## 三、Pear Desktop 整合與 Windows 發行包

- **已驗證開源播放器**：`pear-devs/pear-desktop` `v3.12.1`（MIT 授權）
- **可攜式打包**：`.github/workflows/build-windows.yml` 下載並解壓縮 `youtube-music-3.12.1-x64.nsis.7z` 至 `resources/pear-desktop/`，並一併納入 MIT `LICENSE` 與 `THIRD_PARTY_NOTICE.txt`。
- **`electron-builder.yml`**：已設定 `extraResources` 打包 `resources/pear-desktop`。
- **下載與 SHA256SUMS.txt**：請至上述成功的 GitHub Actions Run [`52124487666`](https://github.com/jason96012/tiktok-center-contro/actions/runs/52124487666) 或待完成的 [`52125601813`](https://github.com/jason96012/tiktok-center-contro/actions/runs/52125601813) 下載 `windows-installers` 產物（內含 `.exe`、免安裝 `.zip` 與 `SHA256SUMS.txt`）。

## 四、誠實保留之實機驗收項目（`NOT_VERIFIED`）

以下項目受限於 Linux 無桌面／無真實帳號環境，**不以模擬測試代替真實驗收**：
- Windows 10/11 實機解壓執行免安裝 ZIP 與安裝程式。
- Pear Desktop 實機自動啟動、真實音訊輸出與連續 20 首歌播放（含 Error 101/150 受限曲目）。
- 音樂／進場與送禮音效／TTS 三通道在 TikTok LIVE Studio 與 OBS 的同時輸出品質。
- 真實 TikTok 直播間連線、觀眾身分（粉絲／粉絲團／訂閱／管理員）與真實送禮解鎖。
- Windows DPAPI `safeStorage` 執行期加解密驗證。
