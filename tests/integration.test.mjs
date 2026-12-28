import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';

/**
 * 整合測試：啟動「正式程式的無頭模式」，透過 HTTP / WebSocket 驗證真實行為。
 * 不使用任何假造資料：豆測試的都是實際的服務、實際的檔案、實際的權杖驗證。
 */

const ROOT = process.cwd();
const PORT = 18000 + Math.floor(Math.random() * 900);
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tla-e2e-'));

let child = null;
let baseUrl = '';
let token = '';

function startServer() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [path.join(ROOT, 'dist/main/headless.js')], {
      env: { ...process.env, TLA_DATA_DIR: DATA_DIR, TLA_PORT: String(PORT), TLA_HEADLESS: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`伺服器啟動逾時：${buffer}`)), 30000);
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      const match = /TLA_READY (\{.*\})/.exec(buffer);
      if (match) {
        const info = JSON.parse(match[1]);
        baseUrl = `http://127.0.0.1:${info.port}`;
        token = new URL(info.url).searchParams.get('t');
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      buffer += String(chunk);
    });
    child.on('exit', (code) => {
      if (code !== 0) reject(new Error(`伺服器結束（code ${code}）：${buffer.slice(-800)}`));
    });
  });
}

async function api(pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers: { 'x-tla-token': token, ...(options.body ? { 'content-type': 'application/json' } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

function waitForWsMessage(socket, type, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待 ${type} 逾時`)), timeoutMs);
    const handler = (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message.type === type) {
        clearTimeout(timer);
        socket.off('message', handler);
        resolve(message);
      }
    };
    socket.on('message', handler);
  });
}

test.before(async () => {
  await startServer();
});

test.after(() => {
  child?.kill('SIGTERM');
});

/* ---------------------------- 基本可用性 ---------------------------- */

test('整合：首頁與必要 API 可正常載入', async () => {
  const page = await fetch(`${baseUrl}/?t=${token}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /TikTok LIVE 智慧直播助手/);

  const boot = await api('/api/bootstrap');
  assert.equal(boot.status, 200);
  assert.equal(boot.body.ok, true);
  assert.equal(boot.body.settings.wizardCompleted, false, '首次啟動應尚未完成精靈');
  assert.equal(boot.body.animations?.length ?? boot.body.settings.animations.length, 4);
  assert.ok(boot.body.overlays.length === 6);
  assert.ok(fs.existsSync(path.join(DATA_DIR, 'settings.json')), '設定應自動寫入磁碟');
});

test('整合：圖層頁面需要權杖，無權杖不可讀取', async () => {
  const ok = await fetch(`${baseUrl}/overlay/view.html?type=entry&t=${token}`);
  assert.equal(ok.status, 200);
  const denied = await fetch(`${baseUrl}/overlay/view.html?type=entry`);
  assert.equal(denied.status, 403);
  const audio = await fetch(`${baseUrl}/audio-host.html?t=${token}`);
  assert.equal(audio.status, 200);
});

/* ---------------------------- 安全性 ---------------------------- */

test('安全：沒有權杖一律 401', async () => {
  const res = await fetch(`${baseUrl}/api/bootstrap`);
  assert.equal(res.status, 401);
  const wrong = await fetch(`${baseUrl}/api/bootstrap`, { headers: { 'x-tla-token': 'wrong-token' } });
  assert.equal(wrong.status, 401);
});

test('安全：Host 標頭不符（DNS rebinding）會被拒絕', async () => {
  const http = await import('node:http');
  const request = (hostHeader) =>
    new Promise((resolve) => {
      const req = http.request(
        { host: '127.0.0.1', port: PORT, path: '/api/bootstrap', headers: { host: hostHeader, 'x-tla-token': token } },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        }
      );
      req.on('error', () => resolve(0));
      req.end();
    });
  assert.equal(await request('evil.example.com'), 421, '外部網域 Host 應被拒絕');
  assert.equal(await request(`127.0.0.1:${PORT}`), 200, '本機 Host 應允許');
});

