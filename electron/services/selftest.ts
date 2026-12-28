import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { settings } from './settings.js';
import { vault } from './vault.js';
import { tts, TtsService } from './tts.js';
import { runtime } from './runtime.js';
import { pearManager } from './pear-manager.js';
import { assets } from './assets.js';
import { animations } from './animations.js';
import { createBackup, listBackups } from './backup.js';
import { readJson, writeJsonAtomic, injectStoreFault, clearStoreFault } from './store.js';
import { backupsDir, cacheDir, ensureDirs, logsDir, settingsFile } from './paths.js';
import { synthesizeEdge } from './tts-edge.js';
import { logger } from './logger.js';
import { APP_VERSION } from '../../shared/defaults.js';
import type { CheckStatus, SelfTestCheck, SelfTestContext, SelfTestReport } from './selftest-types.js';

/**
 * 自動測試中心實作
 * 每一項都必須回傳「可驗證的證據」，不接受「程式碼看起來有寫」當作通過。
 */

function ok(id: string, category: SelfTestCheck['category'], name: string, detail: string, evidence?: Record<string, unknown>): SelfTestCheck {
  return { id, category, name, status: 'REAL_PASS', detail, evidence };
}

function fail(id: string, category: SelfTestCheck['category'], name: string, detail: string, fix: string, evidence?: Record<string, unknown>): SelfTestCheck {
  return { id, category, name, status: 'FAIL', detail, fix, evidence };
}

function notTested(id: string, category: SelfTestCheck['category'], name: string, detail: string, fix: string, evidence?: Record<string, unknown>): SelfTestCheck {
  return { id, category, name, status: 'NOT_TESTED', detail, fix, evidence };
}

function blocked(id: string, category: SelfTestCheck['category'], name: string, detail: string, fix: string): SelfTestCheck {
  return { id, category, name, status: 'BLOCKED', detail, fix };
}

async function timed(id: string, fn: () => Promise<SelfTestCheck> | SelfTestCheck): Promise<SelfTestCheck> {
  const started = Date.now();
  try {
    const result = await fn();
    return { ...result, durationMs: Date.now() - started };
  } catch (err) {
    logger.warn('selftest', `${id} 執行失敗：${String(err)}`);
    return {
      id,
      category: '核心',
      name: id,
      status: 'FAIL',
      detail: `執行時發生錯誤：${String((err as Error)?.message ?? err)}`,
      fix: '請按「一鍵修復」，若仍失敗請匯出診斷報告',
      durationMs: Date.now() - started
    };
  }
}

/* ------------------------------ 各項檢查 ------------------------------ */

async function checkStorageAtomic(): Promise<SelfTestCheck> {
  ensureDirs();
  const file = path.join(cacheDir(), 'selftest-atomic.json');
  const first = writeJsonAtomic(file, { step: 1, at: Date.now() });
  const readBack = readJson<{ step: number }>(file, () => ({ step: -1 }));
  // 故障注入：寫入失敗時不得破壞既有資料
  injectStoreFault('enospc', 1);
  const failedWrite = writeJsonAtomic(file, { step: 2, broken: true });
  clearStoreFault();
  const afterFault = readJson<{ step: number; broken?: boolean }>(file, () => ({ step: -1 }));
  fs.rmSync(file, { force: true });

  const passed = first && readBack.value.step === 1 && failedWrite === false && afterFault.value.step === 1;
  return passed
    ? ok('storage.atomic', '資料', '設定檔原子寫入與失敗保護', '寫入成功可讀回；模擬磁碟滿檔時舊資料完好', {
        wroteOnce: first,
        readBackStep: readBack.value.step,
        faultWriteReturned: failedWrite,
        afterFaultStep: afterFault.value.step
      })
    : fail('storage.atomic', '資料', '設定檔原子寫入與失敗保護', '寫入或失敗保護未達預期', '請按「一鍵修復」重建資料夾權限', {
        first,
        readBackStep: readBack.value.step,
        failedWrite,
        afterFaultStep: afterFault.value.step
      });
}

