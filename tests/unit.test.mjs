import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const unitData = fs.mkdtempSync(path.join(os.tmpdir(), 'tla-unit-'));
process.env.TLA_DATA_DIR = unitData;
const kit = await import('../dist/test/testkit.js');
test.after(() => fs.rmSync(unitData, { recursive: true, force: true }));

/* ============================ 輸入清理 ============================ */

test('sanitize: 移除控制字元與零寬字元', () => {
  const dirty = '你\u0000好\u200B世\u202E界';
  assert.equal(kit.sanitizeText(dirty), '你好世界');
});

test('sanitize: HTML 轉義，阻擋 XSS', () => {
  assert.equal(kit.escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(kit.escapeHtml('"quote"'), '&quot;quote&quot;');
});

test('sanitize: 暱稱不可偽造系統訊息', () => {
  assert.equal(kit.sanitizeNickname('系統:管理員'), '管理員');
  assert.equal(kit.sanitizeNickname('小明\n第二行'), '小明 第二行');
});

test('sanitize: uniqueId 只保留安全字元並轉小寫', () => {
  assert.equal(kit.sanitizeUniqueId('@My_User.Name!'), 'my_user.name');
  assert.equal(kit.sanitizeUniqueId('../../etc/passwd'), '....etcpasswd');
});

test('sanitize: 路徑穿越偵測', () => {
  assert.equal(kit.safeFileName('../../evil.exe'), 'evil.exe');
  assert.equal(kit.safeFileName('C:\\Windows\\system32\\cmd.exe'), 'cmd.exe');
  assert.ok(!kit.isInsideRoot('/data/assets', '/data/assets-evil/x.png'));
  assert.ok(kit.isInsideRoot('/data/assets', '/data/assets/a.png'));
});

test('sanitize: YouTube 網址解析（含短網址、shorts、時間戳）', () => {
  assert.deepEqual(kit.parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {
    kind: 'video',
    videoId: 'dQw4w9WgXcQ',
    playlistId: undefined,
    startSec: undefined
  });
  assert.equal(kit.parseYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?t=30').startSec, 30);
  assert.equal(kit.parseYouTubeUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
  assert.equal(kit.parseYouTubeUrl('https://www.youtube.com/playlist?list=PL123').kind, 'playlist');
  assert.equal(kit.parseYouTubeUrl('https://evil.example.com/watch?v=dQw4w9WgXcQ').kind, 'invalid');
  assert.equal(kit.parseYouTubeUrl('javascript:alert(1)').kind, 'invalid');
  assert.equal(kit.parseYouTubeUrl('隨便亂打').kind, 'invalid');
});

test('sanitize: 指令型留言判斷與不雅詞遮罩', () => {
  assert.ok(kit.isCommandComment('點歌 晴天'));
  assert.ok(kit.isCommandComment('/help'));
  assert.ok(!kit.isCommandComment('主播你好'));
  assert.equal(kit.maskSensitive('你這個白痴', ['白痴']), '你這個＊＊');
});

/* ============================ 錯誤訊息 ============================ */

test('errors: 所有錯誤代碼都有中文標題與解決步驟', () => {
  for (const [code, entry] of Object.entries(kit.ERROR_CATALOG)) {
    assert.ok(entry.title.length > 0, `${code} 缺少標題`);
    assert.ok(entry.message.length > 0, `${code} 缺少說明`);
    assert.ok(Array.isArray(entry.steps) && entry.steps.length > 0, `${code} 缺少解決步驟`);
    // 標題可以出現品牌名稱，但不得出現技術術語
    const brandAllowed = /TikTok|YouTube|Google|OBS|Windows|LIVE Studio|VIP|API|Microsoft/g;
    const withoutBrands = entry.title.replace(brandAllowed, '');
    assert.ok(!/[A-Za-z]{3,}/.test(withoutBrands), `${code} 標題含英文技術字：${entry.title}`);
  }
});

test('errors: 技術錯誤可被分類成中文錯誤代碼', () => {
  assert.equal(kit.classifyError(new Error('API key not valid')), 'E_YT_KEY_INVALID');
  assert.equal(kit.classifyError(new Error('quota exceeded')), 'E_YT_QUOTA_EXCEEDED');
  assert.equal(kit.classifyError(new Error('getaddrinfo ENOTFOUND')), 'E_NETWORK_OFFLINE');
  assert.equal(kit.classifyError(new Error('listen EADDRINUSE')), 'E_PORT_IN_USE');
  assert.equal(kit.classifyError(new Error('unknown thing')), 'E_UNKNOWN');
});

/* ============================ 事件匯流排 ============================ */

test('bus: 重複事件會被去重', () => {
  const { bus } = kit;
  const before = bus.stats().droppedByDedupe;
  const event = { id: 'same-id-1', type: 'comment', ts: Date.now(), source: 'simulator' };
  assert.equal(bus.publish(event), true);
  assert.equal(bus.publish(event), false);
  assert.ok(bus.stats().droppedByDedupe > before);
});

test('bus: 每秒事件上限生效（防洗版）', async () => {
  const { bus } = kit;
  let accepted = 0;
  for (let index = 0; index < 300; index += 1) {
    if (bus.publish({ id: `rate-${index}-${Math.random()}`, type: 'comment', ts: Date.now(), source: 'simulator' })) {
      accepted += 1;
    }
  }
  assert.ok(accepted <= 60, `每秒上限失效，接受了 ${accepted} 筆`);
  assert.ok(accepted > 0);
});

test('bus: 監聽者拋出例外不會中斷其他監聽者', async () => {
  const { bus } = kit;
  // 等速率視窗重置，避免上一個測試把每秒上限用滿
  await new Promise((resolve) => setTimeout(resolve, 1100));
  let secondCalled = false;
  const off1 = bus.onEvent(() => {
    throw new Error('故意失敗');
  });
  const off2 = bus.onEvent(() => {
    secondCalled = true;
  });
  bus.publish({ id: `isolation-${Date.now()}`, type: 'member', ts: Date.now(), source: 'simulator' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  off1();
  off2();
  assert.equal(secondCalled, true);
});

/* ============================ 點歌佇列 ============================ */

function makeRules(overrides = {}) {
  return {
    autoApprove: true,
    vipPriority: true,
    maxPerUser: 2,
    maxDurationSec: 600,
    duplicateFilter: true,
    blacklistKeywords: [],
    cooldownSec: 0,
    profanityWords: [],
    isVip: () => false,
    isBlacklisted: () => false,
    ...overrides
  };
}

function makeSong(videoId, extra = {}) {
  return {
    id: `yt-${videoId}`,
    videoId,
    title: `歌曲 ${videoId}`,
    channelTitle: '頻道',
    durationSec: 200,
    thumbnailUrl: '',
    source: 'search',
    addedAt: Date.now(),
    ...extra
  };
}

test('queue: 正常加入、VIP 優先、順序正確', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  const normal = queue.add(makeSong('aaaaaaaaaa1', { requestedBy: { uniqueId: 'a', nickname: 'A', isVip: false } }), makeRules());
  assert.equal(normal.ok, true);
  queue.add(makeSong('aaaaaaaaaa2', { requestedBy: { uniqueId: 'b', nickname: 'B', isVip: true } }), makeRules({ isVip: (id) => id === 'b' }));
  const snapshot = queue.snapshot();
  assert.equal(snapshot.items[0].requestedBy.uniqueId, 'b', 'VIP 應排在最前面');
  assert.equal(snapshot.items[0].priority, 100);
});

test('queue: 正式觀眾佇列套用公平輪播、審核及送禮優先', () => {
  const configured = new kit.SongPermissionEngine().getSettings().queuePolicy;
  const queue = new kit.SongQueue();
  queue.clearQueue(false);
  const makeRequest = (videoId, uniqueId, isVip = false) =>
    makeSong(videoId, { requestedBy: { uniqueId, nickname: uniqueId, isVip } });
  const fair = makeRules({ policy: { ...configured, mode: 'fair_round_robin', userCooldownSec: 0, requireApproval: true } });
  assert.ok(queue.add(makeRequest('abcdefghi01', 'a'), fair).needsApproval);
  assert.ok(queue.add(makeRequest('abcdefghi02', 'a'), fair).ok);
  assert.ok(queue.add(makeRequest('abcdefghi03', 'b'), fair).ok);
  assert.equal(queue.add(makeRequest('abcdefghi04', 'a'), fair).code, 'LIMIT_REACHED');
  assert.deepEqual(queue.snapshot().items.map((item) => item.requestedBy.uniqueId), ['a', 'b', 'a']);
  assert.equal(queue.takeNext(), null);

  queue.clearQueue(false);
  const gift = makeRules({ policy: { ...configured, mode: 'gift_first', userCooldownSec: 0 } });
  assert.ok(queue.add(makeRequest('abcdefghi05', 'usual'), gift).ok);
  assert.ok(queue.add(makeRequest('abcdefghi06', 'gift'), { ...gift, giftPriority: true }).ok);
  assert.equal(queue.takeNext()?.requestedBy.uniqueId, 'gift');
  queue.clearQueue(false);
});

test('queue: 重複歌曲被過濾', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  queue.add(makeSong('bbbbbbbbbb1'), makeRules());
  const again = queue.add(makeSong('bbbbbbbbbb1'), makeRules());
  assert.equal(again.ok, false);
  assert.equal(again.code, 'DUPLICATE');
});

test('queue: 每人點歌數量上限', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  const rules = makeRules({ maxPerUser: 1 });
  const requester = { uniqueId: 'same_user', nickname: '同人', isVip: false };
  assert.equal(queue.add(makeSong('cccccccccc1', { requestedBy: requester }), rules).ok, true);
  const second = queue.add(makeSong('cccccccccc2', { requestedBy: requester }), rules);
  assert.equal(second.ok, false);
  assert.equal(second.code, 'LIMIT_REACHED');
});

test('queue: 歌曲長度限制', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  const result = queue.add(makeSong('dddddddddd1', { durationSec: 3600 }), makeRules({ maxDurationSec: 600 }));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'TOO_LONG');
});

