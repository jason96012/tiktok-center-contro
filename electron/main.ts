import { pearManager } from './services/pear-manager.js';
import { parse as parseYaml } from 'yaml';
import { updater } from './services/updater.js';
import { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell, safeStorage, net, ipcMain, screen } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { boot, shutdown, resolveWebRoot } from './bootstrap.js';
import { logger } from './services/logger.js';
import { settings } from './services/settings.js';
import { runtime } from './services/runtime.js';
import { setDataRoot, dataRoot, logsDir, backupsDir } from './services/paths.js';
import { isSelfTestInvocation, runSelfTestCli } from './selftest-cli.js';
import type { ServerHandle } from './services/server.js';

/**
 * Electron 主程序
 * 零技術門檻設計：
 *  - 單一實例（避免重複啟動互相搶連接埠）
 *  - 系統匣常駐，關閉視窗＝縮到系統匣，直播不中斷
 *  - 隱藏的音訊主機視窗（播放語音、音樂、音效），關閉主視窗也能繼續播音
 *  - DPI 縮放、深淺色、開機自動啟動
 *  - 更新失敗自動回滾（見 updater 說明）
 */

let mainWindow: BrowserWindow | null = null;
let audioWindow: BrowserWindow | null = null;
let youtubeFallbackWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: ServerHandle | null = null;
let appUrl = '';
let quitting = false;
let audioRecoveryTimer: NodeJS.Timeout | undefined;
let audioRecoveryAttempts = 0;

// 音訊主機需要在沒有使用者手勢的情況下播放語音（直播場景必須）
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');

/** 更新回滾：記錄「啟動前版本」，若新版本 3 次內未成功啟動就回滾 */
const STARTUP_MARKER = () => path.join(dataRoot(), 'runtime', 'startup.json');

function markStartup(): void {
  try {
    const marker = STARTUP_MARKER();
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    const previous = fs.existsSync(marker) ? (JSON.parse(fs.readFileSync(marker, 'utf8')) as { attempts: number }) : null;
    const attempt = (previous?.attempts ?? 0) + 1;
    fs.writeFileSync(marker, JSON.stringify({ attempt, version: app.getVersion(), at: Date.now() }));
    if (attempt > 3) {
      logger.error('updater', '偵測到新版本連續 3 次無法正常啟動，標記為需要回滾');
      fs.writeFileSync(marker, JSON.stringify({ attempt: 0, version: app.getVersion(), rollbackRequested: true }));
    }
  } catch {
    /* noop */
  }
}

function markStartupSuccess(): void {
  try {
    fs.writeFileSync(STARTUP_MARKER(), JSON.stringify({ attempt: 0, version: app.getVersion(), ok: true, at: Date.now() }));
  } catch {
    /* noop */
  }
}

function createMainWindow(): void {
  const display = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.min(1480, Math.max(1180, display.width - 120)),
    height: Math.min(940, Math.max(760, display.height - 80)),
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#0a0b10',
    title: 'TikTok LIVE 智慧直播助手',
    icon: nativeImage.createFromPath(path.join(__dirname, '..', 'web', 'icon.png')),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    markStartupSuccess();
  });

  void mainWindow.loadURL(appUrl);

  // 外部連結一律用系統瀏覽器開啟，不在應用程式內開啟（安全）
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isConsoleUrl(url)) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });

  // 關閉＝縮到系統匣，避免使用者誤關造成直播中斷
  mainWindow.on('close', (event) => {
    if (!quitting && settings.get().autoLaunch !== undefined) {
      event.preventDefault();
      mainWindow?.hide();
      tray?.displayBalloon?.({ title: '直播助手仍在執行', content: '程式已縮到右下角系統匣，直播不會中斷。' });
    }
  });
}

function scheduleAudioRecovery(): void {
  if (quitting || !server || audioRecoveryTimer) return;
  if (audioRecoveryAttempts >= 3) {
    logger.warn('main', '音訊視窗重新啟動三次仍未恢復，請重新啟動直播助手');
    return;
  }
  audioRecoveryAttempts += 1;
  audioRecoveryTimer = setTimeout(() => {
    audioRecoveryTimer = undefined;
    if (!quitting && !audioWindow) createAudioWindow();
  }, 1500 * audioRecoveryAttempts);
}