test('安全：路徑穿越無法讀取系統檔案', async () => {
  const attempts = ['/../../secrets.bin', '/%2e%2e%2fsecrets.bin', '/assets/../../master.key', '/media/..%2f..%2fsettings.json'];
  for (const attempt of attempts) {
    const res = await fetch(`${baseUrl}${attempt}`);
    assert.ok([403, 404, 200].includes(res.status));
    if (res.status === 200) {
      const text = await res.text();
      assert.ok(!text.includes('master'), `路徑穿越外洩：${attempt}`);
      assert.ok(!text.includes('youtubeApiKey'), `路徑穿越外洩金鑰：${attempt}`);
    }
  }
});

test('安全：不合法素材會被拒絕（偽造副檔名）', async () => {
  // 假裝成 MP4 的純文字 → 應被魔術位元組檢查擋下
  const fake = Buffer.from('#!/bin/sh\necho hacked\n');
  const res = await fetch(`${baseUrl}/api/assets/upload?name=evil.mp4`, {
    method: 'POST',
    headers: { 'x-tla-token': token, 'content-type': 'application/octet-stream' },
    body: fake
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.code, 'E_ASSET_TYPE_UNSUPPORTED');
});

test('安全：合法 WAV 可上傳，超過大小上限會被拒絕', async () => {
  const wav = fs.readFileSync(path.join(ROOT, 'resources/default-assets/follow-pop.wav'));
  const ok = await fetch(`${baseUrl}/api/assets/upload?name=測試音效.wav`, {
    method: 'POST',
    headers: { 'x-tla-token': token, 'content-type': 'application/octet-stream' },
    body: wav
  });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.asset.kind, 'audio');

  // 61MB 超過上限
  const big = Buffer.alloc(61 * 1024 * 1024, 0);
  big.write('RIFF', 0);
  big.write('WAVE', 8);
  const rejected = await fetch(`${baseUrl}/api/assets/upload?name=big.wav`, {
    method: 'POST',
    headers: { 'x-tla-token': token, 'content-type': 'application/octet-stream' },
    body: big
  });
  assert.ok([400, 413, 500].includes(rejected.status), `超大檔案未被拒絕（${rejected.status}）`);
});

/* ---------------------------- 核心功能 ---------------------------- */

test('整合：設定會自動儲存並正規化（移除 @、限制範圍）', async () => {
  const patched = await api('/api/settings', {
    method: 'POST',
    body: { tiktok: { username: '@My_Channel!', adapter: 'simulator' }, audio: { masterVolume: 9999 }, youtube: { maxPerUser: -5 } }
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.settings.tiktok.username, 'my_channel');
  assert.equal(patched.body.settings.audio.masterVolume, 100, '音量應被限制在 0~100');
  assert.equal(patched.body.settings.youtube.maxPerUser, 0, '點歌上限應被限制');
  // 設定採 300ms 合併寫入，等一次自動儲存迴圈
  await new Promise((resolve) => setTimeout(resolve, 450));
  const onDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'settings.json'), 'utf8'));
  assert.equal(onDisk.tiktok.username, 'my_channel');
});

