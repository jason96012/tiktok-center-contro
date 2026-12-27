/**
 * 打包 ZIP + SHA-256（Windows 直接雙擊 npm run dist:win:zip 即可）
 *
 * 為什麼要有這個腳本：
 *  - 不能只給使用者一個 exe（缺少 dll／resources 會直接開不起來），所以一律打包整個資料夾。
 *  - 使用者需要能自行核對檔案有沒有被動過，所以同時產生 SHA-256。
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const releaseDir = path.join(root, 'release');
const unpacked = path.join(releaseDir, 'win-unpacked');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (!fs.existsSync(unpacked)) {
  console.error('找不到 release/win-unpacked，請先執行 electron-builder --win --dir');
  process.exit(1);
}

const zipName = `TikTokLiveAssistant-${pkg.version}-win-unpacked.zip`;
const zipPath = path.join(releaseDir, zipName);
if (fs.existsSync(zipPath)) fs.rmSync(zipPath);

const isWindows = process.platform === 'win32';
if (isWindows) {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${unpacked}\\*' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`
    ],
    { stdio: 'inherit' }
  );
} else {
  execFileSync('zip', ['-qr', zipPath, 'win-unpacked'], { cwd: releaseDir, stdio: 'inherit' });
}

const hash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
const sizeMb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
const lines = [
  `檔案：${zipName}`,
  `大小：${sizeMb} MB`,
  `SHA-256：${hash}`,
  `產生時間：${new Date().toISOString()}`,
  '',
  '核對方式（Windows PowerShell）：',
  `  Get-FileHash ".\\${zipName}" -Algorithm SHA256`,
  ''
];
const sumPath = path.join(releaseDir, `${zipName}.sha256.txt`);
fs.writeFileSync(sumPath, lines.join('\r\n'), 'utf8');

console.log('');
console.log(`已產生：${zipName}（${sizeMb} MB）`);
console.log(`SHA-256：${hash}`);
console.log(`核對檔：${path.basename(sumPath)}`);
console.log('提醒：請整包解壓縮後再執行，不要只把 exe 拿出來（缺少 dll 會開不起來）。');