function createAudioWindow(): void {
  /**
   * 音樂播放器視窗「必須可見」：
   * 依 YouTube 官方規範，不得用隱藏或 1×1 的播放器提供背景音訊。
   * 因此這個視窗是可見的（可縮小到角落、可最小化），使用者能隨時看到正在播放的內容。
   */
  audioWindow = new BrowserWindow({
    width: 560,
    height: 620,
    minWidth: 340,
    minHeight: 300,
    show: true,
    skipTaskbar: false,
    title: '音樂播放器與音訊主機（請保持開啟）',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  const window = audioWindow;
  const stable = setTimeout(() => {
    if (runtime.isAudioHostConnected()) audioRecoveryAttempts = 0;
  }, 30_000);
  window.webContents.on('render-process-gone', () => {
    if (!quitting && !window.isDestroyed()) window.destroy();
  });
  window.on('closed', () => {
    clearTimeout(stable);
    audioWindow = null;
    scheduleAudioRecovery();
  });
  void window.loadURL(`http://127.0.0.1:${server?.port}/audio-host.html?t=${server?.audioToken}`).catch(() => {
    if (!quitting && !window.isDestroyed()) window.destroy();
  });
  window.setMenuBarVisibility(false);
}

/**
 * 程式內建 YouTube 官方網頁播放備援視窗（合規處理 Error 101 / 150）。
 * 保持 sandbox / contextIsolation / webSecurity 開啟，不下載、不繞過任何限制。
 */
function openYouTubeFallbackWindow(videoId: string, title: string): void {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  if (!youtubeFallbackWindow || youtubeFallbackWindow.isDestroyed()) {
    youtubeFallbackWindow = new BrowserWindow({
      width: 854,
      height: 520,
      minWidth: 420,
      minHeight: 300,
      backgroundColor: '#0f0f0f',
      title: `YouTube 官方播放器 - ${title}`,
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });
    youtubeFallbackWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    youtubeFallbackWindow.on('closed', () => {
      youtubeFallbackWindow = null;
    });
  } else {
    youtubeFallbackWindow.setTitle(`YouTube 官方播放器 - ${title}`);
    youtubeFallbackWindow.show();
  }
  void youtubeFallbackWindow.loadURL(watchUrl);
  logger.info('music', `已於程式內建官方視窗開啟：${watchUrl}`);
}

runtime.on('youtube.fallback', (payload: { videoId: string; title: string }) => {
  if (!quitting) openYouTubeFallbackWindow(payload.videoId, payload.title);
});

function createTray(): void {
  const iconPath = path.join(__dirname, '..', 'web', 'icon.png');
  const image = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(image);
  tray.setToolTip('TikTok LIVE 智慧直播助手');
  rebuildTrayMenu();
  tray.on('double-click', () => showMainWindow());
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const running = runtime.isRunning();
  const menu = Menu.buildFromTemplate([
    { label: '開啟控制台', click: () => showMainWindow() },
    { type: 'separator' },
    {
      label: running ? '停止直播助手' : '開始直播助手',
      click: () => {
        void (async () => {
          if (runtime.isRunning()) await runtime.stop();
          else await runtime.start();
          rebuildTrayMenu();
        })();
      }
    },
    { label: '開啟圖層網址', click: () => showMainWindow() },
    { type: 'separator' },
    { label: '診斷與修復中心', click: () => showMainWindow('/diagnostics') },
    { label: '使用說明', click: () => showMainWindow('/help') },
    {
      label: '結束程式',
      click: () => {
        quitting = true;
    updater.stop();
        shutdown();
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function showMainWindow(route?: string): void {
  if (!mainWindow) return;
  if (route) void mainWindow.loadURL(`${appUrl}#${route}`);
  mainWindow.show();
  mainWindow.focus();
}

async function start(): Promise<void> {
  setDataRoot(app.getPath('userData'));

  updater.setLiveGuard(() => runtime.blocksUpdateRestart());
  if (app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_FILE) {
    const installDir = path.dirname(process.execPath);
    const metadata = path.join(process.resourcesPath, 'app-update.yml');
    try {
      const installed = fs.readdirSync(installDir).some((name) => /^Uninstall .+\.exe$/i.test(name));
      const config = parseYaml(fs.readFileSync(metadata, 'utf8')) as { publisherName?: unknown };
      const publisher = Array.isArray(config.publisherName) ? config.publisherName : [config.publisherName];
      if (installed && publisher.length && publisher.every((name) => typeof name === 'string' && name.trim())) {
        const { NsisUpdater } = await import('electron-updater');
        updater.attachBackend(new NsisUpdater({
          provider: 'github', owner: 'jason96012', repo: 'tiktok-center-contro', private: false
        }));
      }
    } catch (error) {
      logger.warn('updater', `無法啟用已簽章的 NSIS 更新：${String(error)}`);
    }
  }
  updater.start();

  pearManager.downloadFetch = (input, init) => net.fetch(input, init);
  const result = await boot({
    webRoot: resolveWebRoot(path.join(__dirname)),
    port: 17777,
    safeStorage: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: (plain: string) => safeStorage.encryptString(plain),
      decryptString: (buf: Buffer) => safeStorage.decryptString(buf)
    }
  });
  server = result.server;
  appUrl = result.url;

  createMainWindow();
  createAudioWindow();
  createTray();
  markStartup();

  // 開機自動啟動（依設定）
  app.setLoginItemSettings({ openAtLogin: settings.get().autoLaunch, args: ['--hidden'] });

  logger.info('main', `桌面版啟動完成，資料目錄：${dataRoot()}`);
}

/**
 * 一鍵驗證模式：不開視窗、不常駐，跑完自我測試就結束。
 * 給「Windows 一鍵驗證工具」與技術人員使用（app.exe --selftest）。
 */
if (isSelfTestInvocation(process.argv)) {
  app.whenReady().then(async () => {
    const code = await runSelfTestCli(process.argv);
    app.exit(code);
  });
} else {
app.requestSingleInstanceLock();
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.tiktoklive.assistant');
    try {
      await start();
    } catch (err) {
      logger.error('main', `啟動失敗：${String((err as Error)?.stack ?? err)}`);
      dialog.showErrorBox(
        '無法啟動直播助手',
        '程式啟動時發生問題，請嘗試以下方法：\n\n1. 關閉本程式後重新開啟\n2. 確認磁碟還有 500MB 以上空間\n3. 若仍失敗，重新執行安裝程式並選擇「修復」\n\n技術細節已寫入：' +
          path.join(logsDir(), 'app-*.log')
      );
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    // 系統匣常駐，不隨視窗關閉而結束（Windows 直播不中斷）
  });

  app.on('before-quit', () => {
    quitting = true;
    updater.stop();
    if (audioRecoveryTimer) clearTimeout(audioRecoveryTimer);
    shutdown();
  });
}
}

/* --------------------------- IPC（白名單） --------------------------- */

function isConsoleUrl(value: string): boolean {
  if (!appUrl) return false;
  try {
    const url = new URL(value);
    return url.origin === new URL(appUrl).origin && (url.pathname === '/' || url.pathname === '/index.html');
  } catch {
    return false;
  }
}

function handleConsoleRequest<Args extends unknown[], Result>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Result
): void {
  ipcMain.handle(channel, (event, ...args: Args) => {
    if (event.sender !== mainWindow?.webContents ||
        event.senderFrame !== event.sender.mainFrame ||
        !isConsoleUrl(event.senderFrame?.url ?? '')) {
      throw new Error('此頁面無法執行桌面操作');
    }
    return handler(event, ...args);
  });
}


handleConsoleRequest('app:open-external', async (_event, url: string) => {
  if (/^https?:\/\//.test(url)) await shell.openExternal(url);
});

handleConsoleRequest('app:show-item', async (_event, target: string) => {
  if (typeof target !== 'string') return;
  const resolved = fs.existsSync(target) ? fs.realpathSync.native(target) : null;
  const root = fs.existsSync(dataRoot()) ? fs.realpathSync.native(dataRoot()) : null;
  if (!resolved || !root) return;
  const relative = path.relative(root, resolved);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)) {
    shell.showItemInFolder(resolved);
  }
});

handleConsoleRequest('app:quit', () => {
  quitting = true;
  shutdown();
  app.quit();
});

handleConsoleRequest('app:restart', () => {
  quitting = true;
  app.relaunch();
  app.exit(0);
});

handleConsoleRequest('app:info', () => ({
  version: app.getVersion(),
  dataDir: dataRoot(),
  logDir: logsDir(),
  backupDir: backupsDir(),
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome
}));

handleConsoleRequest('app:set-auto-launch', (_event, enabled: boolean) => {
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), args: ['--hidden'] });
  settings.patch({ autoLaunch: Boolean(enabled) });
  return { ok: true };
});

handleConsoleRequest('app:choose-file', async (_event, kind: string) => {
  if (kind !== 'import-backup') return { ok: false };
  const result = await dialog.showOpenDialog({
    title: '選擇要還原的備份檔',
    defaultPath: backupsDir(),
    filters: [{ name: '備份檔', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false };
  return { ok: true, file: result.filePaths[0] };
});

handleConsoleRequest('app:save-text', async (_event, payload: { defaultName: string; content: string }) => {
  const target = await dialog.showSaveDialog({
    title: '儲存檔案',
    defaultPath: path.join(app.getPath('desktop'), payload.defaultName),
    filters: [{ name: '文字檔', extensions: ['txt'] }]
  });
  if (target.canceled || !target.filePath) return { ok: false };
  fs.writeFileSync(target.filePath, payload.content, 'utf8');
  return { ok: true, file: target.filePath };
});

handleConsoleRequest('app:check-updates', () => ({
  ok: false,
  message: '此版本尚未設定更新服務',
  detail: `目前版本為 ${app.getVersion()}。請從原交付管道取得新版與 SHA-256 校驗值。`
}));
