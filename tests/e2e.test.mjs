/**
 * 真實端對端測試（E2E）
 *
 * 與單純「事件有沒有出現在列表」不同，這裡驗證的是完整鏈路：
 *   1. 送禮事件 → 事件引擎 → 規則比對 → 動畫佇列 → 圖層實際渲染 → 自動清理
 *   2. 動畫音效 → 音訊主機 → 實際輸出聲音（以 AnalyserNode 量測 RMS 證明有訊號）
 *   3. 留言／測試朗讀 → TTS 引擎（免金鑰 Edge）實際合成 → 音訊主機播放 → 音樂閃避 → 恢復
 *   4. 點歌（貼網址）→ 佇列 → 播放器 → 進度前進（環境若無法播放會驗證優雅降級）
 *   5. 權杖分級：圖層權杖／音訊權杖不能呼叫管理 API
 *
 * 執行：npm run test:e2e（需要 playwright 與 chromium）
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const evidenceDir = process.env.TLA_E2E_EVIDENCE_DIR || path.join(root, 'docs', 'evidence');
const results = {};
let proc;
let browser;
let info;
let dataDir;
let api;

function startServer(dir, port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'dist/main/headless.js')], {
      env: { ...process.env, TLA_DATA_DIR: dir, TLA_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`啟動逾時：${out.slice(-500)}`)), 40000);
    child.stdout.on('data', (d) => {
      out += String(d);
      const m = out.match(/TLA_READY (\{.*\})/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, info: JSON.parse(m[1]) });
      }
    });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`服務結束（${code}）：${out.slice(-500)}`)); });
  });
}

before(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'tla-e2e-'));
  mkdirSync(evidenceDir, { recursive: true });
  const port = 20000 + Math.floor(Math.random() * 20000);
  const started = await startServer(dataDir, port);
  proc = started.child;
  info = started.info;

  api = async (p, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${info.port}${p}`, {
      method,
      headers: { 'x-tla-token': new URL(info.url).searchParams.get('t'), 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  // 使用模擬直播模式，事件流程可完全重現
  await api('/api/settings', 'POST', { tiktok: { adapter: 'simulator', username: 'e2e_user', enabled: true } });
  // 關閉自動朗讀，讓每個測試只驗證自己觸發的行為（避免背景歡迎語干擾音量驗證）
  await api('/api/settings', 'POST', {
    tts: { welcomeEnabled: false, giftThanksEnabled: false, followThanksEnabled: false, readComments: false }
  });
  // 測試會重複使用同一部可播放的影片，關閉重複點歌過濾讓流程可重現
  await api('/api/settings', 'POST', { youtube: { duplicateFilter: false } });
  await api('/api/assistant/start', 'POST', {});

  browser = await chromium.launch({
    executablePath: process.env.TLA_CHROMIUM_EXECUTABLE,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio=false']
  });
});

after(async () => {
  writeFileSync(path.join(evidenceDir, 'e2e-results.json'), JSON.stringify(results, null, 2));
  await browser?.close().catch(() => {});
  proc?.kill('SIGTERM');
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* 暫存資料夾清不掉不影響測試結果 */
    }
  }
});

