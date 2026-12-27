import { pearManager } from './pear-manager.js';
import { audioRouter } from './audio.js';
import { animations } from './animations.js';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import { assets } from './assets.js';
import { dataRoot, settingsFile } from './paths.js';
import { logger, redact } from './logger.js';
import { settings } from './settings.js';
import { vault } from './vault.js';
import { youtube } from './youtube.js';
import { obs } from './obs.js';
import { runtime } from './runtime.js';
import { songsSnapshot } from './queue-helpers.js';
import { watchdog } from './watchdog.js';
import { APP_VERSION } from '../../shared/defaults.js';
import type { DiagnosticCheck, DiagnosticsReport } from '../../shared/types.js';

/**
 * 一鍵診斷：以「一般人看得懂」的方式檢查所有環節，並給出修復步驟。
 * 匯出的報告會自動遮蔽金鑰與個資（logger.redact）。
 */

export async function runDiagnostics(port: number): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheck[] = [];

  const add = (check: DiagnosticCheck): void => {
    checks.push(check);
  };

  // 1. 資料夾寫入權限
  try {
    const probe = `${dataRoot()}/.write-test`;
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    add({ id: 'storage-write', title: '設定資料夾', status: 'pass', detail: `可以正常寫入：${dataRoot()}` });
  } catch (err) {
    add({
      id: 'storage-write',
      title: '設定資料夾',
      status: 'fail',
      detail: `無法寫入設定資料夾（${String(err)}）`,
      fix: '請確認磁碟空間足夠，或關閉防毒軟體對本程式資料夾的鎖定後重試'
    });
  }

  // 2. 設定檔
  try {
    const exists = fs.existsSync(settingsFile());
    add({
      id: 'settings-file',
      title: '設定檔',
      status: exists ? 'pass' : 'warn',
      detail: exists ? '設定檔存在且可讀取' : '尚未建立設定檔（第一次使用時會自動建立）'
    });
  } catch (err) {
    add({ id: 'settings-file', title: '設定檔', status: 'fail', detail: String(err), fix: '請按「還原預設設定」' });
  }

  // 3. 本機連接埠（只檢查 localhost，未對外開放）
  const portOk = await checkLocalPort(port);
  add({
    id: 'local-port',
    title: '本機服務',
    status: portOk ? 'pass' : 'fail',
    detail: portOk ? `本機服務運作中（僅限這台電腦，127.0.0.1:${port}）` : '本機服務沒有回應',
    fix: portOk ? undefined : '請關閉本程式後重新開啟，系統會自動換一個可用連接埠'
  });

  // 4. 網路連線
  const online = await checkOnline();
  add({
    id: 'network',
    title: '網路連線',
    status: online ? 'pass' : 'fail',
    detail: online ? '可以連上外部服務' : '目前無法連上外部網路',
    fix: online ? undefined : '請檢查 Wi-Fi 或網路線，並確認防火牆沒有阻擋本程式'
  });

  const pear = pearManager.status();
  add({
    id: 'pear',
    title: 'Pear Desktop 點歌',
    status: !settings.get().youtube.enabled ? 'skipped' : pear.connected ? 'pass' : 'warn',
    detail: pear.connected ? '免 API 金鑰的本機搜尋服務已連線'
      : pear.lastError ?? (pear.running ? '播放器正在等待 API 回應' : '播放器尚未連線'),
    fix: pear.connected ? undefined : '到「音樂播放器」檢查狀態或執行一鍵修復'
  });
  if (!pear.connected && vault.has('youtubeApiKey')) {
    const result = await youtube.testApiKey(vault.get('youtubeApiKey'));
    add({ id: 'youtube-key', title: 'YouTube 備援搜尋', status: result.ok ? 'pass' : 'warn', detail: result.message });
  }

  // 6. 語音
  const ttsStats = runtime.status().tts;
  add({
    id: 'tts',
    title: '語音朗讀',
    status: settings.get().tts.enabled ? (ttsStats.health === 'ok' ? 'pass' : 'warn') : 'skipped',
    detail: settings.get().tts.enabled
      ? `目前使用引擎：${ttsStats.engine}${vault.has('googleTtsApiKey') ? '（已設定 Google 金鑰）' : '（免金鑰備援）'}`
      : '語音朗讀已關閉',
    fix:
      settings.get().tts.enabled && ttsStats.engine !== 'google' && !vault.has('googleTtsApiKey')
        ? '想要更好聽的女聲，可設定 Google 或 Microsoft 語音金鑰（非必要）'
        : undefined
  });

  // 7. OBS
  const obsStatus = obs.status();
  add({
    id: 'obs',
    title: 'OBS 連線',
    status: !settings.get().obs.enabled ? 'skipped' : obsStatus.state === 'connected' ? 'pass' : 'warn',
    detail: !settings.get().obs.enabled ? 'OBS 整合已關閉（使用 TikTok LIVE Studio 時可略過）' : obsStatus.detail,
    fix:
      settings.get().obs.enabled && obsStatus.state !== 'connected'
        ? '請開啟 OBS → 工具 → WebSocket 伺服器設定 → 勾選啟用，然後按「重新連線」'
        : undefined
  });

  // 8. 素材
  const assetList = assets.list();
  add({
    id: 'assets',
    title: '動畫素材',
    status: assetList.length > 0 ? 'pass' : 'warn',
    detail:
      assetList.length > 0
        ? `已載入 ${assetList.length} 個素材（共 ${Math.round(assets.totalBytes() / 1024 / 1024)} MB）`
        : '尚未加入自訂素材，目前使用內建動畫',
    fix: assetList.length > 0 ? undefined : '可到「動畫特效管理」拖曳上傳 MP4／WebM／GIF 素材（非必要）'
  });

  // 9. 佇列
  const snapshot = songsSnapshot();
  add({
    id: 'queue',
    title: '歌單佇列',
    status: 'pass',
    detail: `待播 ${snapshot.items.filter((i) => i.status === 'queued').length} 首，已播完 ${snapshot.history.length} 首`
  });

  // 10. 記憶體
  const memMb = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
  add({
    id: 'memory',
    title: '記憶體',
    status: memMb < 600 ? 'pass' : 'warn',
    detail: `目前使用 ${memMb} MB（系統總記憶體 ${Math.round(os.totalmem() / 1024 / 1024 / 1024)} GB）`,
    fix: memMb >= 600 ? '若長時間開播建議每隔數小時重新啟動一次程式' : undefined
  });

  // 11. Watchdog
  const wd = watchdog.current();
  add({
    id: 'watchdog',
    title: '自動修復監控',
    status: 'pass',
    detail: `已執行 ${wd.ticks} 次檢查，最近動作：${wd.actions.slice(-1)[0] ?? '無'}`
  });

  const summary = {
    pass: checks.filter((c) => c.status === 'pass').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length
  };

  return {
    generatedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    platform: `${os.type()} ${os.release()} ${os.arch()}`,
    checks,
    summary
  };
}