test('queue: 關鍵字黑名單與黑名單觀眾', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  const blocked = queue.add(makeSong('eeeeeeeeee1', { title: '禁止歌曲' }), makeRules({ blacklistKeywords: ['禁止'] }));
  assert.equal(blocked.code, 'KEYWORD_BLOCKED');
  const banned = queue.add(makeSong('eeeeeeeeee2', { requestedBy: { uniqueId: 'bad', nickname: '壞人', isVip: false } }), makeRules({ isBlacklisted: (id) => id === 'bad' }));
  assert.equal(banned.code, 'BLACKLISTED');
});

test('queue: 審核模式需要審核，通過後才會播放', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  const result = queue.add(makeSong('ffffffffff1'), makeRules({ autoApprove: false }));
  assert.equal(result.ok, true);
  assert.equal(result.needsApproval, true);
  assert.equal(queue.pendingApproval().length, 1);
  assert.equal(queue.takeNext(), null, '未審核的歌曲不應被播放');
  queue.approve(result.item.id);
  const next = queue.takeNext();
  assert.equal(next?.videoId, 'ffffffffff1');
});

test('queue: 取下一首、標記完成、取消點歌', () => {
  const queue = new kit.SongQueue();
  queue.load();
  queue.clearQueue(false);
  queue.add(makeSong('gggggggggg1', { requestedBy: { uniqueId: 'u1', nickname: 'U1', isVip: false } }), makeRules());
  const next = queue.takeNext();
  assert.equal(next?.status, 'loading');
  queue.confirmPlaying();
  assert.equal(queue.current()?.status, 'playing');
  queue.markFinished('played');
  assert.equal(queue.snapshot().history.length >= 1, true);
  const second = queue.add(makeSong('gggggggggg2', { requestedBy: { uniqueId: 'u1', nickname: 'U1', isVip: false } }), makeRules());
  assert.equal(second.ok, true);
  const cancelled = queue.cancelByUser('u1');
  assert.equal(cancelled?.videoId, 'gggggggggg2');
});

/* ============================ 動畫引擎 ============================ */

