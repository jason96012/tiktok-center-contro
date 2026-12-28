import { audioRouter } from './services/audio.js';
import { pearManager } from './services/pear-manager.js';
import path from 'node:path';
import fs from 'node:fs';
import { settings } from './services/settings.js';
import { vault } from './services/vault.js';
import { assets } from './services/assets.js';
import { songQueue } from './services/queue.js';
import { runtime } from './services/runtime.js';
import { watchdog } from './services/watchdog.js';
import { logger } from './services/logger.js';
import { dataRoot, ensureDirs, setDataRoot } from './services/paths.js';
import { startServer, type ServerHandle } from './services/server.js';
import { DEFAULT_PORT } from '../shared/defaults.js';
import { getOrCreateOverlayToken } from './services/overlays.js';

/**
 * 共用啟動流程（Electron 與無頭模式共用）
 * 讓「桌面版」與「測試 / 預覽模式」跑完全相同的程式碼，避免測試環境與正式環境行為不一致。
 */

export interface BootOptions {
  dataDir?: string;
  webRoot: string;
  port?: number;
  safeStorage?: Parameters<typeof vault.init>[0];
  headless?: boolean;
}

export interface BootResult {
  server: ServerHandle;
  url: string;
  overlayUrl: string;
  dataDir: string;
  logFile: string;
}

export async function boot(options: BootOptions): Promise<BootResult> {
  if (options.dataDir) setDataRoot(options.dataDir);
  ensureDirs();

  vault.init(options.safeStorage);
  settings.load();
  audioRouter.apply(settings.get().audio);
  assets.load();
  songQueue.load();

  if (settings.recovered) {
    logger.warn('boot', '設定檔已自動還原（不影響使用）');
  }

  // 圖層權杖固定不變（LIVE Studio／OBS 記住的網址才不會在下次啟動時失效）
  const overlayToken = getOrCreateOverlayToken(process.env.TLA_ROTATE_OVERLAY_TOKEN === '1');

  const server = await startServer({
    webRoot: options.webRoot,
    preferredPort: options.port ?? Number(process.env.TLA_PORT ?? DEFAULT_PORT),
    overlayToken
  });

  seedDefaults();
  runtime.pushStatus();
  watchdog.start();

  // 啟動時自動備份設定，避免使用者手動改壞
  try {
    const { createBackup } = await import('./services/backup.js');
    createBackup(false);
  } catch {
    /* 備份失敗不影響啟動 */
  }

  const url = `http://127.0.0.1:${server.port}/?t=${server.token}`;
  const overlayUrl = `http://127.0.0.1:${server.port}/overlay/view.html?t=${server.overlayToken}`;
  logger.info('boot', `啟動完成：${url.replace(server.token, '***')}（資料目錄 ${dataRoot()}）`);
  logger.info('boot', `圖層固定網址：${overlayUrl.replace(server.overlayToken, '***')}`);

  // 若已完成精靈且設定為自動連線，直接啟動助手（真正的「一鍵開播」）
  const s = settings.get();
  if (!options.headless && s.youtube.enabled) void pearManager.start();
  if (s.wizardCompleted && s.tiktok.autoConnect && s.tiktok.username) {
    runtime.start().catch((err) => logger.warn('boot', `自動啟動直播助手失敗：${String(err)}`));
  }

  return { server, url, overlayUrl, dataDir: dataRoot(), logFile: logger.fileLocation() };
}

export function shutdown(): void {
  watchdog.stop();
  pearManager.stop();
  void runtime.stop();
  settings.persistNow();
  logger.info('boot', '程式準備結束');
}

/**
 * 首次啟動的預設素材與動畫規則
 * 素材與音效皆為本專案原創（程式即時合成），沒有授權問題。
 */
function seedDefaults(): void {
  const s = settings.get();

  if (s.animations.length === 0) {
    settings.patch({
      animations: [
        { id: 'default-member', name: '一般觀眾進場', enabled: true, trigger: 'member', matchViewer: '', matchGift: '', minGiftCount: 0, assetId: '', position: 'top', scale: 100, durationSec: 4, volume: 60, cooldownSec: 5, priority: 40 },
        { id: 'default-vip', name: 'VIP 進場', enabled: true, trigger: 'vip_member', matchViewer: '', matchGift: '', minGiftCount: 0, assetId: '', position: 'center', scale: 110, durationSec: 6, volume: 70, cooldownSec: 10, priority: 90 },
        { id: 'default-gift', name: '送禮特效', enabled: true, trigger: 'gift', matchViewer: '', matchGift: '', minGiftCount: 1, assetId: '', position: 'center', scale: 100, durationSec: 5, volume: 80, cooldownSec: 3, priority: 70 },
        { id: 'default-follow', name: '追蹤通知', enabled: true, trigger: 'follow', matchViewer: '', matchGift: '', minGiftCount: 0, assetId: '', position: 'bottom', scale: 90, durationSec: 4, volume: 50, cooldownSec: 5, priority: 50 }
      ]
    });
    logger.info('boot', '已建立預設動畫規則（內建原創動畫）');
  }

  // 匯入預設音效（僅第一次）
  if (assets.list().length === 0) {
    const candidates = [
      path.join(process.cwd(), 'resources', 'default-assets'),
      path.join(__dirname, '..', 'resources', 'default-assets'),
      path.join(__dirname, '..', '..', 'resources', 'default-assets')
    ];
    const dir = candidates.find((candidate) => fs.existsSync(candidate));
    if (dir) {
      for (const name of fs.readdirSync(dir)) {
        if (!/\.(wav|mp3|gif|png|mp4|webm|json)$/i.test(name)) continue;
        try {
          assets.save(name, fs.readFileSync(path.join(dir, name)));
        } catch (err) {
          logger.warn('boot', `預設素材匯入失敗（${name}）：${String(err)}`);
        }
      }
      logger.info('boot', '已匯入預設音效素材（原創）');
    }
  }
}

/** 確保 dist/web 存在（開發模式下會提示先建置） */
export function resolveWebRoot(baseDir: string): string {
  const candidates = [path.join(baseDir, 'web'), path.join(baseDir, '..', 'web'), path.join(process.cwd(), 'dist', 'web')];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
  }
  return candidates[0]!;
}
