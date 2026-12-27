import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { boot, shutdown, resolveWebRoot } from './bootstrap.js';
import { logger } from './services/logger.js';

/**
 * 一鍵驗證（命令列模式）
 *
 * 用途：給「Windows 一鍵驗證工具」使用——使用者雙擊後不需要開視窗、不需要打指令，
 * 程式會在背景啟動本機服務、開好音訊主機與圖層（隱藏視窗），實際跑完所有自我測試，
 * 再把繁體中文的測試報告存到桌面並印出摘要。
 *
 * 重要原則：
 *  - 這裡只負責「跑測試」，不負責判定。判定一律由 services/selftest.ts 依實際證據產生，
 *    所以 REAL_PASS / SIM_PASS / FAIL / NOT_TESTED / BLOCKED 的分類與 UI 完全一致。
 *  - 任何一步失敗都要留下原因，並在報告中標記 NOT_TESTED 或 FAIL，不會偽裝成功。
 */

interface ReadyInfo {
  port: number;
  token: string;
  overlayToken: string;
  audioToken: string;
}

function argValue(argv: string[], name: string): string | undefined {
  const index = argv.findIndex((a) => a === name);
  const next = index >= 0 ? argv[index + 1] : undefined;
  if (next && !next.startsWith('--')) return next;
  const inline = argv.find((a) => a.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs: number, everyMs = 250): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(everyMs);
  }
  return null;
}

function openHiddenWindows(urls: string[]): BrowserWindow[] {
  const windows: BrowserWindow[] = [];
  for (const url of urls) {
    try {
      const win = new BrowserWindow({
        show: false,
        width: 640,
        height: 480,
        webPreferences: {
          backgroundThrottling: false,
          offscreen: true
        }
      });
      win.webContents.setAudioMuted(false);
      void win.loadURL(url);
      windows.push(win);
    } catch (err) {
      logger.warn('selftest', `無法開啟隱藏視窗（${url}）：${String((err as Error)?.message ?? err)}`);
    }
  }
  return windows;
}

/** 回傳 process exit code：0 表示沒有 FAIL（允許 NOT_TESTED / BLOCKED，會如實列出） */
export async function runSelfTestCli(argv: string[]): Promise<number> {
  const startedAt = Date.now();
  const outPath =
    argValue(argv, '--out') ??
    path.join(app.getPath('desktop'), `直播助手-測試報告-${new Date().toISOString().slice(0, 10)}.md`);
  const quiet = argv.includes('--quiet');

  const say = (line: string): void => {
    if (!quiet) process.stdout.write(`${line}\n`);
  };

  say('');
  say('  直播助手 一鍵驗證 正在執行，請稍等 20～40 秒…');
  say('');

  let server: Awaited<ReturnType<typeof boot>>['server'] | null = null;
  const windows: BrowserWindow[] = [];
  try {
    const webRoot = resolveWebRoot(path.join(__dirname));
    const booted = await boot({ webRoot, port: Number(process.env.TLA_PORT ?? 17777), headless: false });
    server = booted.server;
    const info: ReadyInfo = {
      port: booted.server.port,
      token: booted.server.token,
      overlayToken: booted.server.overlayToken,
      audioToken: booted.server.audioToken
    };
    const base = `http://127.0.0.1:${info.port}`;

    // 音訊主機與圖層都要真的連上，語音播放與圖層渲染才驗得到「真實通過」
    windows.push(
      ...openHiddenWindows([
        `${base}/audio-host.html?t=${info.audioToken}`,
        `${base}/overlay/view.html?t=${info.overlayToken}&type=entry`
      ])
    );

    const connected = await waitFor(
      async () => {
        const res = await fetch(`${base}/api/diagnostics`, { headers: { 'x-tla-token': info.token } });
        if (!res.ok) return null;
        const counts = server?.clientCount() ?? { ui: 0, overlay: 0, audio: 0 };
        return counts.audio > 0 && counts.overlay > 0 ? counts : null;
      },
      12_000
    );
    if (!connected) {
      logger.warn('selftest', '音訊主機／圖層尚未連上，相關項目會顯示「未驗證」而不是假裝通過');
    }

    const runRes = await fetch(`${base}/api/selftest`, { headers: { 'x-tla-token': info.token } });
    if (!runRes.ok) throw new Error(`自我測試請求失敗（HTTP ${runRes.status}）`);
    const { report } = (await runRes.json()) as { report: { summary: Record<string, number>; totalMs: number } };

    const reportRes = await fetch(`${base}/api/selftest/report`, {
      method: 'POST',
      headers: { 'x-tla-token': info.token, 'content-type': 'application/json' },
      body: '{}'
    });
    const text = reportRes.ok ? ((await reportRes.json()) as { text: string }).text : '# 測試報告\n\n（無法產生 Markdown 報告）';
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${text}\n`, 'utf8');

    const s = report.summary;
    say('');
    say('  ── 一鍵驗證結果 ──────────────────────────────');
    say(`   真實通過 REAL_PASS : ${s.REAL_PASS ?? 0}`);
    say(`   模擬通過 SIM_PASS  : ${s.SIM_PASS ?? 0}`);
    say(`   失敗     FAIL      : ${s.FAIL ?? 0}`);
    say(`   未驗證   NOT_TESTED: ${s.NOT_TESTED ?? 0}`);
    say(`   受阻     BLOCKED   : ${s.BLOCKED ?? 0}`);
    say('  ─────────────────────────────────────────────');
    say(`   耗時 ${Math.round((Date.now() - startedAt) / 100) / 10} 秒`);
    say(`   完整報告：${outPath}`);
    say('');
    say('  「未驗證」與「受阻」不是失敗，代表這台電腦缺少驗證條件（例如沒有開播中的帳號、沒有金鑰）。');
    say('');

    // 只有真的 FAIL 才算失敗；未驗證／受阻照實呈現
    return (s.FAIL ?? 0) > 0 ? 2 : 0;
  } catch (err) {
    logger.error('selftest', `一鍵驗證失敗：${String((err as Error)?.stack ?? err)}`);
    say('');
    say('  一鍵驗證沒有完成，原因：');
    say(`   ${String((err as Error)?.message ?? err)}`);
    say('   詳細記錄已寫入資料夾 logs，可把整個資料夾交給技術人員。');
    say('');
    return 1;
  } finally {
    for (const win of windows) {
      try {
        win.destroy();
      } catch {
        /* noop */
      }
    }
    shutdown();
    if (server) await server.close().catch(() => undefined);
  }
}

export function isSelfTestInvocation(argv: string[]): boolean {
  return argv.includes('--selftest') || argv.includes('--一鍵驗證');
}