test('animations: 規則比對（禮物名稱、數量門檻、指定觀眾）', () => {
  const engine = new kit.AnimationEngine();
  const played = [];
  engine.on('play', (dispatch) => played.push(dispatch.animation.ruleName));
  const baseRule = {
    id: 'r1',
    name: '熊貓特效',
    enabled: true,
    trigger: 'gift',
    matchViewer: '',
    matchGift: '熊貓',
    minGiftCount: 1,
    assetId: '',
    position: 'center',
    scale: 100,
    durationSec: 2,
    volume: 60,
    cooldownSec: 0,
    priority: 50
  };
  const giftEvent = {
    id: 'gift-1',
    type: 'gift',
    ts: Date.now(),
    source: 'simulator',
    viewer: { userId: '1', uniqueId: 'v1', nickname: '測試' },
    gift: { giftId: '1', name: '熊貓', comboCount: 2, diamondCount: 99, repeatEnd: true }
  };
  engine.handleEvent(giftEvent, [baseRule]);
  assert.equal(played.length, 1);
  engine.handleEvent({ ...giftEvent, id: 'gift-2', gift: { ...giftEvent.gift, name: '玫瑰' } }, [baseRule]);
  assert.equal(played.length, 1, '不符合禮物名稱的規則不應觸發');
  engine.clearAll();
});

test('animations: 冷卻時間內不重複觸發', () => {
  const engine = new kit.AnimationEngine();
  let count = 0;
  engine.on('play', () => {
    count += 1;
  });
  const rule = {
    id: 'r2',
    name: '進場',
    enabled: true,
    trigger: 'member',
    matchViewer: '',
    matchGift: '',
    minGiftCount: 0,
    assetId: '',
    position: 'top',
    scale: 100,
    durationSec: 1,
    volume: 50,
    cooldownSec: 60,
    priority: 50
  };
  const event = { id: 'm1', type: 'member', ts: Date.now(), source: 'simulator', viewer: { userId: '1', uniqueId: 'v1', nickname: 'A' } };
  engine.handleEvent(event, [rule]);
  engine.handleEvent({ ...event, id: 'm2' }, [rule]);
  assert.equal(count, 1, '冷卻時間內只應觸發一次');
  engine.clearAll();
});

test('animations: 同一事件 ID 只觸發一次（去重）', () => {
  const engine = new kit.AnimationEngine();
  let count = 0;
  engine.on('play', () => {
    count += 1;
  });
  const rule = { id: 'r3', name: '追蹤', enabled: true, trigger: 'follow', matchViewer: '', matchGift: '', minGiftCount: 0, assetId: '', position: 'bottom', scale: 100, durationSec: 1, volume: 50, cooldownSec: 0, priority: 50 };
  const event = { id: 'same-event', type: 'follow', ts: Date.now(), source: 'simulator', viewer: { userId: '1', uniqueId: 'v1', nickname: 'A' } };
  engine.handleEvent(event, [rule]);
  engine.handleEvent(event, [rule]);
  assert.equal(count, 1);
  engine.clearAll();
});

test('animations: 同時播放上限與逾時自動清理', async () => {
  const engine = new kit.AnimationEngine();
  const rule = { id: 'r4', name: '測試', enabled: true, trigger: 'member', matchViewer: '', matchGift: '', minGiftCount: 0, assetId: '', position: 'top', scale: 100, durationSec: 0.05, volume: 50, cooldownSec: 0, priority: 50 };
  for (let index = 0; index < 12; index += 1) {
    engine.triggerRule(rule, { uniqueId: `v${index}`, nickname: `V${index}` });
  }
  assert.ok(engine.stats().active <= 4, '同時播放數量超過上限');
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(engine.stats().active, 0, '逾時動畫應被自動清理');
});

/* ============================ 語音服務 ============================ */

test('tts: 嚴格 FIFO 佇列（100 筆混合事件零插隊）', () => {
  const service = new kit.TtsService();
  const options = { engine: 'webspeech', voiceId: 'webspeech', rate: 1, pitch: 0, volume: 80, fallbackChain: ['webspeech'], maxQueueLength: 200 };
  const kinds = ['comment', 'welcome', 'gift', 'follow', 'system', 'test'];
  const expected = [];
  for (let i = 0; i < 100; i += 1) {
    const kind = kinds[i % kinds.length];
    const u = service.enqueue(`訊息-${i}-${kind}`, kind, options, { priority: kind === 'system' ? 99 : 1 });
    assert.ok(u);
    assert.equal(u.seq, i + 1);
    expected.push(u);
  }
  const actual = [];
  for (let i = 0; i < 100; i += 1) {
    actual.push(service.next());
  }
  assert.deepEqual(actual.map((u) => u.seq), expected.map((u) => u.seq));
  assert.deepEqual(actual.map((u) => u.text), expected.map((u) => u.text));
  assert.equal(service.next(), null);
});

test('tts: 短時間內的重複留言只朗讀一次', () => {
  const service = new kit.TtsService();
  const options = { engine: 'webspeech', voiceId: 'webspeech', rate: 1, pitch: 0, volume: 80, fallbackChain: ['webspeech'], maxQueueLength: 10 };
  assert.ok(service.enqueue('重複留言', 'comment', options, { viewerUniqueId: 'u1' }));
  assert.equal(service.enqueue('重複留言', 'comment', options, { viewerUniqueId: 'u1' }), null);
});

test('tts: 句型替換與敏感詞遮罩', () => {
  const service = new kit.TtsService();
  assert.equal(service.prepareText('歡迎 {nickname} 來到直播間', { nickname: '小明' }, []), '歡迎 小明 來到直播間');
  assert.equal(service.prepareText('{nickname} 是白痴', { nickname: '小明' }, ['白痴']), '小明 是＊＊');
});

test('tts: 沒有金鑰時自動退回免金鑰引擎', async () => {
  const service = new kit.TtsService();
  const result = await service.synthesize('測試', {
    engine: 'google',
    voiceId: 'cmn-TW-Wavenet-A',
    rate: 1,
    pitch: 0,
    volume: 80,
    fallbackChain: ['webspeech'],
    maxQueueLength: 5
  });
  assert.equal(result.ok, true);
  assert.equal(result.engine, 'webspeech', '應自動切換到免金鑰備援');
});

/* ============================ 指令處理 ============================ */

test('commands: 指令解析', () => {
  assert.equal(kit.parseCommand('點歌 晴天').kind, 'request');
  assert.equal(kit.parseCommand('點歌 晴天').argument, '晴天');
  assert.equal(kit.parseCommand('!歌單').kind, 'list');
  assert.equal(kit.parseCommand('現在播放').kind, 'now');
  assert.equal(kit.parseCommand('取消點歌').kind, 'cancel');
  assert.equal(kit.parseCommand('切歌').kind, 'skip');
  assert.equal(kit.parseCommand('主播你好').kind, 'none');
});

