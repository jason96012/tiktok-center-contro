import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: '/',
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'shared'),
      '@': resolve(__dirname, 'src')
    }
  },
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: false,
    rollupOptions: {
      input: {
        console: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay/view.html'),
        audioHost: resolve(__dirname, 'audio-host.html')
      }
    }
  },
  server: { port: 5173, strictPort: true }
});