test('整合：模擬直播 + WebSocket 即時事件', async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws?role=ui&t=${encodeURIComponent(token)}`);
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });

  const started = await api('/api/assistant/start', { method: 'POST', body: {} });
  assert.equal(started.status, 200);
  assert.match(started.body.messages.join(), /模擬直播|連線/);

  const eventPromise = waitForWsMessage(socket, 'event', 10000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await api('/api/simulate', { method: 'POST', body: { type: 'comment', comment: '主播你好', uniqueId: 'e2e_user', nickname: '測試觀眾' } });
  const message = await eventPromise;
  assert.equal(message.data.type, 'comment');
  assert.equal(message.data.comment, '主播你好');
  socket.close();
});

test('整合：貼網址點歌可加入佇列（不需要 API 金鑰）', async () => {
  const added = await api('/api/queue/add', { method: 'POST', body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } });
  assert.equal(added.status, 200);
  assert.equal(added.body.ok, true);
  const queue = await api('/api/queue');
  assert.ok(queue.body.queue.items.length >= 1);
  const item = queue.body.queue.items[0];
  assert.equal(item.videoId, 'dQw4w9WgXcQ');
});

test('整合：免金鑰手動模式可加入影片 ID 並提供人工搜尋備援', async () => {
  await api('/api/settings', { method: 'POST', body: { youtube: { searchSource: 'manual' } } });
  try {
    const added = await api('/api/queue/add', { method: 'POST', body: { query: 'aqz-KE-bpKQ' } });
    assert.equal(added.body.ok, true);
    assert.ok(added.body.queue.items.some((item) => item.videoId === 'aqz-KE-bpKQ'));
    for (const query of ['晴天', 'Big Buck Bunny', '周杰倫']) {
      const result = await api('/api/queue/add', { method: 'POST', body: { query } });
      assert.equal(result.body.ok, false);
      assert.equal(result.body.manualSearch, true);
    }
  } finally {
    await api('/api/settings', { method: 'POST', body: { youtube: { searchSource: 'auto' } } });
  }
});

test('整合：無效網址不會加入佇列', async () => {
  const bad = await api('/api/queue/add', { method: 'POST', body: { url: 'https://evil.example.com/watch?v=abc' } });
  assert.equal(bad.body.ok, false);
});

test('整合：Pear 未就緒時痴心絕對搜尋不回退到金鑰 API', async () => {
  const result = await api('/api/music/search', { method: 'POST', body: { query: '痴心絕對' } });
  assert.equal(result.body.source, 'pear');
  assert.equal(result.body.ok, false);
  assert.match(result.body.error, /Pear Desktop/);
});

test('整合：留言指令「點歌」在沒有播放器時給出中文說明', async () => {
  await api('/api/simulate', { method: 'POST', body: { type: 'comment', comment: '點歌 晴天', uniqueId: 'e2e_user', nickname: '測試觀眾' } });
  await new Promise((resolve) => setTimeout(resolve, 600));
  const boot = await api('/api/bootstrap');
  const notifications = boot.body.notifications.map((n) => `${n.kind}:${n.text}`).join('|');
  assert.match(notifications, /Pear Desktop/);
});

test('整合：動畫預覽會透過 WebSocket 送到圖層', async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws?role=overlay&kind=entry&t=${encodeURIComponent(token)}`);
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  const animation = waitForWsMessage(socket, 'animation', 8000);
  await api('/api/animation/trigger', { method: 'POST', body: { trigger: 'member', uniqueId: 'e2e_user', nickname: '測試觀眾' } });
  const message = await animation;
  assert.ok(['sparkle-ring', 'royal-crown', 'gift-burst', 'heart-float'].includes(message.data.builtin));
  socket.close();
});

test('整合：壓力測試 2000 筆事件後服務仍正常（含每秒上限）', async () => {
  const before = Date.now();
  const burst = await api('/api/simulate', { method: 'POST', body: { type: 'burst', count: 2000 } });
  assert.equal(burst.status, 200);
  assert.ok(burst.body.accepted <= 60, `每秒上限失效：接受了 ${burst.body.accepted} 筆`);
  assert.ok(Date.now() - before < 15000, '壓力測試處理時間過長');

  const status = await api('/api/status');
  assert.equal(status.status, 200, '壓力測試後服務應仍存活');
  const diagnostics = await api('/api/diagnostics');
  assert.deepEqual(diagnostics.body.report.checks.filter((check) => check.id !== 'network' && check.status === 'fail'), [], '本機診斷不得出現失敗項目');
  assert.ok(diagnostics.body.report.checks.some((check) => check.id === 'network'), '外部網路診斷應獨立列出');
});