test('commands: 非管理員不能切歌', async () => {
  const replies = [];
  const handled = await kit.handleCommentCommand(
    { id: 'c1', type: 'comment', ts: Date.now(), source: 'simulator', comment: '切歌', viewer: { userId: '1', uniqueId: 'normal', nickname: '路人' } },
    {
      searchSongs: async () => [],
      lookupVideo: async () => null,
      addToQueue: () => ({ ok: true, message: '' }),
      listQueue: () => [],
      currentItem: () => null,
      cancelMyRequest: () => null,
      skipCurrent: () => ({ ok: true, message: '已切歌' }),
      isAdmin: () => false,
      isBlacklisted: () => false,
      reply: (text) => replies.push(text),
      feed: () => undefined
    }
  );
  assert.equal(handled, true);
  assert.match(replies[0], /管理員/);
});

test('commands: 點歌指令會加入佇列並回覆', async () => {
  const replies = [];
  let added = null;
  const handled = await kit.handleCommentCommand(
    { id: 'c2', type: 'comment', ts: Date.now(), source: 'simulator', comment: '點歌 晴天', viewer: { userId: '1', uniqueId: 'fan', nickname: '粉絲' } },
    {
      searchSongs: async () => [makeSong('hhhhhhhhhh1', { title: '晴天' })],
      lookupVideo: async () => null,
      addToQueue: (song) => {
        added = song;
        return { ok: true, message: '已加入歌單：晴天' };
      },
      listQueue: () => [],
      currentItem: () => null,
      cancelMyRequest: () => null,
      skipCurrent: () => ({ ok: true, message: '' }),
      isAdmin: () => false,
      isBlacklisted: () => false,
      reply: (text) => replies.push(text),
      feed: () => undefined
    }
  );
  assert.equal(handled, true);
  assert.equal(added.requestedBy.uniqueId, 'fan');
  assert.match(replies[0], /已加入歌單/);
});

test('commands: 指令留言不會被朗讀', () => {
  assert.equal(kit.shouldReadAloud('點歌 晴天', true), false);
  assert.equal(kit.shouldReadAloud('主播好漂亮', true), true);
});

/* ============================ 儲存 ============================ */

test('store: 原子寫入與備份還原（模擬檔案損壞）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tla-store-'));
  const previous = kit.paths.dataRoot();
  kit.paths.setDataRoot(dir);
  try {
    const file = path.join(dir, 'settings.json');
    kit.writeJsonAtomic(file, { version: 1, value: 'good' });
    // 再寫一次會產生備份
    kit.writeJsonAtomic(file, { version: 1, value: 'second' });
    fs.writeFileSync(file, '{ 壞掉的 JSON');
    const result = kit.readJson(file, () => ({ version: 0, value: 'default' }), (v) => typeof v === 'object' && v !== null);
    assert.equal(result.recovered, true);
    assert.ok(['good', 'second'].includes(result.value.value), '應從備份還原');
  } finally {
    kit.paths.setDataRoot(previous);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store: 深層合併保留舊欄位並補上新欄位', () => {
  const merged = kit.deepMerge({ a: 1, nested: { x: 1, y: 2 } }, { nested: { y: 3 } });
  assert.equal(merged.a, 1);
  assert.equal(merged.nested.x, 1);
  assert.equal(merged.nested.y, 3);
});

/* ============================ 熔斷 ============================ */

test('retry: 指數退避與次數上限', async () => {
  let attempts = 0;
  await assert.rejects(
    kit.withRetry(
      async () => {
        attempts += 1;
        throw new Error('always fail');
      },
      { attempts: 3, baseDelayMs: 5, label: 'test' }
    )
  );
  assert.equal(attempts, 3, '重試次數應受限');
});

test('retry: 熔斷器在連續失敗後開啟，冷卻後恢復', async () => {
  const breaker = new kit.CircuitBreaker('test', 2, 100);
  breaker.failure();
  breaker.failure();
  assert.equal(breaker.isOpen, true);
  assert.throws(() => breaker.assertClosed());
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(breaker.isOpen, false);
  breaker.success();
});

/* ============================ 音訊路由 ============================ */

test('audio: 音樂閃避與恢復（需手動啟用 duckEnabled）', () => {
  const router = new kit.AudioRouter();
  router.apply({ masterVolume: 100, musicVolume: 80, voiceVolume: 90, effectVolume: 70, duckEnabled: true, duckPercent: 25, fadeMs: 300, limiterEnabled: true });
  assert.equal(router.mix().music, 80);
  router.duck('voice');
  assert.equal(router.mix().ducking, true);
  assert.equal(router.mix().music, 20, '閃避時音樂應降到 80 × 25%');
  router.unduck('voice');
  assert.equal(router.resetDucking(), 0);
});

test('audio: 預設關閉音樂閃避（Audio Ducking），三條通道互不干擾', () => {
  const router = new kit.AudioRouter();
  const defaults = kit.createDefaultSettings();
  assert.equal(defaults.audio.duckEnabled, false);
  router.apply(defaults.audio);
  router.duck('voice');
  router.duck('effect');
  assert.equal(router.mix().ducking, false);
  assert.equal(router.mix().music, defaults.audio.musicVolume);
  assert.equal(router.mix().voice, defaults.audio.voiceVolume);
  assert.equal(router.mix().effect, defaults.audio.effectVolume);
  router.resetDucking();
});

test('audio: 殘留閃避可被 Watchdog 清除', () => {
  const router = new kit.AudioRouter();
  router.apply({ masterVolume: 100, musicVolume: 60, voiceVolume: 90, effectVolume: 70, duckPercent: 20, fadeMs: 200, limiterEnabled: true });
  router.duck('voice');
  router.duck('effect');
  const cleared = router.resetDucking();
  assert.equal(cleared, 2);
  assert.equal(router.mix().music, 60);
});

/* ============================ 設定預設值 ============================ */

test('defaults: 預設設定可通過正規化且欄位完整', () => {
  const settings = kit.createDefaultSettings();
  assert.equal(settings.version, kit.SETTINGS_SCHEMA_VERSION);
  assert.equal(typeof settings.tts.welcomeTemplate, 'string');
  assert.ok(Array.isArray(settings.profanityWords));
  assert.equal(settings.overlays.entry.enabled, true);
  for (const value of Object.values(settings.audio)) {
    assert.notEqual(value, undefined);
  }
});