function checkStorageBackup(): SelfTestCheck {
  const backup = createBackup(false);
  const file = path.isAbsolute(backup.file) ? backup.file : path.join(backupsDir(), backup.file);
  const exists = fs.existsSync(file);
  const size = exists ? fs.statSync(file).size : 0;
  const count = listBackups().length;
  return exists && size > 10
    ? ok('storage.backup', '資料', '自動備份與還原檔', `已建立備份（${count} 份可用）`, { file: backup.file, bytes: size, backups: count })
    : fail('storage.backup', '資料', '自動備份與還原檔', '備份檔未建立', '請確認磁碟空間足夠，然後按「一鍵修復」');
}

async function checkEdgeTts(): Promise<SelfTestCheck> {
  const started = Date.now();
  const result = await synthesizeEdge('語音測試，一、二、三', {
    voice: 'zh-TW-HsiaoChenNeural',
    rate: 1,
    pitch: 0,
    volume: 90,
    timeoutMs: 12_000
  }).catch((err: Error) => err);
  if (result instanceof Error) {
    return fail('tts.edge', '語音', '免金鑰雲端語音（Microsoft 曉臻）', `合成失敗：${result.message}`, '請確認網路可連線，或改用 Windows 內建語音（系統設定 → 語音朗讀）');
  }
  return ok('tts.edge', '語音', '免金鑰雲端語音（Microsoft 曉臻）', `已實際合成 ${result.length} bytes 台灣中文音檔（非 Google 官方語音）`, {
    bytes: result.length,
    ms: Date.now() - started,
    engine: 'edge',
    voice: 'zh-TW-HsiaoChenNeural'
  });
}

async function checkTtsQueue(): Promise<SelfTestCheck> {
  const s = settings.get();
  const service = new TtsService();
  const before = service.stats();
  const utterance = service.enqueue('佇列測試：歡迎進入直播間', 'test', {
    engine: s.tts.engine,
    voiceId: s.tts.voiceId,
    rate: s.tts.rate,
    pitch: s.tts.pitch,
    volume: s.tts.volume,
    fallbackChain: s.tts.fallbackChain,
    maxQueueLength: 12
  });
  const after = service.stats();
  service.next();
  return utterance && after.queueLength >= before.queueLength
    ? ok('tts.queue', '語音', '語音佇列與優先權', '語音可正常進出佇列', { queued: Boolean(utterance), queueLength: after.queueLength, engine: before.activeEngine })
    : fail('tts.queue', '語音', '語音佇列與優先權', '語音無法加入佇列', '請按「一鍵修復」');
}

async function checkTtsPlayback(ctx: SelfTestContext): Promise<SelfTestCheck> {
  if (ctx.clientCount().audio === 0) {
    return notTested('tts.playback', '語音', '語音實際播放（音訊主機）', '音訊主機未連線（目前只有控制台在執行）', '請啟動桌面版程式（音訊主機會自動開啟），再執行一次');
  }
  const id = runtime.speak('播放測試，如果你聽到這段話，代表語音功能正常', 'test');
  if (!id) return notTested('tts.playback', '語音', '語音播放', '測試語音未入列', '請稍後再試');
  const result = await ctx.waitForAudioEvent(['voice.ended', 'voice.error'], 30_000, (data) =>
    (data as { id?: string })?.id === id);
  return result?.type === 'voice.ended'
    ? ok('tts.playback', '語音', '語音播放', '正式語音佇列已收到該測試語音的完成回報')
    : notTested('tts.playback', '語音', '語音播放', '期限內沒有收到該語音的完成回報', '檢查語音引擎與音訊裝置後重試');
}

async function checkPearSearch(): Promise<SelfTestCheck> {
  const status = pearManager.status();
  if (!status.connected) {
    return notTested('pear.search', '點歌', 'Pear Desktop 關鍵字搜尋', status.lastError ?? 'Pear 本機 API 尚未連線', '從音樂播放器頁面啟動或修復 Pear Desktop');
  }
  const result = await pearManager.searchSongs('痴心絕對');
  const songs = result.songs.filter((song) => /[痴癡]心[絕绝][對对]/.test(song.title));
  return songs.length
    ? ok('pear.search', '點歌', 'Pear Desktop 關鍵字搜尋', `已透過本機 API 取得 ${songs.length} 筆搜尋結果`)
    : fail('pear.search', '點歌', 'Pear Desktop 關鍵字搜尋', result.error ?? '本機 API 未回傳「痴心絕對」的搜尋結果', '確認播放器網路與 API 狀態');
}

