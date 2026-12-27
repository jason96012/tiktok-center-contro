import path from 'node:path';
import { boot, shutdown, resolveWebRoot } from './bootstrap.js';
import { logger } from './services/logger.js';

/**
 * 無頭模式：不開 Electron 視窗，只啟動本機服務。
 * 用途：自動化測試、壓力測試、以及在瀏覽器中預覽控制台。
 * 正式使用者一律透過桌面版啟動，不會看到這個入口。
 */

async function main(): Promise<void> {
  process.env.TLA_HEADLESS = '1';
  const webRoot = resolveWebRoot(path.join(__dirname));
  const result = await boot({
    webRoot,
    port: Number(process.env.TLA_PORT ?? 17777),
    dataDir: process.env.TLA_DATA_DIR,
    headless: true
  });

  // 給測試與外部工具讀取的啟動資訊（含權杖，僅本機可讀）
  process.stdout.write(
    `\nTLA_READY ${JSON.stringify({
      url: result.url,
      port: result.server.port,
      dataDir: result.dataDir,
      overlayUrl: result.overlayUrl,
      audioUrl: `http://127.0.0.1:${result.server.port}/audio-host.html?t=${result.server.audioToken}`
    })}\n`
  );

  const stop = async (signal: string): Promise<void> => {
    logger.info('headless', `收到 ${signal}，準備關閉`);
    shutdown();
    await result.server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('tla:quit' as never, () => void stop('quit'));
  process.on('uncaughtException', (err) => {
    logger.error('headless', `未預期的錯誤（已記錄，服務繼續執行）：${String(err?.stack ?? err)}`);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('headless', `未處理的 Promise 錯誤（已記錄）：${String(reason)}`);
  });
}

void main().catch((err) => {
  logger.error('headless', `啟動失敗：${String(err?.stack ?? err)}`);
  process.exit(1);
});
