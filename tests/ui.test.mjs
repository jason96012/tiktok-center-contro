/**
 * 瀏覽器端對端測試（選用）
 *
 * 這支測試會：
 *   1. 啟動真正的無頭服務（與桌面版共用同一份程式碼）
 *   2. 用 Chromium 實際載入控制台
 *   3. 走完首次啟動精靈 8 個步驟
 *   4. 按下「開始直播助手」並確認狀態改變
 *   5. 注入模擬事件，確認即時事件頁面真的顯示出來
 *
 * 需要先安裝瀏覽器：
 *   npm i playwright && npx playwright install chromium
 * 執行：
 *   npm run test:ui
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
let proc;
let browser;
let origin;
let token;

function startServer(dataDir, port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'dist/main/headless.js')], {
      env: { ...process.env, TLA_DATA_DIR: dataDir, TLA_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`啟動逾時：${out}`)), 30000);
    child.stdout.on('data', (d) => {
      out += String(d);
      const m = out.match(/TLA_READY (\{.*\})/);
      if (m) {
        clearTimeout(timer);
        const info = JSON.parse(m[1]);
        resolve({ child, info });
      }
    });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`服務結束（${code}）：${out}`)); });
  });
}

async function api(p, method = 'GET', body) {
  const res = await fetch(`${origin}${p}`, {
    method,
    headers: { 'x-tla-token': token, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

let dataDir;

before(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'tla-ui-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const { child, info } = await startServer(dataDir, port);
  proc = child;
  origin = `http://127.0.0.1:${info.port}`;
  token = new URL(info.url).searchParams.get('t');
  browser = await chromium.launch({ executablePath: process.env.TLA_CHROMIUM_EXECUTABLE });
});

after(async () => {
  await browser?.close().catch(() => {});
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = once(proc, 'exit');
    proc.kill('SIGTERM');
    await exited;
  }
  if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
});

test('首次啟動精靈可以走完 8 個步驟並寫入完成狀態', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/?t=${token}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);

  const steps = [];
  for (let i = 0; i < 10; i++) {
    const text = await page.locator('body').innerText();
    const step = (text.match(/步驟\s*(\d+)\s*\/\s*8[^\n]*/) ?? [null])[0];
    if (step) steps.push(step);
    const done = page.locator('button', { hasText: '完成設定' }).first();
    if (await done.count()) {
      await done.click();
      await page.waitForTimeout(2000);
      break;
    }
    const input = page.locator('input[type="text"], input:not([type])').first();
    if ((await input.count()) && (await input.inputValue().catch(() => '')) === '') {
      await input.fill(i === 0 ? 'ui_test_user' : '測試').catch(() => {});
    }
    const next = page.locator('button', { hasText: '下一步' }).first();
    if (await next.count() && !(await next.isDisabled().catch(() => false))) {
      await next.click();
      await page.waitForTimeout(900);
      continue;
    }
    const skip = page.locator('button', { hasText: /跳過/ }).first();
    if (await skip.count()) { await skip.click(); await page.waitForTimeout(900); continue; }
    break;
  }

  assert.equal(steps.length, 8, `應走完 8 步，實際：${JSON.stringify(steps)}`);
  assert.equal(steps[7], '步驟 8 / 8：完成');
  const boot = await api('/api/bootstrap');
  assert.equal(boot.json.settings.wizardCompleted, true, '精靈完成狀態應寫入設定');
  assert.deepEqual(errors, [], '不應有頁面錯誤');
  await ctx.close();
});

test('按下「開始直播助手」會進入執行中狀態', async () => {
  // 改用模擬直播模式，讓連線流程可重現（真實 TikTok 連線需要開播帳號）
  const patched = await api('/api/settings', 'POST', { tiktok: { adapter: 'simulator', username: 'ui_test_user', enabled: true } });
  assert.equal(patched.status, 200);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${origin}/?t=${token}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const start = page.locator('button', { hasText: '開始直播助手' }).first();
  assert.ok(await start.count(), '首頁應有開始按鈕');
  await start.click();
  await page.waitForTimeout(3500);
  const text = await page.locator('body').innerText();
  assert.match(text, /停止直播助手/, '按下後應顯示停止按鈕');
  const status = await api('/api/status');
  assert.equal(status.json.status.tiktok.state, 'connected', 'TikTok 服務應為已連線（模擬模式）');
  assert.ok(status.json.status.tiktok.viewerCount >= 0, '狀態應包含觀看人數');
  await ctx.close();
});