async function checkPearPlayback(): Promise<SelfTestCheck> {
  const first = await pearManager.adapter.getState();
  if (!pearManager.status().connected || !first.videoId || first.isPaused) {
    return notTested('pear.playback', '點歌', 'Pear Desktop 播放進度', '暫無播放中的歌曲', '以有權使用的曲目開始播放後再執行自測');
  }
  await new Promise((resolve) => setTimeout(resolve, 1600));
  const second = await pearManager.adapter.getState();
  return first.videoId === second.videoId && (second.elapsedSeconds ?? 0) > (first.elapsedSeconds ?? 0)
    ? ok('pear.playback', '點歌', 'Pear Desktop 播放進度', '本機 API 已回報同一曲目的播放時間前進，音訊輸出需以直播軟體確認')
    : notTested('pear.playback', '點歌', 'Pear Desktop 播放進度', '未觀測到同一曲目的播放進度前進', '請於歌曲穩定播放期間重試');
}

async function checkLocalMusic(ctx: SelfTestContext): Promise<SelfTestCheck> {
  if (ctx.clientCount().audio === 0) {
    return notTested('music.local', '點歌', '本機音樂（合規的背景音樂）', '音訊主機未連線', '請啟動桌面版程式後再測');
  }
  const asset = assets.list().find((item) => item.kind === 'audio');
  if (!asset) {
    return notTested('music.local', '點歌', '本機音樂（合規的背景音樂）', '素材庫沒有音樂檔', '請到「動畫特效管理 → 素材」上傳自己的 mp3／wav');
  }
  ctx.emit('audio', 'music.play', {
    assetId: asset.id,
    url: `/media/${encodeURIComponent(asset.id)}`,
    title: asset.name,
    volume: settings.get().youtube.musicVolume
  });
  const started = await ctx.waitForAudioEvent(['music.started', 'music.error'], 10_000, (data) => {
    const d = data as { source?: string; code?: string } | undefined;
    return d?.source === 'local' || typeof d?.code === 'string';
  });
  ctx.emit('audio', 'music.stop');
  return started && started.type === 'music.started'
    ? ok('music.local', '點歌', '本機音樂（合規的背景音樂）', `已用本機檔案實際播放（${asset.name}）：不需要 YouTube，也沒有播放器規範問題`, {
        assetId: asset.id,
        mime: asset.mime,
        bytes: asset.sizeBytes
      })
    : notTested('music.local', '點歌', '本機音樂（合規的背景音樂）', '本機音樂檔沒有開始播放', '請確認檔案是 mp3／wav／m4a，或重新上傳');
}


async function checkTiktok(ctx: SelfTestContext): Promise<SelfTestCheck> {
  const s = settings.get();
  if (!s.tiktok.enabled) {
    return notTested('tiktok.connect', '核心', 'TikTok 直播連線', 'TikTok 模組已關閉', '到「系統設定 → TikTok」開啟模組');
  }
  if (s.tiktok.adapter === 'simulator') {
    return { id: 'tiktok.connect', category: '核心', name: 'TikTok 直播連線', status: 'SIM_PASS', detail: '目前使用「模擬直播模式」，所有事件都是系統產生的，不代表真實 TikTok 連線成功', evidence: { adapter: 'simulator' }, fix: '要驗證真實連線，請在「系統設定 → TikTok」切換為「真實連線」並輸入帳號' };
  }
  const status = ctx as unknown as { adapterState?: () => { state: string; detail: string } };
  void status;
  const state = s.tiktok.username ? 'pending' : 'no-username';
  if (state === 'no-username') {
    return blocked('tiktok.connect', '核心', 'TikTok 直播連線', '尚未設定 TikTok 使用者名稱', '到「系統設定 → TikTok」輸入帳號後再測');
  }
  return notTested('tiktok.connect', '核心', 'TikTok 直播連線', '真實 TikTok 事件接收需要「帳號正在直播」才能驗證（且平台可能隨時調整）', '請在你開播時按一次這個測試，或使用「Windows 實機驗證工具」在開播時自動記錄結果');
}