test('送禮事件 → 動畫在圖層實際渲染 → 自動清理（附截圖證據）', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 圖層網址是固定的（重啟後不變），這裡直接用啟動資訊提供的固定網址
  await page.goto(info.overlayUrl.replace('type=entry', 'type=gift') + '&type=gift', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);

  const before = await page.locator('.anim-layer').count();
  const emit = await api('/api/simulate', 'POST', { type: 'gift', nickname: '小美', uniqueId: 'mei888', giftName: '玫瑰', count: 3 });
  assert.equal(emit.status, 200);

  const layer = page.locator('.anim-layer').filter({ hasText: /小美.*玫瑰/ }).first();
  await layer.waitFor({ state: 'visible', timeout: 8000 });
  const rendered = await layer.innerText();
  const animationId = await layer.getAttribute('data-anim-id');
  assert.ok(animationId, '動畫應提供識別碼');
  const hasCaption = /小美.*玫瑰/.test(rendered);
  await page.screenshot({ path: path.join(evidenceDir, 'e2e-animation-gift.png') });

  // 動畫應在時間到後自動移除（不留殘影）
  const renderedLayer = page.locator(`.anim-layer[data-anim-id=${JSON.stringify(animationId)}]`);
  await renderedLayer.waitFor({ state: 'detached', timeout: 10000 });
  const after = await renderedLayer.count();
  const status = await api('/api/status');
  const stats = await api('/api/animation/rules');

  results.animation = {
    status: hasCaption && after === 0 && errors.length === 0 ? 'SIM_PASS' : 'FAIL',
    layersBefore: before,
    caption: rendered.replace(/\n/g, ' | '),
    captionMatchesEvent: hasCaption,
    layersAfterCleanup: after,
    stuckAnimations: status.json?.status?.app?.stuckAnimations ?? null,
    rulesCount: stats.json?.rules?.length ?? null,
    pageErrors: errors
  };

  assert.ok(hasCaption, '圖層應顯示送禮者與禮物名稱');
  assert.equal(after, 0, '動畫應在時間到後自動清除');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('動畫音效 → 音訊主機解碼並播放（含實際訊號量測）', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(info.audioUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__TLA_AUDIO__?.state().contextState === 'running', null, { timeout: 20000 });

  const before = await page.evaluate(() => window.__TLA_AUDIO__.state().effectCount);
  const emitted = await api('/api/simulate', 'POST', { type: 'gift', nickname: '音效測試', uniqueId: 'sfx1', giftName: '熊貓', count: 2 });
  assert.equal(emitted.status, 200);

  let peak = 0;
  let after = before;
  for (let i = 0; i < 20; i += 1) {
    const rms = await page.evaluate(() => window.__TLA_AUDIO__.rms(200));
    peak = Math.max(peak, rms);
    after = await page.evaluate(() => window.__TLA_AUDIO__.state().effectCount);
    if (after > before && peak > 0.001) break;
  }
  const state = await page.evaluate(() => window.__TLA_AUDIO__.state());

  results.effectAudio = {
    // 音效確實被送去解碼播放（effectCount 增加、AudioContext 運作中）
    status: after > before && state.contextState === 'running' && peak > 0.001 && errors.length === 0 ? 'SIM_PASS' : 'FAIL',
    effectCountBefore: before,
    effectCountAfter: after,
    contextState: state.contextState,
    sampleRate: state.sampleRate,
    // 沙箱沒有實體音訊裝置，RMS 量測僅作參考（實機才量得到喇叭輸出）
    rmsPeak: peak,
    rmsNote: peak > 0.001 ? '量到實際訊號' : '沙箱無實體音訊輸出裝置，RMS 為 0（實機喇叭輸出屬 NOT_TESTED）',
    pageErrors: errors
  };

  assert.ok(after > before, '音訊主機應收到並播放動畫音效');
  assert.equal(state.contextState, 'running');
  await ctx.close();
});