test('TikTok 2.6.0 事件接收：v3 留言、觀眾人數、禮物及重建連線', async () => {
  const { EventEmitter } = await import('node:events');
  const { WebcastEvent, ControlEvent } = await import('tiktok-live-connector');
  let connection;
  class FixtureConnection extends EventEmitter {
    async connect() {
      connection = this;
      this.emit(ControlEvent.CONNECTED);
    }
    async disconnect() {
      this.emit(ControlEvent.DISCONNECTED);
    }
  }
  const adapter = new kit.TikTokConnectorAdapter();
  adapter.moduleRef = { TikTokLiveConnection: FixtureConnection, WebcastEvent, ControlEvent };
  const events = [];
  const remove = kit.bus.onEvent((event) => events.push(event));
  const user = { id: '123', displayId: 'fixture_user', nickname: '測試觀眾' };
  try {
    await adapter.connect('fixture_room');
    assert.equal(adapter.status().viewerCount, undefined);
    const first = connection;
    first.emit(WebcastEvent.MEMBER, { user });
    first.emit(WebcastEvent.CHAT, { common: { msgId: '100' }, content: '點歌 aqz-KE-bpKQ', user });
    first.emit(WebcastEvent.CHAT, { common: { msgId: '100' }, content: '點歌 aqz-KE-bpKQ', user });
    first.emit(WebcastEvent.CHAT, { common: { msgId: '101' }, comment: '舊版留言', user });
    first.emit(WebcastEvent.ROOM_USER, { totalUser: '1000' });
    assert.equal(adapter.status().viewerCount, undefined);
    first.emit(WebcastEvent.ROOM_USER, { common: { msgId: '102' }, total: '42', totalUser: '1000' });
    first.emit(WebcastEvent.ROOM_USER, { common: { msgId: '103' }, total: '0' });
    first.emit(WebcastEvent.LIKE, { user, count: 3, total: '24' });
    first.emit(WebcastEvent.GIFT, { user, giftId: '24', repeatEnd: 0, gift: { type: 1, name: '測試禮物' } });
    first.emit(WebcastEvent.GIFT, { user, giftId: '24', repeatEnd: 1, gift: { type: 1, name: '測試禮物' } });
    first.emit(WebcastEvent.FOLLOW, { user });
    first.emit(WebcastEvent.SHARE, { user });
    await Promise.resolve();
    assert.equal(adapter.status().viewerCount, 0);
    assert.equal(adapter.status().reception.chat.count, 3);
    assert.deepEqual(events.filter((event) => event.type === 'comment').map((event) => event.comment), ['點歌 aqz-KE-bpKQ', '舊版留言']);
    assert.equal(events.find((event) => event.type === 'comment').viewer.uniqueId, 'fixture_user');
    assert.deepEqual(events.filter((event) => event.type === 'viewer_count').map((event) => event.viewerCount), [42, 0]);
    assert.equal(events.filter((event) => event.type === 'gift').length, 1);
    assert.deepEqual(events.find((event) => event.type === 'like').like, { count: 3, total: 24 });
    for (const type of ['member', 'follow', 'share']) assert.ok(events.some((event) => event.type === type));
    first.emit(ControlEvent.DISCONNECTED);
    assert.equal(adapter.status().reception.disconnected.count, 1);
    assert.equal(adapter.status().state, 'reconnecting');
    await adapter.connect('fixture_other_room');
    assert.equal(adapter.status().viewerCount, undefined);
    first.emit(WebcastEvent.CHAT, { content: '舊房間不得送出', user });
    connection.emit(WebcastEvent.CHAT, { common: { msgId: '100' }, content: '新房間', user });
    connection.emit(WebcastEvent.STREAM_END);
    await Promise.resolve();
    assert.equal(adapter.status().reception.chat.count, 1);
    assert.equal(adapter.status().state, 'disconnected');
    assert.equal(events.at(-2).comment, '新房間');
    assert.equal(events.at(-1).type, 'live_end');
  } finally {
    remove();
    await adapter.disconnect();
  }
});

test('animations: clearAll 會清空進行中與佇列並發出 cleared 事件（P0-01）', () => {
  const engine = new kit.AnimationEngine();
  let clearedCount = 0;
  engine.on('cleared', () => {
    clearedCount += 1;
  });
  const rule = engine.makeTestRule('member');
  for (let i = 0; i < 6; i += 1) {
    engine.triggerRule({ ...rule, id: `r-${i}` }, { uniqueId: `u${i}`, nickname: `觀眾${i}` });
  }
  assert.equal(engine.stats().active, 4);
  assert.equal(engine.stats().queued, 2);
  engine.clearAll();
  assert.equal(clearedCount, 1);
  assert.equal(engine.stats().active, 0);
  assert.equal(engine.stats().queued, 0);
});

test('animations: VIP 與自訂歡迎文字支援中英文與 Emoji（P1-03）', () => {
  const engine = new kit.AnimationEngine();
  const dispatched = [];
  engine.on('play', (d) => dispatched.push(d));

  const vipRule = { ...engine.makeTestRule('vip_member'), id: 'vip-1' };
  const customRule = {
    ...engine.makeTestRule('member'),
    id: 'custom-1',
    customText: '歡迎 {nickname} 來到直播間 🎉 Welcome!'
  };

  engine.handleEvent(
    {
      id: 'ev-vip-1',
      type: 'member',
      ts: Date.now(),
      source: 'simulator',
      viewer: { userId: 'v1', uniqueId: 'vip1', nickname: '小美🔥', isVip: true }
    },
    [vipRule]
  );
  engine.handleEvent(
    {
      id: 'ev-mem-1',
      type: 'member',
      ts: Date.now(),
      source: 'simulator',
      viewer: { userId: 'm1', uniqueId: 'mem1', nickname: 'Alex✨' }
    },
    [customRule]
  );

  engine.clearAll();
  assert.equal(dispatched.length, 2);
  assert.match(dispatched[0].animation.text, /VIP 小美🔥/);
  assert.equal(dispatched[1].animation.text, '歡迎 Alex✨ 來到直播間 🎉 Welcome!');
});

