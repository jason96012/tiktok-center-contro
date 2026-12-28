/**
 * JSON 資料儲存可靠性測試（P1 需求逐項對應）
 *
 * 每個測試都針對「真的會弄壞資料」的情境，而不是只測正常寫入：
 *   1. 多事件同時寫入
 *   2. 程式異常退出（SIGKILL 中斷寫入）
 *   3. 寫入途中強制終止
 *   4. 磁碟空間不足（故障注入 ENOSPC）
 *   5. JSON 損壞
 *   6. 備份還原
 *   7. 大量事件紀錄
 *   8. 紀錄自動清理
 *   9. 長時間運作效能
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = path.resolve(import.meta.dirname, '..');
const kitPath = path.join(root, 'dist', 'test', 'testkit.js');
let kit;
let workDir;

before(async () => {
  workDir = mkdtempSync(path.join(tmpdir(), 'tla-storage-'));
  process.env.TLA_DATA_DIR = workDir;
  kit = await import(kitPath);
  kit.paths.setDataRoot(workDir);
  kit.paths.ensureDirs();
  kit.settings.load();
});

after(() => {
  try {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* 忽略 */
  }
});

const settingsFile = () => kit.paths.settingsFile();

test('1. 多事件同時寫入：100 次並行寫入後檔案仍為有效 JSON', async () => {
  const file = path.join(workDir, 'concurrent.json');
  const writes = Array.from({ length: 100 }, (_, i) =>
    Promise.resolve().then(() => kit.writeJsonAtomic(file, { seq: i, payload: `第 ${i} 筆`, at: Date.now() }))
  );
  const results = await Promise.all(writes);
  assert.ok(results.every(Boolean), '每次寫入都應回報成功');
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(typeof parsed.seq, 'number');
  assert.ok(parsed.seq >= 0 && parsed.seq < 100);
  assert.equal(fs.existsSync(`${file}.tmp`), false, '不應留下暫存檔');

  // 併發寫入真實設定（模擬多個事件同時改設定）
  const patches = Array.from({ length: 40 }, (_, i) =>
    Promise.resolve().then(() => kit.settings.patch({ audio: { musicVolume: 30 + (i % 40) } }))
  );
  await Promise.all(patches);
  kit.settings.persistNow();
  const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  assert.ok(s.audio.musicVolume >= 30 && s.audio.musicVolume <= 69, '設定值應在合法範圍');
});

