import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import WebSocket from 'ws';

test('單次特效連續 100 次、循環 GIF 清除、音效獨立及停止測試', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tla-effect-regression-'));
  const diagDir = path.resolve('reports/effects-diagnostics');
  const proc = spawn(process.execPath, ['dist/main/headless.js'], {
    env: { ...process.env, TLA_DATA_DIR: dir, TLA_PORT: '0' },
    stdio: ['ignore', 'pipe', 'ignore']
  });
  let browser;
  let page;
  let audioSocket;
  const receivedAudio = [];
  const consoleLogs = [];
  const pageErrors = [];
  const wsEvents = [];
  let lastIndex = -1;
  let lastAnimId = '';
  let apiFn;
  try {
    const info = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(Error('本機服務沒有啟動')), 10000);
      proc.stdout.on('data', (chunk) => {
        out += chunk;
        const match = out.match(/TLA_READY (\{.*\})/);
        if (match) { clearTimeout(timer); resolve(JSON.parse(match[1])); }
      });
    });
    const origin = new URL(info.url);
    async function api(route, body, binary = false) {
      const response = await fetch(new URL(route, origin), {
        method: body ? 'POST' : 'GET',
        headers: { 'x-tla-token': origin.searchParams.get('t'), 'content-type': binary ? 'application/octet-stream' : 'application/json' },
        body: body && (binary ? body : JSON.stringify(body))
      });
      assert.equal(response.status, 200);
      return response.json();
    }
    apiFn = api;

    // 兩幀紅綠方塊，GIF 迴圈不限次數。
    const gif = Buffer.from('R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBCAABACwAAAAAAgACAIEA/wAAAAAAAAAAAAAIBgABCAQQEAA7', 'base64');
    const asset = await api('/api/assets/upload?name=loop-fixture.gif', gif, true);
    assert.ok(asset.ok);
    const bootstrap = await api('/api/bootstrap');
    const rule = { ...bootstrap.settings.animations.find((value) => value.trigger === 'member'), durationSec: 0.5, assetId: asset.asset.id };
    await api('/api/settings', { effects: { member: { sound: false } }, animations: [rule] });

    const audioUrl = new URL('/ws', origin);
    audioUrl.protocol = 'ws:';
    audioUrl.searchParams.set('role', 'audio');
    audioUrl.searchParams.set('t', new URL(info.audioUrl).searchParams.get('t'));
    audioSocket = new WebSocket(audioUrl);
    audioSocket.on('message', (data) => receivedAudio.push(JSON.parse(String(data))));
    await new Promise((resolve, reject) => { audioSocket.once('open', resolve); audioSocket.once('error', reject); });
    browser = await chromium.launch({ executablePath: process.env.TLA_CHROMIUM_EXECUTABLE });
    page = await browser.newPage();
    page.on('console', (msg) => consoleLogs.push(`[${msg.type()}] ${msg.text()}`));
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 可靠的 Overlay WebSocket readiness handshake，避免第一筆特效遺失
    let overlayReadyResolve;
    const overlayReady = new Promise((resolve) => { overlayReadyResolve = resolve; });
    page.on('websocket', (ws) => {
      const safeUrl = ws.url().replace(/([?&]t=)[^&]+/, '$1REDACTED');
      wsEvents.push(`open:${safeUrl}`);
      ws.on('framereceived', (frame) => {
        const text = String(frame.payload);
        if (wsEvents.length < 300) wsEvents.push(`recv:${text.slice(0, 200)}`);
        if (text.includes('"type":"hello"')) overlayReadyResolve();
      });
      ws.on('close', () => wsEvents.push(`close:${safeUrl}`));
    });

    await page.clock.install();
    await page.goto(info.overlayUrl);
    await Promise.race([
      overlayReady,
      delay(5000).then(() => { throw new Error('Overlay WebSocket 未在 5 秒內完成 hello 握手'); })
    ]);

    const layers = page.locator('.anim-layer');
    await page.evaluate(() => {
      window.startedIds = [];
      new MutationObserver((records) => {
        for (const record of records) {
          for (const element of record.addedNodes) {
            if (element instanceof HTMLElement && element.matches('.anim-layer')) window.startedIds.push(element.dataset.animId);
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    const ids = [];
    for (let index = 0; index < 100; index++) {
      lastIndex = index;
      const result = await api('/api/animation/trigger', { trigger: 'member', ruleId: rule.id });
      assert.ok(result.ok);
      lastAnimId = result.id;
      ids.push(result.id);
      const layer = page.locator(`.anim-layer[data-anim-id="${result.id}"]`);
      await layer.waitFor({ state: 'visible' });
      assert.equal(await layers.count(), 1);
      assert.equal(await layer.locator('img').count(), 1);
      await page.clock.fastForward(550);
      await layer.waitFor({ state: 'detached' });
    }
    assert.deepEqual(await page.evaluate(() => window.startedIds), ids);
    assert.equal(new Set(ids).size, 100);
    assert.equal(receivedAudio.filter((message) => message.type === 'effect.play').length, 0);

    await api('/api/settings', { effects: { member: { animation: false, sound: true } } });
    assert.ok((await api('/api/animation/trigger', { trigger: 'member', ruleId: rule.id })).ok);
    await delay(80);
    assert.equal(await layers.count(), 0);
    assert.equal(receivedAudio.filter((message) => message.type === 'effect.play').length, 1);
    await api('/api/settings', { effects: { member: { sound: false } } });
    await delay(50);
    assert.ok(receivedAudio.some((message) => message.type === 'effect.stop' && message.data.groups?.includes('member')));

    await api('/api/settings', { effects: { member: { animation: true } }, animations: [{ ...rule, durationSec: 5 }] });
    const first = await api('/api/animation/trigger', { trigger: 'member' });
    await page.locator(`[data-anim-id="${first.id}"]`).waitFor();
    for (let index = 0; index < 6; index++) await api('/api/animation/trigger', { trigger: 'member' });
    await api('/api/animation/stop-test', {});
    await layers.first().waitFor({ state: 'detached' });
    const { stats } = await api('/api/animation/status');
    assert.equal(stats.active, 0);
    assert.equal(stats.queued, 0);
    await page.clock.fastForward(20000);
    assert.equal(await layers.count(), 0);
    assert.deepEqual(pageErrors, [], `瀏覽器發生未預期錯誤：${pageErrors.join('; ')}`);
  } catch (err) {
    mkdirSync(diagDir, { recursive: true });
    let status = null;
    try { status = apiFn ? await apiFn('/api/animation/status') : null; } catch { /* ignore */ }
    let html = '';
    try { html = page ? await page.content() : ''; } catch { /* ignore */ }
    try { if (page) await page.screenshot({ path: path.join(diagDir, 'failure.png') }); } catch { /* ignore */ }
    writeFileSync(path.join(diagDir, 'diagnostics.json'), JSON.stringify({
      error: String(err),
      lastIndex,
      lastAnimId,
      status,
      consoleLogs,
      pageErrors,
      wsEvents: wsEvents.slice(-80)
    }, null, 2));
    writeFileSync(path.join(diagDir, 'dom.html'), html);
    throw err;
  } finally {
    audioSocket?.terminate();
    await browser?.close();
    const exited = new Promise((resolve) => proc.once('exit', resolve));
    proc.kill('SIGTERM');
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
});