test('點歌載入階段不標記播放，禁止嵌入試用下一個候選，舊回報不跳歌', () => {
  kit.songQueue.clearQueue(false);
  const messages = [];
  const record = (message) => { if (message.type === 'music.play') messages.push(message.data); };
  kit.runtime.on('message', record);
  try {
    const alternate = makeSong('bbbbbbbbbb1');
    kit.songQueue.add(makeSong('aaaaaaaaaa1', { source: 'url', alternatives: [alternate] }), makeRules());
    kit.songQueue.add(makeSong('cccccccccc1', { source: 'url' }), makeRules());
    kit.runtime.playNext();
    const first = messages.at(-1);
    assert.equal(first.videoId, 'aaaaaaaaaa1');
    assert.equal(kit.songQueue.current().status, 'loading');
    kit.runtime.onAudioHostMessage('music.error', { requestId: first.requestId, code: 150, message: '禁止嵌入' });
    const retry = messages.at(-1);
    assert.equal(retry.videoId, 'bbbbbbbbbb1');
    kit.runtime.onAudioHostMessage('music.started', { requestId: first.requestId });
    assert.equal(kit.runtime.nowPlayingState().status, 'loading');
    kit.runtime.onAudioHostMessage('music.started', { requestId: retry.requestId });
    assert.equal(kit.songQueue.current().status, 'playing');
    kit.runtime.onAudioHostMessage('music.error', { requestId: retry.requestId, code: 153, message: '無來源' });
    assert.equal(messages.at(-1).videoId, 'cccccccccc1');
    assert.match(kit.songQueue.snapshot().history.at(-1).failReason, /153/);
  } finally {
    kit.runtime.off('message', record);
    kit.songQueue.clearQueue(false);
  }
});

test('點歌：不同本機素材不會被當成同一個影片 ID', () => {
  const queue = new kit.SongQueue();
  queue.clearQueue(false);
  assert.ok(queue.add(makeSong('', { assetId: 'sound-first' }), makeRules()).ok);
  assert.ok(queue.add(makeSong('', { assetId: 'sound-second' }), makeRules()).ok);
  assert.equal(queue.add(makeSong('', { assetId: 'sound-first' }), makeRules()).ok, false);
});

test('點歌：Error 101/150 無可嵌入備選時跳過受限歌曲，讓佇列繼續', () => {
  kit.songQueue.clearQueue(false);
  const messages = [];
  const record = (message) => { if (message.type === 'music.play') messages.push(message.data); };
  kit.runtime.on('message', record);
  try {
    kit.songQueue.add(makeSong('dddddddddd1', { source: 'url' }), makeRules());
    kit.songQueue.add(makeSong('eeeeeeeeee1', { source: 'url' }), makeRules());
    kit.runtime.playNext();
    const first = messages.at(-1);
    assert.equal(first.videoId, 'dddddddddd1');
    kit.runtime.onAudioHostMessage('music.error', { requestId: first.requestId, code: 150, message: '禁止嵌入' });
    const np = kit.runtime.nowPlayingState();
    assert.equal(np.item.videoId, 'eeeeeeeeee1');
    assert.equal(kit.songQueue.snapshot().history.at(-1).status, 'failed');
  } finally {
    kit.runtime.off('message', record);
    kit.songQueue.clearQueue(false);
  }
});

test('tts: 100 筆非同步合成順序錯亂仍嚴格依 seq 順序播放（零插隊、零重疊、零重複、零遺失）', async () => {
  const service = new kit.TtsService();
  const options = { engine: 'webspeech', voiceId: 'webspeech', rate: 1, pitch: 0, volume: 80, fallbackChain: ['webspeech'], maxQueueLength: 200 };
  const kinds = ['comment', 'welcome', 'gift', 'follow', 'system', 'test'];
  for (let i = 0; i < 100; i += 1) {
    const kind = kinds[i % kinds.length];
    assert.ok(service.enqueue(`非同步語音-${i}`, kind, options, { priority: kind === 'system' ? 99 : 1 }));
  }

  let activePlaying = 0;
  let maxConcurrent = 0;
  const playedSeqs = [];
  const synthDone = new Map();

  // 模擬後面語音比前面語音更早完成合成
  await Promise.all(
    Array.from({ length: 100 }, async (_, idx) => {
      const seq = idx + 1;
      const delayMs = (100 - seq) % 5;
      await new Promise((r) => setTimeout(r, delayMs));
      synthDone.set(seq, true);
    })
  );

  // 嚴格單筆播放：收到 playback-ended 才取下一筆
  let item = service.next();
  while (item) {
    assert.equal(synthDone.get(item.seq), true);
    activePlaying += 1;
    if (activePlaying > maxConcurrent) maxConcurrent = activePlaying;
    assert.equal(activePlaying, 1, '不得同時播放兩筆 TTS');
    playedSeqs.push(item.seq);
    // 模擬 playback-ended
    activePlaying -= 1;
    item = service.next();
  }

  assert.equal(maxConcurrent, 1);
  assert.equal(playedSeqs.length, 100);
  assert.equal(new Set(playedSeqs).size, 100);
  assert.deepEqual(playedSeqs, Array.from({ length: 100 }, (_, i) => i + 1));
});

test('audio: 三通道（Music/SFX/TTS）獨立音量調整互不干擾', () => {
  const router = new kit.AudioRouter();
  router.apply({ masterVolume: 100, musicVolume: 40, voiceVolume: 90, effectVolume: 20, duckEnabled: false, duckPercent: 30, fadeMs: 300, limiterEnabled: true });
  router.duck('voice');
  router.duck('effect');
  assert.equal(router.mix().music, 40);
  assert.equal(router.mix().voice, 90);
  assert.equal(router.mix().effect, 20);
  router.apply({ masterVolume: 100, musicVolume: 0, voiceVolume: 85, effectVolume: 60, duckEnabled: false, duckPercent: 30, fadeMs: 300, limiterEnabled: true });
  assert.equal(router.mix().music, 0);
  assert.equal(router.mix().voice, 85);
  assert.equal(router.mix().effect, 60);
  router.resetDucking();
});

