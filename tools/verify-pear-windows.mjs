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
  async function searchFor(query, titlePattern) {
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      result = await page.evaluate(async (query) => {
        const token = new URL(location.href).searchParams.get('t');
        const response = await fetch('/api/music/search', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-tla-token': token },
          body: JSON.stringify({ query })
        });
        return response.json();
      }, query);
      if (result.ok && result.songs.some((song) => titlePattern.test(song.title))) break;
      await delay(2500);
    }
    assert.equal(result.source, 'pear');
    assert.ok(result.ok, result.error);
    const match = result.songs.find((song) => titlePattern.test(song.title));
    assert.ok(match && /^[\w-]{11}$/.test(match.videoId), `Real Pear search returned no match for ${query}`);
    console.log(`Pear native Windows search passed: ${query} → ${match.title}`);
  }
  await searchFor('痴心絕對', /[痴癡]心[絕绝][對对]/);
  await searchFor('想你的夜', /想你的夜/);
  await searchFor('周杰倫 晴天', /晴天/);
  await searchFor('Amazing Grace', /Amazing Grace/i);

  const crashed = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `$player = Get-CimInstance Win32_Process -Filter "ParentProcessId = ${app.pid}" | Where-Object Name -eq 'YouTube Music.exe'; if (@($player).Count -ne 1) { exit 2 }; Stop-Process -Id $player.ProcessId -Force -ErrorAction Stop`
  ], { windowsHide: true, encoding: 'utf8', timeout: 20000 });
  assert.equal(crashed.status, 0, crashed.stderr || 'Could not identify the managed Pear process');
  let recovered = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    await delay(2000);
    const { status } = await page.evaluate(async () => {
      const token = new URL(location.href).searchParams.get('t');
      return (await fetch('/api/pear/status', { headers: { 'x-tla-token': token } })).json();
    });
    if (status.connected && status.restarts > 0) { recovered = true; break; }
  }
  assert.ok(recovered, 'Pear did not reconnect after terminating its managed child');
  console.log('Pear native Windows process crash recovery passed');
  await searchFor('痴心絕對', /[痴癡]心[絕绝][對对]/);


  // A locally generated calibration signal exercises real media playout.
  const wave = Buffer.alloc(44 + 16000 * 3 * 2);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28);
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(wave.length - 44, 40);
  for (let sample = 0; sample < 48000; sample++) {
    wave.writeInt16LE(Math.round(900 * Math.sin(sample * 2 * Math.PI * 440 / 16000)), 44 + sample * 2);
  }
  const ids = await page.evaluate(async (bytes) => {
    const token = new URL(location.href).searchParams.get('t');
    const headers = { 'x-tla-token': token, 'content-type': 'application/octet-stream' };
    const ids = [];
    for (const name of ['audit-calibration-a.wav', 'audit-calibration-b.wav']) {
      bytes[44] = ids.length;
      const response = await fetch('/api/assets/upload?name=' + name, { method: 'POST', headers, body: new Uint8Array(bytes) });
      const data = await response.json();
      if (!data.ok) throw new Error('Calibration asset upload failed');
      ids.push(data.asset.id);
    }
    return ids;
  }, [...wave]);
  await page.evaluate(async (ids) => {
    const token = new URL(location.href).searchParams.get('t');
    for (const assetId of ids) {
      const response = await fetch('/api/queue/add', { method: 'POST',
        headers: { 'x-tla-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({ assetId, mode: 'queue' }) });
      if (!(await response.json()).ok) throw new Error('Calibration queue request failed');
    }
  }, ids);
  const audio = context.pages().find((candidate) => new URL(candidate.url()).pathname === '/audio-host.html');
  assert.ok(audio, 'Packaged Electron audio host missing');
  await audio.waitForFunction((id) => {
    const el = document.querySelector('audio');
    return el && el.currentSrc.includes(id) && !el.paused && el.currentTime > 0.2;
  }, ids[0], { timeout: 12000 });
  await audio.waitForFunction((id) => {
    const el = document.querySelector('audio');
    return el && el.currentSrc.includes(id) && !el.paused && el.currentTime > 0.2;
  }, ids[1], { timeout: 12000 });
  console.log('Packaged Windows audio host played both local calibration assets in order');

} finally {
  await browser?.close().catch(() => {});
  if (app.pid) spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
}