test('整合：提前停止穩定度測試會產生 INTERRUPTED 報告', async () => {
  const started = await api('/api/soak/start', { method: 'POST', body: { hours: 1 } });
  assert.equal(started.body.ok, true);
  const stopped = await api('/api/soak/stop', { method: 'POST', body: {} });
  assert.equal(stopped.body.report.completed, false);
  assert.equal(stopped.body.report.verdict, 'INTERRUPTED');
  assert.ok(stopped.body.report.coveragePercent < 100);
  assert.match(stopped.body.markdown, /INTERRUPTED/);
});

test('整合：診斷與一鍵修復可用', async () => {
  const report = await api('/api/diagnostics');
  assert.equal(report.status, 200);
  assert.ok(report.body.report.checks.length >= 10);
  const repair = await api('/api/diagnostics/repair', { method: 'POST', body: {} });
  assert.equal(repair.body.ok, true);
  assert.ok(repair.body.actions.includes('已重新儲存設定'));
  assert.ok(repair.body.actions.includes('已重新套用音訊設定'));
  assert.ok(!repair.body.actions.some((action) => /清理.*語音|重建本機服務/.test(action)));
  const text = await api('/api/diagnostics/report', { method: 'POST', body: {} });
  assert.match(text.body.text, /診斷報告/);
  assert.ok(!/AIza[A-Za-z0-9_-]{10,}/.test(text.body.text), '報告不得包含金鑰');
});

test('整合：備份與還原', async () => {
  await api('/api/settings', { method: 'POST', body: { theme: 'light' } });
  const backup = await api('/api/backup/create', { method: 'POST', body: { includeAssets: true } });
  assert.equal(backup.body.ok, true);
  assert.ok(fs.existsSync(backup.body.backup.file));

  await api('/api/settings', { method: 'POST', body: { theme: 'dark' } });
  const restored = await api('/api/backup/restore', { method: 'POST', body: { file: backup.body.backup.file } });
  assert.equal(restored.body.ok, true);
  assert.equal(restored.body.settings.theme, 'light', '應還原到備份時的設定');
});

test('整合：語音測試與語音試聽不會讓服務中斷', async () => {
  const test1 = await api('/api/tts/test', { method: 'POST', body: { text: '整合測試語音' } });
  assert.equal(test1.status, 200);
  const preview = await api('/api/tts/preview', { method: 'POST', body: { engine: 'webspeech', voiceId: 'webspeech', text: '試聽' } });
  assert.equal(preview.body.ok, true);
  assert.equal(typeof preview.body.id, 'string');
});

test('整合：主播下播保留目前歌曲，再開播從同一首開始', async () => {
  await api('/api/queue/clear', { method: 'POST', body: {} });
  await api('/api/assistant/start', { method: 'POST', body: {} });
  const { assets } = (await api('/api/bootstrap')).body;
  const [first, second] = assets.filter((asset) => asset.mime.startsWith('audio/'));
  const add = (assetId) => api('/api/queue/add', { method: 'POST', body: { assetId, mode: 'queue' } });
  assert.equal((await add(first.id)).body.ok, true);
  assert.equal((await add(second.id)).body.ok, true);
  await api('/api/assistant/stop', { method: 'POST', body: {} });
  const paused = (await api('/api/queue')).body.queue;
  assert.equal(paused.currentId, null);
  assert.deepEqual(paused.items.map((item) => [item.assetId, item.status]),
    [[first.id, 'queued'], [second.id, 'queued']]);
  await api('/api/assistant/start', { method: 'POST', body: {} });
  assert.equal((await api('/api/queue')).body.queue.current.assetId, first.id);
  await api('/api/queue/skip', { method: 'POST', body: {} });
  assert.equal((await api('/api/queue/previous', { method: 'POST', body: {} })).body.ok, true);
  const replay = (await api('/api/queue')).body.queue;
  assert.equal(replay.current.assetId, first.id);
  assert.ok(replay.items.some((item) => item.assetId === second.id && item.status === 'queued'));
  await api('/api/queue/clear', { method: 'POST', body: {} });
});