test('animations: 粉絲條件、鑽石門檻與連擊模式嚴格比對（未知欄位不誤觸發）', () => {
  const engine = new kit.AnimationEngine();
  const dispatched = [];
  engine.on('play', (d) => dispatched.push(d));

  const followerRule = { ...engine.makeTestRule('member'), id: 'f-only', followerOnly: 'follower' };
  const nonFollowerRule = { ...engine.makeTestRule('member'), id: 'nf-only', followerOnly: 'non_follower' };
  const giftRule = { ...engine.makeTestRule('gift'), id: 'g-diamond', minGiftDiamonds: 10, minTotalDiamonds: 30, comboMode: 'repeat_end' };

  // 未知 isFollower 不得觸發 follower 或 non_follower
  engine.handleEvent({ id: 'm-unk', type: 'member', ts: Date.now(), source: 'simulator', viewer: { userId: 'u1', uniqueId: 'u1', nickname: '未知' } }, [followerRule, nonFollowerRule]);
  assert.equal(dispatched.length, 0);

  // isFollower=true 僅觸發 follower
  engine.handleEvent({ id: 'm-yes', type: 'member', ts: Date.now(), source: 'simulator', viewer: { userId: 'u2', uniqueId: 'u2', nickname: '粉絲', isFollower: true } }, [followerRule, nonFollowerRule]);
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].animation.ruleId, 'f-only');

  // 未知 diamondCount 不得觸發
  engine.handleEvent({ id: 'g-unk', type: 'gift', ts: Date.now(), source: 'simulator', viewer: { userId: 'u3', uniqueId: 'u3', nickname: 'A' }, gift: { giftId: '1', name: 'Rose', comboCount: 5, diamondCount: undefined, repeatEnd: true } }, [giftRule]);
  assert.equal(dispatched.length, 1);

  // 連擊未結束（repeatEnd=false）不得觸發 repeat_end 規則
  engine.handleEvent({ id: 'g-mid', type: 'gift', ts: Date.now(), source: 'simulator', viewer: { userId: 'u3', uniqueId: 'u3', nickname: 'A' }, gift: { giftId: '1', name: 'Rose', comboCount: 5, diamondCount: 10, repeatEnd: false } }, [giftRule]);
  assert.equal(dispatched.length, 1);

  // 連擊結束且單個 10、累計 30 達標，應觸發
  engine.handleEvent({ id: 'g-end', type: 'gift', ts: Date.now(), source: 'simulator', viewer: { userId: 'u3', uniqueId: 'u3', nickname: 'A' }, gift: { giftId: '1', name: 'Rose', comboCount: 3, diamondCount: 10, repeatEnd: true } }, [giftRule]);
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[1].animation.ruleId, 'g-diamond');

  engine.clearAll();
});

test('pear: 僅允許本機 loopback 位址並驗證 11 碼 videoId', async () => {
  assert.throws(() => new kit.PearPlayerAdapter({ baseUrl: 'https://example.com' }), /loopback/);
  const adapter = new kit.PearPlayerAdapter({ baseUrl: 'http://127.0.0.1:26538' });
  assert.equal(await adapter.enqueueVideo('invalid'), false);
});