test('模擬事件會即時出現在事件頁面（含 VIP 標記）', async () => {
  await api('/api/vip/add', 'POST', { uniqueId: 'vip_tester' });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  let injected = false;
  await page.route('**/api/bootstrap', async (route) => {
    const bootstrap = await route.fetch();
    if (!injected) {
      injected = true;
      // Deliver a real simulator event after the HTTP snapshot, before WS startup.
      const gift = await api('/api/simulate', 'POST', { type: 'gift', nickname: '送禮測試', uniqueId: 'vip_tester', giftName: '玫瑰', count: 3 });
      assert.equal(gift.json.accepted, true);
    }
    await route.fulfill({ response: bootstrap });
  });
  await page.goto(`${origin}/?t=${token}#/events`, { waitUntil: 'networkidle' });
  await page.getByText('送禮測試', { exact: true }).first().waitFor();

  await api('/api/simulate', 'POST', { type: 'comment', nickname: '留言測試', uniqueId: 'c1', comment: '點歌 晴天' });
  await api('/api/simulate', 'POST', { type: 'member', nickname: '進場測試', uniqueId: 'm1' });
  await page.getByText('送禮測試', { exact: true }).first().waitFor();

  const text = await page.locator('body').innerText();
  assert.match(text, /玫瑰/, '應顯示送禮事件');
  assert.match(text, /點歌/, '應顯示留言事件');
  assert.match(text, /進場測試/, '應顯示進場事件');
  assert.match(text, /VIP/, 'VIP 觀眾應有標記');
  await ctx.close();
});

test('所有控制台頁面都能載入且沒有錯誤', async () => {
  const pages = ['', '#/events', '#/player', '#/queue', '#/voice', '#/effects', '#/audience',
    '#/overlays', '#/audio', '#/settings', '#/diagnostics', '#/help'];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  for (const hash of pages) {
    await page.goto(`${origin}/?t=${token}${hash}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    const text = await page.locator('body').innerText();
    assert.ok(text.length > 200, `${hash} 頁面內容過少`);
  }
  assert.deepEqual(errors, [], `頁面不應有錯誤：${errors.join(' | ')}`);
  await ctx.close();
});

test('未帶權杖時 API 與圖層都會被拒絕', async () => {
  const res = await fetch(`${origin}/api/bootstrap`);
  assert.equal(res.status, 401);
  const overlay = await fetch(`${origin}/overlay/view.html?type=entry`);
  assert.equal(overlay.status, 403);
});

test('直播待播圖層隨正式佇列更新，清空待播保留目前播放', async () => {
  const { overlays, assets } = (await api('/api/bootstrap')).json;
  const [first, second] = assets.filter((asset) => asset.mime.startsWith('audio/'));
  assert.ok(first && second);
  await api('/api/queue/clear', 'POST', {});
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(overlays.find((item) => item.kind === 'queue').url);
    await page.getByText('目前沒有待播歌曲').waitFor();
    assert.equal((await api('/api/queue/add', 'POST', { assetId: first.id })).json.ok, true);
    assert.equal((await api('/api/queue/add', 'POST', { assetId: second.id })).json.ok, true);
    await page.getByText(second.name, { exact: true }).waitFor();
    await api('/api/queue/clear', 'POST', { waitingOnly: true });
    await page.getByText('目前沒有待播歌曲').waitFor();
    assert.equal((await api('/api/queue')).json.queue.current.assetId, first.id);
  } finally {
    await api('/api/queue/clear', 'POST', {});
    await context.close();
  }
});
