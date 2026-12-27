import { build } from 'esbuild';
import path from 'node:path';

const root = process.cwd();

/** 建置測試用 bundle（與正式程式同一份原始碼） */
await build({
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  entryPoints: [path.join(root, 'electron/testkit.ts')],
  outfile: path.join(root, 'dist/test/testkit.js'),
  external: ['electron', 'original-fs', 'ws', 'obs-websocket-js', 'tiktok-live-connector'],
  logLevel: 'error'
});
console.log('測試 bundle 完成 → dist/test/testkit.js');