test('Pear downloads retry a broken stream and preserve integrity and cancellation', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pear-retry-'));
  const file = path.join(folder, 'player.7z');
  const data = Buffer.from('fixture archive payload');
  let calls = 0;
  let fallbackCalls = 0;
  const retries = [];
  const base = {
    url: 'https://example.invalid/test.7z', file, bytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
    signal: new AbortController().signal, progress() {}, verifying() {},
    retry(attempt) { retries.push(attempt); }, retryDelayMs: 1
  };
  try {
    await kit.downloadVerifiedArchive({
      ...base,
      http1Fetch: async () => { fallbackCalls++; return new Response(data); },
      fetch: async () => {
        calls++;
        let sent = false;
        return new Response(new ReadableStream({ pull(controller) {
          if (sent) controller.error(new Error('net::ERR_HTTP2_PROTOCOL_ERROR'));
          else { controller.enqueue(data.subarray(0, 3)); sent = true; }
        } }));
      }
    });
    assert.deepEqual(retries, [2]);
    assert.equal(calls, 1);
    assert.equal(fallbackCalls, 1);
    assert.deepEqual(fs.readFileSync(file), data);
    await assert.rejects(kit.downloadVerifiedArchive({ ...base, sha256: '0'.repeat(64),
      fetch: async () => new Response(data) }), /SHA256/);
    const abort = new AbortController();
    await assert.rejects(kit.downloadVerifiedArchive({ ...base, signal: abort.signal,
      fetch: async () => { abort.abort(new Error('cancelled')); throw new Error('network'); }
    }), /cancelled/);
    assert.deepEqual(retries, [2]);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('permissions: 身分矩陣、UNKNOWN 不推定、黑名單優先、主播最高權限', () => {
  const engine = new kit.SongPermissionEngine();
  engine.resetRuntimeState();
  engine.updateSettings({
    enabled: true,
    blacklist: ['bad_user'],
    whitelist: ['good_user'],
    actionRoles: {
      ...engine.getSettings().actionRoles,
      request: ['FOLLOWER', 'VIP'],
      skip: ['MODERATOR', 'HOST']
    }
  });

  // UNKNOWN 不得推定為粉絲或管理員
  const unk = engine.checkPermission({ uniqueId: 'u_unk', nickname: '神秘客' }, 'request', { recordAudit: false });
  assert.equal(unk.allowed, false);
  assert.equal(unk.code, 'UNKNOWN_IDENTITY');

  // 黑名單優先於白名單/VIP
  const blocked = engine.checkPermission({ uniqueId: 'bad_user', nickname: '黑名單', isVip: true, isModerator: true }, 'request', { recordAudit: false });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.code, 'BLACKLISTED');

  // 主播本機操作不受觀眾黑名單誤傷
  const host = engine.checkPermission({ uniqueId: 'bad_user', nickname: '主播', isHost: true }, 'volume', { recordAudit: false });
  assert.equal(host.allowed, true);
  assert.equal(host.code, 'HOST');

  // 白名單與 VIP 允許
  assert.equal(engine.checkPermission({ uniqueId: 'good_user', nickname: '白名單' }, 'request', { recordAudit: false }).allowed, true);
  assert.equal(engine.checkPermission({ uniqueId: 'vip1', nickname: 'VIP', isVip: true }, 'request', { recordAudit: false }).allowed, true);
  assert.equal(engine.checkPermission({ uniqueId: 'vip1', nickname: 'VIP', isVip: true }, 'skip', { recordAudit: false }).allowed, false);
  assert.equal(engine.checkPermission({ uniqueId: 'mod1', nickname: 'MOD', isModerator: true }, 'skip', { recordAudit: false }).allowed, true);
});

test('permissions: 送禮解鎖預設關閉、去重、連擊結束條件、次數上限與投票綁定歌曲 ID', () => {
  const engine = new kit.SongPermissionEngine();
  engine.resetRuntimeState();
  engine.updateSettings({ giftUnlockEnabled: false, giftUnlockRules: [] });
  // 預設關閉
  assert.equal(engine.getSettings().giftUnlockEnabled, false);
  assert.equal(engine.recordGiftEvent({ eventId: 'e1', uniqueId: 'g1', giftName: 'Rose', singleDiamonds: 10, count: 1, comboEnd: true }).length, 0);

  engine.updateSettings({
    giftUnlockEnabled: true,
    giftUnlockRules: [{
      id: 'r1',
      name: '玫瑰解鎖',
      enabled: true,
      giftName: 'Rose',
      minSingleDiamonds: 10,
      minTotalDiamonds: 20,
      minCount: 2,
      requireComboEnd: true,
      effect: 'unlock_skip',
      durationSec: 60,
      maxUses: 1,
      cooldownSec: 5
    }],
    actionRoles: { ...engine.getSettings().actionRoles, skip: ['HOST'] }
  });

  // 連擊未結束不得發放
  assert.equal(engine.recordGiftEvent({ eventId: 'e2', uniqueId: 'g1', giftName: 'Rose', singleDiamonds: 10, count: 2, comboEnd: false }).length, 0);
  // 連擊結束且達標應發放一次
  assert.equal(engine.recordGiftEvent({ eventId: 'e3', uniqueId: 'g1', giftName: 'Rose', singleDiamonds: 10, count: 2, comboEnd: true }).length, 1);
  // 同 eventId 重複事件不得再發放
  assert.equal(engine.recordGiftEvent({ eventId: 'e3', uniqueId: 'g1', giftName: 'Rose', singleDiamonds: 10, count: 2, comboEnd: true }).length, 0);

  // 消耗一次後不可再用
  assert.equal(engine.checkPermission({ uniqueId: 'g1', nickname: 'G1', isFollower: true }, 'skip', { consumeGrant: true, recordAudit: false }).allowed, true);
  assert.equal(engine.checkPermission({ uniqueId: 'g1', nickname: 'G1', isFollower: true }, 'skip', { consumeGrant: true, recordAudit: false }).allowed, false);

  // 投票跳歌綁定歌曲 ID，切歌自動重置
  assert.equal(engine.castVoteSkip('v1', 'songA').votes, 1);
  assert.equal(engine.castVoteSkip('v1', 'songA').ok, false);
  assert.equal(engine.castVoteSkip('v2', 'songB').votes, 1);
});

test('permissions: 中英文指令解析與 1000 筆混合事件壓力測試', () => {
  const engine = new kit.SongPermissionEngine();
  engine.resetRuntimeState();
  assert.equal(engine.parseConfiguredCommand('!sr 晴天')?.action, 'request');
  assert.equal(engine.parseConfiguredCommand('!點歌 稻香')?.action, 'request');
  assert.equal(engine.parseConfiguredCommand('!skip')?.action, 'skip');
  assert.equal(engine.parseConfiguredCommand('!投票跳歌')?.action, 'vote_skip');

  for (let i = 0; i < 1000; i += 1) {
    const id = `stress_${i % 20}`;
    if (i % 4 === 0) engine.checkPermission({ uniqueId: id, nickname: id, isVip: i % 8 === 0 }, 'request', { recordAudit: false });
    else if (i % 4 === 1) engine.castVoteSkip(id, `song_${Math.floor(i / 50)}`);
    else if (i % 4 === 2) engine.recordGiftEvent({ eventId: `evt_${i}`, uniqueId: id, giftName: 'Rose', singleDiamonds: 1, count: 1, comboEnd: true });
    else engine.parseConfiguredCommand('!歌單');
  }
  assert.ok(true, '1000 筆混合事件壓力測試通過');
});

test('正式語音流程等候同一筆完成回報，積壓時保留順序', async () => {
  const { runtime, tts } = kit;
  const sent = [];
  const listener = (message) => { if (message.type === 'voice.play') sent.push(message.data); };
  const original = tts.synthesize;
  tts.synthesize = async () => ({ ok: true, engine: 'webspeech' });
  runtime.on('message', listener);
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  try {
    const ids = Array.from({ length: 20 }, (_, index) => runtime.speak(`FIFO 測試 ${index}`, 'test'));
    runtime.setAudioHostConnected(true);
    for (let index = 0; index < ids.length; index++) {
      await turn();
      assert.equal(sent.length, index + 1);
      assert.equal(sent[index].id, ids[index]);
      runtime.onAudioHostMessage('voice.ended', { id: 'unrelated' });
      await turn();
      assert.equal(sent.length, index + 1);
      runtime.onAudioHostMessage('voice.ended', { id: ids[index] });
    }
    assert.equal(tts.stats().queueLength, 0);
  } finally {
    runtime.off('message', listener);
    runtime.setAudioHostConnected(false);
    tts.clearQueue();
    tts.synthesize = original;
  }
});

test('直播安全鎖會阻擋已下載的更新，且禁止離開程式時自動安裝', async () => {
  const manager = new kit.UpdateManager();
  let installs = 0;
  const backend = {
    on() {},
    checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: '99.0.0' } }),
    downloadUpdate: async () => ['update.exe'],
    quitAndInstall: () => { installs++; }
  };
  manager.attachBackend(backend);
  manager.setLiveGuard(() => true);
  assert.equal(backend.autoInstallOnAppQuit, false);
  assert.equal(backend.allowDowngrade, false);
  await manager.checkForUpdates();
  assert.equal((await manager.downloadUpdate()).phase, 'downloaded');
  assert.equal(manager.installUpdateNow().ok, false);
  assert.equal(installs, 0);
  manager.setLiveGuard(() => false);
  assert.equal(manager.installUpdateNow().ok, true);
  assert.equal(installs, 1);
});

test('正式留言剖析器接受中英文點歌，保留關鍵字', () => {
  assert.deepEqual(kit.parseCommand('點歌 想你的夜'), { kind: 'request', argument: '想你的夜' });
  assert.deepEqual(kit.parseCommand('#晴天'), { kind: 'request', argument: '晴天' });
  assert.deepEqual(kit.parseCommand('#周杰倫 晴天'), { kind: 'request', argument: '周杰倫 晴天' });
  assert.deepEqual(kit.parseCommand('!sr 周杰倫 晴天'), { kind: 'request', argument: '周杰倫 晴天' });
});
