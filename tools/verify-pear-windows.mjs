import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const release = path.resolve('release/win-unpacked');
const exe = (await fs.readdir(release)).find((file) => file.endsWith('.exe'));
assert.ok(exe, 'Packaged Windows Electron executable missing');
await fs.access(path.join(release, 'resources', 'pear-tools', '7za.exe'));

const listener = net.createServer();
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'tla-pear-smoke-'));
const app = spawn(path.join(release, exe), [
  `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'
], { stdio: 'ignore', windowsHide: true });
let browser;
try {
  const endpoint = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 30 && !browser; attempt++) {
    assert.equal(app.exitCode, null, 'Packaged app exited during startup');
    try {
      browser = await chromium.connectOverCDP(endpoint, { timeout: 1000 });
    } catch {
      await delay(1000);
    }
  }
  assert.ok(browser, 'Electron debugging endpoint unavailable');
  const context = browser.contexts()[0];
  let page;
  for (let attempt = 0; attempt < 30 && !page; attempt++) {
    page = context.pages().find((candidate) => {
      const url = new URL(candidate.url());
      return url.hostname === '127.0.0.1' && url.pathname === '/' && url.searchParams.has('t');
    });
    if (!page) await delay(1000);
  }
  assert.ok(page, 'Assistant console did not start');
  let previous;
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    const { status, download, busy } = await page.evaluate(async () => {
      const token = new URL(location.href).searchParams.get('t');
      const response = await fetch('/api/pear/status', { headers: { 'x-tla-token': token } });
      return response.json();
    });
    const summary = JSON.stringify({ connected: status.connected, phase: download.phase, percent: download.percent,
      busy, reason: status.lastError || download.error });
    if (summary !== previous) console.log(summary);
    previous = summary;
    if (status.connected) {
      await fs.access(path.join(profile, 'pear-desktop', '3.12.1', 'app', 'YouTube Music.exe'));
      break;
    }
    if (!busy && download.phase === 'error') throw new Error(summary);
    await delay(3000);
  }
  assert.ok(previous && JSON.parse(previous).connected, 'Clean-profile auto-install never connected');

  // Search metadata only. The smoke test does not start playback.
  let search;
  for (let attempt = 0; attempt < 3; attempt++) {
    search = await page.evaluate(async () => {
      const token = new URL(location.href).searchParams.get('t');
      const response = await fetch('/api/music/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-tla-token': token },
        body: JSON.stringify({ query: '痴心絕對' })
      });
      return response.json();
    });
    if (search.ok && search.songs.some((song) => /[痴癡]心[絕绝][對对]/.test(song.title))) break;
    await delay(2500);
  }
  assert.equal(search.source, 'pear');
  assert.ok(search.ok, search.error);
  const match = search.songs.find((song) => /[痴癡]心[絕绝][對对]/.test(song.title));
  assert.ok(match && /^[\w-]{11}$/.test(match.videoId), 'Real Pear search returned no matching song');
  console.log(`Pear native Windows search passed: ${match.title} (${match.videoId})`);
} finally {
  await browser?.close().catch(() => {});
  if (app.pid) spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
}
