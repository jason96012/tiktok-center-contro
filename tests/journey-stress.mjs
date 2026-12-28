// Accelerated isolated workload. No real room, gifts, player or synthesis backend.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tla-journey-stress-'));
const started = Date.now();
const totals = { events: 0, accepted: 0, rateLimited: 0, observed: 0, voiceRequests: 0, viewerSongCommands: 0,
  queueAccepted: 0, queueRejected: 0, socketDisconnects: 0, processRestarts: 0 };
const samples = [];
let app;
let socket;
let info;
let token;

async function boot() {
  app = spawn(process.execPath, ['dist/main/headless.js'], {
    env: { ...process.env, TLA_DATA_DIR: dir, TLA_PORT: String(20000 + Math.floor(Math.random() * 20000)) },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  info = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('Headless startup timed out')), 20000);
    app.stdout.on('data', (data) => {
      text += data;
      const ready = /TLA_READY (\{.*\})/.exec(text);
      if (ready) { clearTimeout(timer); resolve(JSON.parse(ready[1])); }
      if (text.length > 8192) text = text.slice(-4096);
    });
    app.once('exit', () => { clearTimeout(timer); reject(new Error('Headless exited')); });
  });
  token = new URL(info.url).searchParams.get('t');
}

async function api(endpoint, body) {
  const response = await fetch(`http://127.0.0.1:${info.port}/api/${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(10000),
    headers: { 'x-tla-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  assert.equal(response.status, 200, endpoint);
  return response.json();
}

async function connect() {
  socket = new WebSocket(`ws://127.0.0.1:${info.port}/ws?role=ui&t=${encodeURIComponent(token)}`);
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    if (message.type === 'event' && message.data.viewer?.uniqueId?.startsWith('stress_')) totals.observed++;
  });
  await once(socket, 'open');
}

async function disconnect() {
  if (!socket || socket.readyState === WebSocket.CLOSED) return;
  const closed = once(socket, 'close');
  socket.close();
  await closed;
}

async function sample() {
  const dashboard = await api('bootstrap');
  const animation = await api('animation/status');
  const osSample = process.platform === 'linux'
    ? execFileSync('ps', ['-p', String(app.pid), '-o', 'rss=,%cpu='], { encoding: 'utf8' }).trim().split(/\s+/).map(Number)
    : [];
  samples.push({ elapsedSeconds: (Date.now() - started) / 1000, appPid: app.pid,
    rssKiB: osSample[0] ?? null, lifetimeCpuPercent: osSample[1] ?? null,
    voiceQueue: dashboard.status.tts.queueLength, songQueue: dashboard.queue.items.length,
    activeAnimations: animation.stats.active, observed: totals.observed });
}

try {
  await boot();
  await api('settings', { tiktok: { enabled: false, adapter: 'simulator' },
    tts: { enabled: true, readComments: true, readViewerNames: false },
    youtube: { autoApprove: true, duplicateFilter: false } });
  const { assets } = await api('bootstrap');
  const samplesInLibrary = assets.filter((asset) => asset.mime.startsWith('audio/'));
  assert.ok(samplesInLibrary.length);
  await api('assistant/start', {});
  await connect();
  for (let round = 0; round < 200; round++) {
    const tick = Date.now();
    for (let index = 0; index < 50; index++) {
      const id = round * 50 + index;
      const speech = index < 5;
      const request = index >= 5 && index < (round % 2 ? 7 : 8);
      const type = speech || request ? 'comment' : ['member', 'gift', 'follow', 'like'][index % 4];
      const comment = speech ? `旅程語音測試 ${id}` : request ? `#${samplesInLibrary[0].name}` : undefined;
      const receipt = await api('simulate', { type, uniqueId: `stress_${id}`, nickname: `測試🎙️${id}`, comment });
      totals.events++;
      if (receipt.accepted) totals.accepted++; else totals.rateLimited++;
      if (speech) totals.voiceRequests++;
      if (request) totals.viewerSongCommands++;
    }
    if (round % 10 === 0) {
      const result = await api('queue/add', { assetId: samplesInLibrary[round % samplesInLibrary.length].id });
      if (result.ok) totals.queueAccepted++; else totals.queueRejected++;
      await sample();
    }
    if ([39, 79, 139, 179].includes(round)) {
      await disconnect();
      totals.socketDisconnects++;
      await connect();
    }
    if (round === 99) {
      await disconnect();
      const exited = once(app, 'exit');
      app.kill('SIGKILL');
      await exited;
      totals.processRestarts++;
      await boot();
      const recovered = (await api('queue')).queue;
      assert.equal(recovered.currentId, null);
      assert.ok(recovered.items.some((item) => item.status === 'queued'));
      await api('assistant/start', {});
      await connect();
    }
    await wait(Math.max(1050, 1080 - (Date.now() - tick)));
  }
  await sample();
  await api('assistant/stop', {});
  const stopped = await api('bootstrap');
  assert.equal(stopped.status.tts.queueLength, 0);
  assert.equal(stopped.nowPlaying.item, null);
  assert.equal((await api('animation/status')).stats.active, 0);
  console.log(JSON.stringify({ mode: 'accelerated', elapsedSeconds: (Date.now() - started) / 1000, totals, samples }, null, 2));
  assert.equal(totals.accepted, totals.events);
  assert.equal(totals.observed, totals.accepted);
  assert.equal(totals.viewerSongCommands, 500);
} finally {
  await disconnect();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, 'exit');
    app.kill('SIGTERM');
    await exited;
  }
  await fs.rm(dir, { recursive: true, force: true });
}
