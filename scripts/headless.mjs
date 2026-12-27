/**
 * 無頭啟動（測試 / 瀏覽器預覽用）：先建置，再啟動本機服務。
 */
import { spawn } from 'node:child_process';

const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 失敗 (${code})`))));
  });

if (process.argv.includes('--build')) {
  await run('node', ['scripts/build-main.mjs']);
  await run('npx', ['vite', 'build']);
}

const child = spawn('node', ['dist/main/headless.js'], { stdio: 'inherit', env: process.env, shell: process.platform === 'win32' });
child.on('exit', (code) => process.exit(code ?? 0));