/** 匯出可回報的純文字報告（自動遮蔽敏感資料） */
export function reportToText(report: DiagnosticsReport): string {
  const lines: string[] = [
    `TikTok LIVE 智慧直播助手 診斷報告`,
    `版本：${report.appVersion}`,
    `產生時間：${report.generatedAt}`,
    `系統：${report.platform}`,
    `結果：通過 ${report.summary.pass} / 提醒 ${report.summary.warn} / 失敗 ${report.summary.fail}`,
    ''
  ];
  for (const check of report.checks) {
    lines.push(`[${check.status.toUpperCase()}] ${check.title}：${check.detail}`);
    if (check.fix) lines.push(`    建議：${check.fix}`);
  }
  lines.push('', '--- 最近日誌（敏感資料已遮蔽）---');
  for (const line of logger.lines().slice(-60)) {
    lines.push(`${new Date(line.ts).toISOString()} [${line.level}] [${line.scope}] ${line.message}`);
  }
  return redact(lines.join('\n'));
}

/** 一鍵修復：只做安全、可逆的動作，並回報做了什麼 */
export async function runRepair(): Promise<{ ok: boolean; actions: string[] }> {
  const saved = settings.persistNow();
  const actions = [saved ? '已重新儲存設定' : '無法寫入設定，請檢查資料目錄權限'];
  const overdue = animations.listActive().filter((animation) => animation.endsAt > 0 && Date.now() > animation.endsAt + 10_000);
  for (const animation of overdue) animations.finish(animation.id, 'timeout');
  if (overdue.length) actions.push(`已清理 ${overdue.length} 個逾時動畫`);
  audioRouter.apply(settings.get().audio);
  actions.push('已重新套用音訊設定');
  if (process.platform === 'win32' && process.versions.electron && settings.get().youtube.enabled && !pearManager.status().connected) {
    actions.push('播放器尚未連線，請在音樂播放器頁面執行專用修復');
  }
  logger.info('diagnostics', `一鍵修復：${actions.join('；')}`);
  return { ok: saved, actions };
}
function checkLocalPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(1500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
    socket.connect(port, '127.0.0.1');
  });
}

async function checkOnline(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('https://www.youtube.com/generate_204', { signal: controller.signal });
    clearTimeout(timer);
    return res.status < 500;
  } catch {
    return false;
  }
}
