import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 長時間運作 / 記憶體洩漏測試（soak test）
 * 連續灌入大量事件並持續呼叫 API，觀察服務是否穩定、記憶體是否異常成長。
 * 這支測試需要較長時間，預設不包含在 npm test 內，可用 npm run test:soak 執行。
 */

const ROOT = process.cwd();
const PORT = 19100 + Math.floor(Math.random() * 300);
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tla-soak-'));
const DURATION_MS = Number(process.env.TLA_SOAK_MS ?? 45_000);

let child;
let baseUrl;
let token;

test.before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, 'dist/main/headless.js')], {
    env: { ...process.env, TLA_DATA_DIR: DATA_DIR, TLA_PORT: String(PORT), TLA_HEADLESS: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const info = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('啟動逾時')), 30000);
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      const match = /TLA_READY (\{.*\})/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolve(JSON.parse(match[1]));
      }
    });
  });
  baseUrl = `http://127.0.0.1:${info.port}`;
  token = new URL(info.url).searchParams.get('t');
  await api('/api/settings', { method: 'POST', body: { tiktok: { adapter: 'simulator', username: 'soak_test' } } });
  await api('/api/assistant/start', { method: 'POST', body: {} });
});

test.after(() => {
  child?.kill('SIGTERM');
});

async function api(pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers: { 'x-tla-token': token, ...(options.body ? { 'content-type': 'application/json' } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test(`soak: 連續 ${Math.round(DURATION_MS / 1000)} 秒高負載運作仍保持穩定`, async () => {
  const startMem = (await api('/api/bootstrap')).body.watchdog.memoryMb;
  const deadline = Date.now() + DURATION_MS;
  let rounds = 0;
  let failures = 0;

  while (Date.now() < deadline) {
    rounds += 1;
    const burst = await api('/api/simulate', { method: 'POST', body: { type: 'burst', count: 500 } });
    if (burst.status !== 200) failures += 1;

    // 混合真實使用行為：點歌、語音、動畫、狀態查詢
    await api('/api/queue/add', { method: 'POST', body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } });
    await api('/api/tts/test', { method: 'POST', body: { text: `第 ${rounds} 輪語音測試` } });
    await api('/api/animation/trigger', { method: 'POST', body: { trigger: 'gift' } });
    const status = await api('/api/status');
    if (status.status !== 200) failures += 1;

    await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  const finalBoot = await api('/api/bootstrap');
  const endMem = finalBoot.body.watchdog.memoryMb;
  const growth = endMem - startMem;

  console.log(`soak 結果：輪數 ${rounds}、失敗 ${failures}、記憶體 ${startMem}MB → ${endMem}MB（成長 ${growth}MB）`);
  console.log(`watchdog 動作：${finalBoot.body.watchdog.actions.slice(-3).join(' | ') || '無'}`);

  assert.equal(failures, 0, '高負載期間不應出現 API 失敗');
  assert.ok(growth < 220, `記憶體成長過多（${growth}MB）`);
  const diagnostics = await api('/api/diagnostics');
  assert.deepEqual(diagnostics.body.report.checks.filter((check) => check.id !== 'network' && check.status === 'fail'), [], '本機診斷不得出現失敗項目');
  assert.ok(diagnostics.body.report.checks.some((check) => check.id === 'network'), '外部網路診斷應獨立列出');
});