test('整合：無 Pear 時本機來源仍可搜尋，授權 LRC 才能寫入', async () => {
  const dashboard = (await api('/api/bootstrap')).body;
  const local = dashboard.assets.find((asset) => asset.mime.startsWith('audio/'));
  const result = await api('/api/music/search', { method: 'POST', body: { query: local.name, source: 'local' } });
  assert.ok(result.body.songs.some((song) => song.assetId === local.id));
  await api('/api/queue/clear', { method: 'POST', body: {} });
  await api('/api/queue/add', { method: 'POST', body: { assetId: local.id } });
  const trackId = (await api('/api/status')).body.nowPlaying.item.id;
  const body = { trackId, text: '[00:00.00] 測試字幕' };
  assert.equal((await api('/api/music/lyrics', { method: 'POST', body })).body.ok, false);
  assert.equal((await api('/api/music/lyrics', { method: 'POST', body: { ...body, authorized: true } })).body.ok, true);
  assert.equal((await api('/api/music/lyrics', { method: 'POST', body: { trackId, text: '' } })).body.ok, true);
  await api('/api/queue/clear', { method: 'POST', body: {} });
});

test('整合：開播準備使用 Pear 狀態，正式模式拒絕注入模擬送禮', async () => {
  await api('/api/assistant/stop', { method: 'POST', body: {} });
  await api('/api/settings', { method: 'POST', body: { tiktok: { adapter: 'connector', enabled: false } } });
  try {
    const started = await api('/api/start-all', { method: 'POST', body: {} });
    assert.ok(started.body.notes.some(({ text }) => /Pear/.test(text)));
    assert.ok(started.body.notes.every(({ text }) => !/未設定 YouTube 金鑰/.test(text)));
    const event = await api('/api/simulate', { method: 'POST', body: { type: 'gift', giftName: '熊貓' } });
    assert.equal(event.status, 409);
  } finally {
    await api('/api/assistant/stop', { method: 'POST', body: {} });
    await api('/api/settings', { method: 'POST', body: { tiktok: { adapter: 'simulator', enabled: true } } });
    await api('/api/assistant/start', { method: 'POST', body: {} });
  }
});

test('整合：停止助手會清理狀態', async () => {
  const stopped = await api('/api/assistant/stop', { method: 'POST', body: {} });
  assert.equal(stopped.status, 200);
  const status = await api('/api/status');
  assert.equal(status.body.status.app.state, 'idle');
});

test('整合：設定檔損壞時自動從備份還原', async () => {
  child?.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 600));

  // 先製造一次備份（第 2 次寫入會把前一版放進 backups）
  const settingsPath = path.join(DATA_DIR, 'settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify({ version: 1, theme: 'light', wizardCompleted: true }));
  const restart1 = spawn(process.execPath, [path.join(ROOT, 'dist/main/headless.js')], {
    env: { ...process.env, TLA_DATA_DIR: DATA_DIR, TLA_PORT: String(PORT + 1), TLA_HEADLESS: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve) => {
    restart1.stdout.on('data', (chunk) => {
      if (String(chunk).includes('TLA_READY')) resolve();
    });
  });
  restart1.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 500));

  // 破壞設定檔
  fs.writeFileSync(settingsPath, '{ 這不是合法的 JSON ');

  child = spawn(process.execPath, [path.join(ROOT, 'dist/main/headless.js')], {
    env: { ...process.env, TLA_DATA_DIR: DATA_DIR, TLA_PORT: String(PORT + 2), TLA_HEADLESS: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const info = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('還原後啟動逾時')), 20000);
    child.stdout.on('data', (chunk) => {
      const match = /TLA_READY (\{.*\})/.exec(String(chunk));
      if (match) {
        clearTimeout(timer);
        resolve(JSON.parse(match[1]));
      }
    });
  });
  baseUrl = `http://127.0.0.1:${info.port}`;
  token = new URL(info.url).searchParams.get('t');
  const boot = await api('/api/bootstrap');
  assert.equal(boot.status, 200, '設定檔損壞後仍應能啟動');
  assert.equal(typeof boot.body.settings.theme, 'string');
});
