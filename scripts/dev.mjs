/**
 * 開發模式：建置主程序與前端後直接啟動 Electron。
 * 使用者不需要使用這個檔案（正式安裝版直接雙擊捷徑即可）。
 */
import { spawn } from 'node:child_process';

const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 失敗 (${code})`))));
  });

await run('node', ['scripts/build-main.mjs']);
await run('npx', ['vite', 'build']);
await run('npx', ['electron', '.']);