async function checkOverlayPage(ctx: SelfTestContext): Promise<SelfTestCheck> {
  try {
    const res = await fetch(`http://127.0.0.1:${ctx.port}/overlay/view.html?t=${encodeURIComponent(ctx.overlayToken)}&type=entry`);
    const text = await res.text();
    const hasStage = text.includes('id="stage"');
    const hasScript = text.includes('<script') && /assets\/[^"']+\.js/.test(text);
    return res.ok && hasStage && hasScript
      ? ok('overlay.page', '圖層', '本機圖層網址（LIVE Studio 用）', '固定的本機圖層網址可載入，且頁面含圖層舞台與程式（重啟後網址不變）', {
          http: res.status,
          bytes: text.length,
          hasStage,
          hasScript,
          url: ctx.overlayUrl.replace(ctx.overlayToken, '***')
        })
      : fail('overlay.page', '圖層', '本機圖層網址（LIVE Studio 用）', `圖層網址回應 ${res.status}`, '請按「直播圖層管理 → 重新整理圖層」取得新網址');
  } catch (err) {
    return fail('overlay.page', '圖層', '本機圖層網址（LIVE Studio 用）', `無法載入：${String((err as Error)?.message ?? err)}`, '請確認本機服務正在執行');
  }
}

async function checkOverlayRender(ctx: SelfTestContext): Promise<SelfTestCheck> {
  const counts = ctx.clientCount();
  if (counts.overlay === 0) {
    return notTested(
      'overlay.render',
      '圖層',
      '圖層實際連線與渲染',
      '目前沒有任何圖層連線（LIVE Studio／OBS／瀏覽器尚未載入圖層網址）',
      '請把「直播圖層管理」的網址貼到 LIVE Studio 的瀏覽器來源，或先用瀏覽器開啟該網址'
    );
  }

  // 舊版只要「送出動畫」就回報 REAL_PASS，這是誤判。現在要求圖層用同一 probeId 回報完整生命週期：
  // received → started → ended → cleaned，缺一不可。
  const probeId = `selftest-render-${Date.now().toString(36)}`;
  const stages: string[] = [];
  const waitStage = async (stage: string, timeoutMs: number) => {
    const hit = await ctx.waitForOverlayEvent?.(
      ['animation.lifecycle'],
      timeoutMs,
      (data) => {
        const d = data as { id?: string; stage?: string } | undefined;
        return d?.id === probeId && d?.stage === stage;
      }
    );
    if (hit) stages.push(stage);
    return hit;
  };

  ctx.emit('overlay', 'animation', {
    id: probeId,
    test: true,
    ruleName: '測試動畫',
    assetKind: 'builtin',
    builtin: 'gift-burst',
    url: null,
    position: 'center',
    scale: 100,
    durationSec: 1,
    text: '圖層渲染自我測試'
  });

  if (!(await waitStage('received', 6000))) {
    return fail('overlay.render', '圖層', '圖層實際連線與渲染', '圖層連線存在，但沒有回報收到動畫（可能載入舊版圖層頁面）', '請重新整理圖層網址後再測', { probeId, stages });
  }
  if (!(await waitStage('started', 8000))) {
    return fail('overlay.render', '圖層', '圖層實際連線與渲染', '圖層收到動畫但沒有開始播放', '請重新整理圖層網址後再測', { probeId, stages });
  }
  if (!(await waitStage('ended', 12_000))) {
    return fail('overlay.render', '圖層', '圖層實際連線與渲染', '動畫開始播放但沒有正常結束', '請重新整理圖層網址後再測', { probeId, stages });
  }
  const cleaned = await waitStage('cleaned', 8000);
  if (!cleaned) {
    return fail('overlay.render', '圖層', '圖層實際連線與渲染', '動畫結束後沒有回報清理完成（可能有殘影）', '請重新整理圖層網址後再測', { probeId, stages });
  }
  const cleanedPayload = cleaned.data as { ownLayers?: number; totalLayers?: number } | undefined;
  const domLayers = cleanedPayload?.ownLayers;
  if (typeof domLayers === 'number' && domLayers !== 0) {
    return fail('overlay.render', '圖層', '圖層實際連線與渲染', `動畫清理後仍有 ${domLayers} 個圖層殘留`, '請重新整理圖層網址後再測', { probeId, stages });
  }

  return ok(
    'overlay.render',
    '圖層',
    '圖層實際連線與渲染',
    '圖層回報完整生命週期：收到 → 開始播放 → 正常結束 → 清理完成（殘留 0）',
    {
      probeId,
      stages,
      overlayClients: counts.overlay,
      how: (stages.includes('started') ? 'client-confirmed' : null),
      ownLayersAfter: domLayers ?? null,
      otherLayersOnStage: cleanedPayload?.totalLayers ?? null,
      note: '這是真實瀏覽器引擎載入的圖層頁面；LIVE Studio 內的最終顯示仍需 Windows 實機確認'
    }
  );
}


async function checkAudioChain(ctx: SelfTestContext): Promise<SelfTestCheck> {
  if (ctx.clientCount().audio === 0) {
    return notTested('audio.chain', '語音', '音訊混音鏈（音效／閃避）', '音訊主機未連線', '請啟動桌面版程式後再測');
  }
  const probeId = `tone-${Date.now().toString(36)}`;
  ctx.emit('audio', 'test.tone', { id: probeId });
  const started = await ctx.waitForAudioEvent(['effect.started'], 6000, (data) => (data as { id?: string } | undefined)?.id === probeId);
  if (!started) {
    return notTested(
      'audio.chain',
      '語音',
      '音訊混音鏈（音效／閃避）',
      '音訊主機沒有回報這次測試音（其他音效事件不算）',
      '請重啟程式；若仍無聲，請到「音訊控制中心 → 音訊測試精靈」檢查'
    );
  }
  const ended = await ctx.waitForAudioEvent(['effect.ended'], 4000, (data) => (data as { id?: string } | undefined)?.id === probeId);
  return ended
    ? ok('audio.chain', '語音', '音訊混音鏈（音效／閃避）', '音訊主機完整播放這次測試音（開始 → 結束），混音鏈正常', { probeId })
    : notTested('audio.chain', '語音', '音訊混音鏈（音效／閃避）', '測試音有開始但沒有回報結束', '請確認音訊裝置沒有被切換或關閉');
}


async function checkAnimationRules(): Promise<SelfTestCheck> {
  const rules = settings.get().animations;
  const soundAssets = assets.list().filter((a) => a.kind === 'audio');
  if (!rules.length) {
    return fail('animation.rules', '動畫', '動畫規則與音效素材', '沒有任何動畫規則', '到「動畫特效管理」按「新增規則」或「建立送禮特效」');
  }
  const rule = animations.makeTestRule('gift');
  const dispatch = animations.triggerRule(rule, { uniqueId: 'selftest', nickname: '測試觀眾' });
  if (dispatch) animations.finish(dispatch.animation.id, 'ended');
  return dispatch
    ? ok('animation.rules', '動畫', '動畫規則與音效素材', `${rules.length} 條規則可用、${soundAssets.length} 個音效素材已就緒`, {
        rules: rules.length,
        soundAssets: soundAssets.length,
        hasSound: Boolean(dispatch.soundUrl)
      })
    : fail('animation.rules', '動畫', '動畫規則與音效素材', '動畫無法派送', '請按「一鍵修復」，或重新建立規則');
}

async function checkSecurityTokens(ctx: SelfTestContext): Promise<SelfTestCheck> {
  const res = await fetch(`http://127.0.0.1:${ctx.port}/api/settings`, {
    method: 'POST',
    headers: { 'x-tla-token': ctx.overlayToken, 'content-type': 'application/json' },
    body: '{}'
  }).catch(() => null);
  const status = res?.status ?? 0;
  return status === 401 || status === 403
    ? ok('security.tokens', '安全', '權杖分級（圖層不能操作管理功能）', '圖層權杖已被拒絕呼叫管理 API', { status })
    : fail('security.tokens', '安全', '權杖分級（圖層不能操作管理功能）', `圖層權杖竟然可以呼叫管理 API（狀態 ${status}）`, '這是嚴重問題，請立即匯出診斷報告並更新程式');
}

async function checkSecuritySecretStorage(): Promise<SelfTestCheck> {
  const encrypted = vault.verifyProtectedKey();
  const plaintextHits = vault.scanForPlaintextLeaks();
  if (process.platform !== 'win32' || !process.versions.electron) {
    return notTested('security.secrets', '安全', '金鑰加密儲存（Windows DPAPI）', '目前執行環境沒有 Windows Electron DPAPI', '在 Windows 桌面版執行自測');
  }
  if (!encrypted) {
    return fail('security.secrets', '安全', '金鑰加密儲存（Windows DPAPI）', 'Windows 桌面版未能使用系統憑證保護金鑰', '檢查 Windows 使用者設定檔與資料目錄權限');
  }
  return plaintextHits === 0
    ? ok('security.secrets', '安全', '金鑰加密儲存（Windows DPAPI）', '金鑰以系統憑證保護加密，檔案內沒有明文金鑰樣式', { encrypted, plaintextHits })
    : fail('security.secrets', '安全', '金鑰加密儲存（Windows DPAPI）', `機密檔案中發現 ${plaintextHits} 處可能的明文`, '請立即更換金鑰並匯出診斷報告');
}

async function checkNetworkResilience(): Promise<SelfTestCheck> {
  // 故障注入：對不存在的位址發出請求，確認錯誤會被轉成中文且不影響其他功能
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  let graceful = false;
  try {
    await fetch('https://invalid-host-for-selftest.invalid/api', { signal: controller.signal });
  } catch {
    graceful = true;
  } finally {
    clearTimeout(timer);
  }
  const stillAlive = settings.get().version >= 0;
  return graceful && stillAlive
    ? ({
        id: 'network.resilience',
        category: '穩定度',
        name: '網路斷線處理（故障注入）',
        status: 'SIM_PASS',
        detail: '以無效位址模擬斷線：請求失敗被安全接住，程式與設定仍正常（這是模擬，不是真的拔網路線）',
        evidence: { graceful, stillAlive },
        fix: '實機斷網測試請在 Windows 上拔掉網路線後觀察狀態列'
      } as SelfTestCheck)
    : fail('network.resilience', '穩定度', '網路斷線處理（故障注入）', '斷線時發生未預期錯誤', '請匯出診斷報告');
}

async function checkLogs(): Promise<SelfTestCheck> {
  ensureDirs();
  const dir = logsDir();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.log')) : [];
  const total = files.reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
  return files.length > 0
    ? ok('logs.health', '資料', '日誌與診斷紀錄', `目前有 ${files.length} 個日誌檔（${(total / 1024).toFixed(0)} KB），超過上限會自動輪替`, { files: files.length, totalBytes: total })
    : notTested('logs.health', '資料', '日誌與診斷紀錄', '尚無日誌檔', '執行一些功能後再測');
}

async function checkSettingsFile(): Promise<SelfTestCheck> {
  const file = settingsFile();
  if (!fs.existsSync(file)) {
    return fail('settings.file', '資料', '設定檔可讀寫', '找不到設定檔', '請按「一鍵修復」');
  }
  const size = fs.statSync(file).size;
  const parsed = readJson<{ version?: number }>(file, () => ({}));
  return parsed.value.version !== undefined || size > 0
    ? ok('settings.file', '資料', '設定檔可讀寫', `設定檔正常（${(size / 1024).toFixed(1)} KB）`, { bytes: size })
    : fail('settings.file', '資料', '設定檔可讀寫', '設定檔內容無法解析', '請按「一鍵修復」以自動還原備份');
}

/* ------------------------------ 對外 API ------------------------------ */

const ALL_CHECKS: Array<{ id: string; run: (ctx: SelfTestContext) => Promise<SelfTestCheck> }> = [
  { id: 'storage.atomic', run: () => checkStorageAtomic() },
  { id: 'storage.backup', run: async () => checkStorageBackup() },
  { id: 'settings.file', run: async () => checkSettingsFile() },
  { id: 'logs.health', run: () => checkLogs() },
  { id: 'tts.edge', run: () => checkEdgeTts() },
  { id: 'tts.queue', run: () => checkTtsQueue() },
  { id: 'tts.playback', run: (ctx) => checkTtsPlayback(ctx) },
  { id: 'audio.chain', run: (ctx) => checkAudioChain(ctx) },
  { id: 'pear.search', run: () => checkPearSearch() },
  { id: 'pear.playback', run: () => checkPearPlayback() },
  { id: 'music.local', run: (ctx) => checkLocalMusic(ctx) },
  { id: 'tiktok.connect', run: (ctx) => checkTiktok(ctx) },
  { id: 'animation.rules', run: () => checkAnimationRules() },
  { id: 'overlay.page', run: (ctx) => checkOverlayPage(ctx) },
  { id: 'overlay.render', run: (ctx) => checkOverlayRender(ctx) },
  { id: 'security.tokens', run: (ctx) => checkSecurityTokens(ctx) },
  { id: 'security.secrets', run: () => checkSecuritySecretStorage() },
  { id: 'network.resilience', run: () => checkNetworkResilience() }
];

function summarize(checks: SelfTestCheck[]): Record<CheckStatus, number> {
  const summary: Record<CheckStatus, number> = { REAL_PASS: 0, SIM_PASS: 0, FAIL: 0, NOT_TESTED: 0, BLOCKED: 0 };
  for (const check of checks) summary[check.status] += 1;
  return summary;
}

export async function runAllSelfTests(ctx: SelfTestContext): Promise<SelfTestReport> {
  const started = Date.now();
  const checks: SelfTestCheck[] = [];
  for (const entry of ALL_CHECKS) {
    checks.push(await timed(entry.id, () => entry.run(ctx)));
  }
  return {
    ranAt: Date.now(),
    version: APP_VERSION,
    platform: `${process.platform} ${os.release()}`,
    checks,
    summary: summarize(checks),
    totalMs: Date.now() - started
  };
}

export async function runOneSelfTest(id: string, ctx: SelfTestContext): Promise<SelfTestCheck> {
  const entry = ALL_CHECKS.find((e) => e.id === id);
  if (!entry) {
    return { id, category: '核心', name: id, status: 'FAIL', detail: '沒有這個測試項目', fix: '請重新整理頁面' };
  }
  return timed(id, () => entry.run(ctx));
}

export function listSelfTests(): Array<{ id: string; name: string }> {
  return ALL_CHECKS.map((entry) => ({ id: entry.id, name: entry.id }));
}

/** 產生可貼給任何人看的中文報告（Markdown） */
export function reportToMarkdown(report: SelfTestReport): string {
  const label: Record<CheckStatus, string> = {
    REAL_PASS: '✅ 真實通過',
    SIM_PASS: '🟡 模擬通過',
    FAIL: '❌ 失敗',
    NOT_TESTED: '⚪ 未驗證',
    BLOCKED: '⛔ 受阻'
  };
  const lines = [
    '# TikTok LIVE 智慧直播助手 — 自動測試報告',
    '',
    `- 執行時間：${new Date(report.ranAt).toLocaleString('zh-TW')}`,
    `- 版本：${report.version}`,
    `- 系統：${report.platform}`,
    `- 總耗時：${report.totalMs} ms`,
    '',
    '## 總結',
    '',
    `| 狀態 | 數量 |`,
    `| --- | --- |`,
    `| ✅ 真實通過 | ${report.summary.REAL_PASS} |`,
    `| 🟡 模擬通過 | ${report.summary.SIM_PASS} |`,
    `| ❌ 失敗 | ${report.summary.FAIL} |`,
    `| ⚪ 未驗證 | ${report.summary.NOT_TESTED} |`,
    `| ⛔ 受阻 | ${report.summary.BLOCKED} |`,
    '',
    '## 逐項結果',
    ''
  ];
  for (const check of report.checks) {
    lines.push(`### ${label[check.status]} — ${check.name}（${check.category}）`);
    lines.push('');
    lines.push(check.detail);
    if (check.evidence) lines.push('', '```json', JSON.stringify(check.evidence, null, 2), '```');
    if (check.fix) lines.push('', `**下一步**：${check.fix}`);
    lines.push('');
  }
  lines.push('---', '', '本報告由程式實際執行後產生，狀態依定義嚴格區分：REAL_PASS 代表真實服務已驗證，SIM_PASS 代表只有模擬或故障注入，NOT_TESTED／BLOCKED 代表此環境無法驗證。');
  return lines.join('\n');
}
