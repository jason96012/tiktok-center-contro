/**
 * 把要交付的檔案放進 dist/web/downloads，讓本機服務直接提供下載
 * （dist/ 不會進版本庫，重建前端後再跑一次即可）
 *
 * 用法：node scripts/publish-downloads.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const target = path.join(root, 'dist', 'web', 'downloads');
fs.mkdirSync(target, { recursive: true });

// Windows 免安裝版 ZIP 太大（156 MB），不放在版本庫；
// 若你已經用 npm run dist:win:zip 產出，它會在 release/ 這裡被一起發布。
const sources = [
  ['release', '交付包-直播助手-1.0.0.zip'],
  ['release', 'TikTokLiveAssistant-1.0.0-source.zip'],
  ['release', 'TikTokLiveAssistant-1.0.0-win-unpacked.zip']
];

let copied = 0;
for (const [dir, name] of sources) {
  const from = path.resolve(root, dir, name);
  if (!fs.existsSync(from)) {
    console.log(`跳過（找不到）：${from}`);
    continue;
  }
  fs.copyFileSync(from, path.join(target, name));
  const mb = (fs.statSync(from).size / 1024 / 1024).toFixed(1);
  console.log(`已發布：${name}（${mb} MB）`);
  copied += 1;
}
console.log(`完成，共 ${copied} 個檔案 → ${path.relative(root, target)}`);