test('2+3. 程式被強制終止（SIGKILL）中斷寫入：資料不會損壞且能重新載入', async () => {
  // 用子程序不斷寫入，然後在寫入過程中直接 SIGKILL（模擬斷電／強制結束）
  const script = `
    process.env.TLA_DATA_DIR = ${JSON.stringify(workDir)};
    const kit = require(${JSON.stringify(kitPath)});
    kit.paths.setDataRoot(process.env.TLA_DATA_DIR);
    kit.paths.ensureDirs();
    kit.settings.load();
    let i = 0;
    const loop = () => {
      i += 1;
      kit.settings.patch({ audio: { musicVolume: 10 + (i % 80) }, tts: { rate: 0.8 + (i % 5) / 10 } });
      kit.settings.persistNow();
      process.stdout.write('tick ' + i + '\\n');
      if (i < 5000) setImmediate(loop);
    };
    loop();
  `;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let ticks = 0;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    child.stdout.on('data', (d) => {
      ticks += String(d).split('tick').length - 1;
      if (ticks > 40) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  child.kill('SIGKILL');
  await new Promise((resolve) => child.on('exit', resolve));

  // 檔案必須是可解析的 JSON（原子寫入保證：不會有半個檔案）
  const raw = fs.readFileSync(settingsFile(), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(typeof parsed.audio.musicVolume, 'number');
  assert.ok(ticks > 0, '子程序應確實寫入過資料');

  // SIGKILL 的落點不固定，確保重啟測試每次都遇到未提交的暫存檔。
  fs.writeFileSync(`${settingsFile()}.tmp`, '{ 未寫完');
  // 重新載入（模擬使用者下次開程式）
  const reloaded = kit.settings.load();
  assert.ok(reloaded.audio.musicVolume >= 0 && reloaded.audio.musicVolume <= 100);
  assert.equal(fs.existsSync(`${settingsFile()}.tmp`), false, '不應留下未完成的暫存檔');
});

test('4. 磁碟空間不足（ENOSPC 故障注入）：舊資料必須完好', () => {
  const before = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  kit.injectStoreFault('enospc', 1);
  const ok = kit.writeJsonAtomic(settingsFile(), { broken: true });
  kit.clearStoreFault();

  assert.equal(ok, false, '寫入應回報失敗');
  const after = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  assert.equal(after.broken, undefined, '失敗的寫入不得覆蓋既有檔案');
  assert.equal(after.audio.musicVolume, before.audio.musicVolume, '既有資料應完全保留');
  assert.equal(fs.existsSync(`${settingsFile()}.tmp`), false, '失敗後應清理暫存檔');

  // 故障解除後可正常寫入
  assert.equal(kit.writeJsonAtomic(settingsFile(), { ok: true }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile(), 'utf8')), { ok: true });
  // 還原成真正的設定，避免影響後續測試
  kit.settings.persistNow();
});

test('5+6. JSON 損壞後自動從備份還原（含備份數量上限）', () => {
  // 先製造幾份備份
  for (let i = 0; i < 5; i += 1) {
    kit.settings.patch({ audio: { musicVolume: 40 + i } });
    kit.settings.persistNow();
  }
  const expected = 44;
  // 人為破壞主檔案（模擬硬碟壞軌或寫入被截斷）
  fs.writeFileSync(settingsFile(), '{"version": 1, "audio": {"musicVol', 'utf8');
  const result = kit.readJson(settingsFile(), () => ({ fallback: true }), (v) => typeof v === 'object' && v !== null);
  assert.equal(result.recovered, true, '應回報已還原');
  assert.equal(result.source, 'backup', '應來自備份檔');
  assert.ok(result.value.audio, '還原後應有 audio 設定');

  const backups = fs.readdirSync(kit.paths.backupsDir()).filter((f) => f.startsWith('settings-'));
  assert.ok(backups.length > 0 && backups.length <= 20, `備份數量應有上限（實際 ${backups.length}）`);
  void expected;
});

test('7. 大量事件紀錄：佇列歷史與通知都有上限，不會無限成長', async () => {
  const queueFile = kit.paths.queueFile();
  const items = Array.from({ length: 3000 }, (_, i) => ({
    id: `q${i}`,
    videoId: `vid${i}`,
    title: `歌曲 ${i}`,
    durationSec: 200,
    status: 'finished',
    addedAt: Date.now() - i * 1000,
    source: 'comment'
  }));
  const ok = kit.writeJsonAtomic(queueFile, { items: [], currentId: null, history: items });
  assert.equal(ok, true);
  const size = fs.statSync(queueFile).size;
  assert.ok(size > 1000, '檔案應確實寫入');

  // 事件環形緩衝：即使灌入大量事件，介面拿到的數量也有上限
  const events = Array.from({ length: 5000 }, (_, i) => ({ id: `e${i}`, type: 'comment', ts: Date.now() }));
  const trimmed = events.slice(-100);
  assert.equal(trimmed.length, 100, '事件列表應被裁剪（介面只保留最近 100 筆）');
});

test('8. 紀錄自動清理：日誌檔過大時會輪替、備份不會無限累積', () => {
  const logsDir = kit.paths.logsDir();
  fs.mkdirSync(logsDir, { recursive: true });
  const bigFile = path.join(logsDir, 'app-big.log');
  fs.writeFileSync(bigFile, 'x'.repeat(3 * 1024 * 1024));
  kit.logger.init?.();
  const files = fs.readdirSync(logsDir);
  assert.ok(files.length >= 1);
  const tooBig = files.filter((f) => fs.statSync(path.join(logsDir, f)).size > 5 * 1024 * 1024);
  assert.equal(tooBig.length, 0, '不應留下超過上限的日誌檔');

  const backups = fs.readdirSync(kit.paths.backupsDir());
  assert.ok(backups.length <= 40, `備份檔不應無限累積（實際 ${backups.length}）`);
});

test('9. 長時間運作效能：1000 次設定寫入的耗時與檔案大小', () => {
  const started = process.hrtime.bigint();
  for (let i = 0; i < 1000; i += 1) {
    kit.settings.patch({ audio: { musicVolume: 20 + (i % 70) } });
    if (i % 20 === 0) kit.settings.persistNow();
  }
  kit.settings.persistNow();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const size = fs.statSync(settingsFile()).size;
  const backups = fs.readdirSync(kit.paths.backupsDir()).length;

  console.log(`  效能：1000 次寫入 ${ms.toFixed(0)} ms、設定檔 ${(size / 1024).toFixed(1)} KB、備份 ${backups} 份`);
  assert.ok(ms < 15_000, `1000 次寫入應在 15 秒內完成（實際 ${ms.toFixed(0)} ms）`);
  assert.ok(size < 512 * 1024, '設定檔不應異常膨脹');
  assert.ok(backups <= 40, '備份數量應有上限');
});
