import { build } from 'esbuild';
import { rmSync } from 'node:fs';

/**
 * 主程序建置：把 TypeScript 主程序打包成 CJS。
 * external 套件（electron / ws / obs-websocket-js / tiktok-live-connector）
 * 保持外部，由 electron-builder 一併打包進 asar，避免原生模組與動態載入問題。
 */

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  external: ['electron', 'original-fs', 'electron-updater', 'ws', 'obs-websocket-js', 'tiktok-live-connector']
};

rmSync('dist/main', { recursive: true, force: true });

await build({
  ...shared,
  entryPoints: {
    main: 'electron/main.ts',
    headless: 'electron/headless.ts',
    preload: 'electron/preload.ts'
  },
  outdir: 'dist/main',
  outExtension: { '.js': '.js' }
});

console.log('主程序建置完成 → dist/main');