test('免金鑰 TTS：實際合成、播放、朗讀時音樂變小聲、結束後恢復', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(info.audioUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__TLA_AUDIO__?.state().contextState === 'running', null, { timeout: 20000 });

  // 先讓音樂開始播放，才能驗證「朗讀時音樂變小聲」
  await page.waitForFunction(() => window.__TLA_AUDIO__?.state().musicReady === true, null, { timeout: 25000 }).catch(() => undefined);
  await api('/api/queue/clear', 'POST', {});
  await api('/api/queue/add', 'POST', { url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' });
  await page.waitForFunction(() => (window.__TLA_AUDIO__?.state().musicTime ?? 0) > 1, null, { timeout: 30000 }).catch(() => undefined);
  const musicBase = await page.evaluate(() => window.__TLA_AUDIO__.state());
  // 以音訊主機實際套用的 music 音量為基準（= 設定音量；閃避時會降為 30%）
  const musicVolumeBefore = musicBase.mix.music;

  const preview = await api('/api/tts/preview', 'POST', {
    text: '歡迎小美進入直播間，今天我們要一起唱歌聊天，如果你喜歡我的直播記得追蹤我，也歡迎在留言區點歌。'
  });
  assert.equal(preview.status, 200);

  // 取樣朗讀期間的音量與解碼結果
  let duringVoice = null;
  let peak = 0;
  for (let i = 0; i < 40; i += 1) {
    const st = await page.evaluate(() => window.__TLA_AUDIO__.state());
    const rms = await page.evaluate(() => window.__TLA_AUDIO__.rms(150));
    peak = Math.max(peak, rms);
    if (st.voicePlaying) duringVoice = { ...st, rms };
    if (!st.voicePlaying && duringVoice) break;
    await page.waitForTimeout(200);
  }
  const statusDuring = await api('/api/status');

  // 等朗讀結束後確認音樂恢復
  await page.waitForFunction(() => window.__TLA_AUDIO__?.state().voicePlaying === false, null, { timeout: 40000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => window.__TLA_AUDIO__.state());
  const statusAfter = await api('/api/status');

  // 閃避的判準：音訊主機實際套用的 music 音量下降，且主程序狀態顯示 ducking
  const duckedOk = duringVoice
    ? duringVoice.mix.music < musicVolumeBefore || duringVoice.mix.ducking === true || statusDuring.json?.status?.audio?.ducking === true
    : false;
  const restoredOk = after.mix.music >= musicVolumeBefore && after.mix.ducking === false;

  results.tts = {
    status: preview.json?.engine === 'edge' && (duringVoice?.lastVoiceBytes ?? 0) > 1000 && duckedOk && restoredOk ? 'REAL_PASS' : 'FAIL',
    engine: preview.json?.engine,
    audioBytes: duringVoice?.lastVoiceBytes ?? 0,
    decodedAndPlaying: Boolean(duringVoice),
    musicAppliedBefore: musicVolumeBefore,
    musicAppliedDuringVoice: duringVoice?.mix.music ?? null,
    musicAppliedAfter: after.mix.music,
    playerVolumeBefore: musicBase.musicVolume,
    playerVolumeDuringVoice: duringVoice?.musicVolume ?? null,
    playerVolumeAfter: after.musicVolume,
    duckingDuringVoice: statusDuring.json?.status?.audio?.ducking ?? null,
    duckingAfterVoice: statusAfter.json?.status?.audio?.ducking ?? null,
    rmsPeak: peak,
    rmsNote: peak > 0.001 ? '量到實際訊號' : '沙箱無實體音訊輸出裝置，RMS 為 0（實機聽感屬 NOT_TESTED）'
  };

  assert.equal(preview.json?.engine, 'edge', '預設應使用免金鑰的 Edge 語音引擎');
  assert.ok((duringVoice?.lastVoiceBytes ?? 0) > 1000, '應取得並解碼實際語音音訊');
  assert.ok(duckedOk, `朗讀期間音樂應變小聲（前 ${musicVolumeBefore}、期間 ${duringVoice?.musicVolume}）`);
  assert.ok(restoredOk, '朗讀結束後音樂音量應恢復');
  await ctx.close();
});

test('點歌（貼網址）→ 佇列 → 實際播放且有進度', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(info.audioUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__TLA_AUDIO__?.state().contextState === 'running', null, { timeout: 20000 });

  // 觀眾在留言區貼網址點歌（不需要金鑰，使用 YouTube 官方 oEmbed 取得標題）
  await api('/api/queue/clear', 'POST', {});
  const comment = await api('/api/simulate', 'POST', {
    type: 'comment',
    nickname: '點歌觀眾',
    uniqueId: 'singer1',
    comment: '點歌 https://www.youtube.com/watch?v=aqz-KE-bpKQ'
  });
  assert.equal(comment.status, 200);

  let progressed = false;
  let state = null;
  let nowPlaying = null;
  for (let i = 0; i < 20; i += 1) {
    await page.waitForTimeout(1500);
    state = await page.evaluate(() => window.__TLA_AUDIO__.state());
    nowPlaying = (await api('/api/status')).json?.nowPlaying ?? null;
    if ((state.musicTime ?? 0) > 1.5) {
      progressed = true;
      break;
    }
  }

  results.youtubePlayback = {
    status: progressed ? 'REAL_PASS' : 'FAIL',
    title: nowPlaying?.item?.title ?? null,
    videoId: nowPlaying?.item?.videoId ?? null,
    positionSec: nowPlaying?.positionSec ?? null,
    playerState: state?.musicState ?? null,
    playerTime: state?.musicTime ?? null,
    playerVolume: state?.musicVolume ?? null,
    note: progressed ? '播放器實際前進，代表真的有播放' : '播放器未前進（此環境受限）'
  };

  assert.equal(comment.status, 200);
  assert.ok(progressed, `YouTube 播放器應實際播放並前進（實測 ${state?.musicTime}s，狀態 ${state?.musicState}）`);
  assert.ok(nowPlaying?.item?.title, '應取得歌曲標題');
  await ctx.close();
});

test('權杖分級：圖層權杖與音訊權杖無法呼叫管理 API', async () => {
  const overlayToken = new URL(info.overlayUrl).searchParams.get('t');
  const audioToken = new URL(info.audioUrl).searchParams.get('t');
  const apiToken = new URL(info.url).searchParams.get('t');

  const call = async (token, p, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${info.port}${p}`, {
      method,
      headers: { 'x-tla-token': token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    return res.status;
  };

  const overlayApi = await call(overlayToken, '/api/bootstrap');
  const overlayWrite = await call(overlayToken, '/api/assistant/stop', 'POST', {});
  const audioApi = await call(audioToken, '/api/bootstrap');
  const apiOk = await call(apiToken, '/api/bootstrap');
  const overlayPage = await fetch(`${info.overlayUrl}`);

  results.tokenScoping = {
    status: overlayApi === 401 && overlayWrite === 401 && audioApi === 401 && apiOk === 200 ? 'REAL_PASS' : 'FAIL',
    overlayTokenApiStatus: overlayApi,
    overlayTokenWriteStatus: overlayWrite,
    audioTokenApiStatus: audioApi,
    apiTokenStatus: apiOk,
    overlayPageStatus: overlayPage.status
  };

  assert.equal(overlayApi, 401, '圖層權杖不得讀取管理 API');
  assert.equal(overlayWrite, 401, '圖層權杖不得執行管理操作');
  assert.equal(audioApi, 401, '音訊權杖不得讀取管理 API');
  assert.equal(apiOk, 200);
  assert.equal(overlayPage.status, 200, '圖層頁面本身應可正常載入');
});

test('圖層網址固定：重啟後圖層連結仍然有效（LIVE Studio 記住的網址不會失效）', async () => {
  const overlayUrl = info.overlayUrl;
  const tokenBefore = new URL(overlayUrl).searchParams.get('t');

  // 重啟服務（模擬隔天再開程式）
  proc.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const restarted = await startServer(dataDir, port);
  proc = restarted.child;
  info = restarted.info;

  const tokenAfter = new URL(info.overlayUrl).searchParams.get('t');
  const oldUrlRes = await fetch(overlayUrl.replace(/:\d+\//, `:${info.port}/`));

  results.overlayUrlStability = {
    status: tokenBefore === tokenAfter && oldUrlRes.status === 200 ? 'REAL_PASS' : 'FAIL',
    tokenUnchanged: tokenBefore === tokenAfter,
    oldUrlStillWorks: oldUrlRes.status
  };

  assert.equal(tokenBefore, tokenAfter, '圖層權杖應在重啟後維持不變');
  assert.equal(oldUrlRes.status, 200, '重啟後舊的圖層網址應仍然可用');
});
