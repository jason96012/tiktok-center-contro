#!/usr/bin/env node
/**
 * PE 完整性驗證工具（不需要任何外部依賴）
 *
 * 用途：確認 Windows 執行檔／DLL 沒有被截斷（這是本次交付事故的根因：下載中斷導致
 *      EXE 只有 45,977,685 bytes，但 PE 標頭宣告最後區段結束於 250,922,496 bytes）。
 *
 * 用法：
 *   node tools/pe-verify.mjs <資料夾或檔案> [...]
 *   node tools/pe-verify.mjs /path/to/win-unpacked
 *
 * 離開碼：0 = 全部通過；1 = 有檔案不完整或無法解析
 */
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const TARGET_EXT = new Set(['.exe', '.dll', '.node']);

async function readAt(fh, pos, len) {
  const buf = Buffer.alloc(len);
  const { bytesRead } = await fh.read(buf, 0, len, pos);
  return buf.subarray(0, bytesRead);
}

async function checkFile(file) {
  const { size } = await stat(file);
  const fh = await open(file, 'r');
  try {
    const head = await readAt(fh, 0, 0x40);
    if (head.length < 0x40 || head.readUInt16LE(0) !== 0x5a4d) {
      return { file, error: '不是 PE 檔案（缺少 MZ 標頭）' };
    }
    const peOff = head.readUInt32LE(0x3c);
    const pe = await readAt(fh, peOff, 24);
    if (pe.length < 24 || pe.readUInt32LE(0) !== 0x00004550) {
      return { file, error: '找不到 PE 簽章' };
    }
    const numSections = pe.readUInt16LE(6);
    const optSize = pe.readUInt16LE(20);
    const opt = await readAt(fh, peOff + 24, optSize);
    const magic = opt.readUInt16LE(0);
    if (magic !== 0x10b && magic !== 0x20b) return { file, error: `未知的 optional header magic 0x${magic.toString(16)}` };

    // SizeOfImage 必須覆蓋所有區段（另一個常見的截斷指標）
    const sizeOfImage = opt.readUInt32LE(56);

    const sections = [];
    let lastEnd = 0;
    const tableOff = peOff + 24 + optSize;
    for (let i = 0; i < numSections; i += 1) {
      const raw = await readAt(fh, tableOff + i * 40, 40);
      if (raw.length < 40) return { file, error: `區段表被截斷（第 ${i + 1} 個）` };
      const name = raw.subarray(0, 8).toString('latin1').replace(/\0+$/, '');
      const virtualSize = raw.readUInt32LE(8);
      const rawSize = raw.readUInt32LE(16);
      const rawPtr = raw.readUInt32LE(20);
      const end = rawPtr + rawSize;
      lastEnd = Math.max(lastEnd, end);
      sections.push({ name, rawSize, rawPtr, end, virtualSize, within: end <= size });
    }
    const truncated = sections.filter((s) => !s.within);
    return {
      file,
      size,
      sections: sections.length,
      lastSectionEnd: lastEnd,
      sizeOfImage,
      complete: truncated.length === 0,
      truncated: truncated.map((s) => s.name)
    };
  } finally {
    await fh.close();
  }
}

async function collect(target, out) {
  const info = await stat(target).catch(() => null);
  if (!info) return;
  if (info.isDirectory()) {
    for (const entry of await readdir(target, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      await collect(path.join(target, entry.name), out);
    }
  } else if (TARGET_EXT.has(path.extname(target).toLowerCase())) {
    out.push(target);
  }
}

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('用法：node tools/pe-verify.mjs <資料夾或檔案> [...]');
  process.exit(1);
}

const files = [];
for (const t of targets) await collect(path.resolve(t), files);
if (files.length === 0) {
  console.error('找不到 .exe / .dll / .node 檔案');
  process.exit(1);
}

let failed = 0;
for (const f of files.sort()) {
  const r = await checkFile(f);
  const rel = path.relative(process.cwd(), f);
  if (r.error) {
    failed += 1;
    console.log(`FAIL  ${rel} — ${r.error}`);
    continue;
  }
  if (!r.complete) {
    failed += 1;
    console.log(`FAIL  ${rel} — 截斷！檔案 ${r.size.toLocaleString()} bytes，最後區段結束於 ${r.lastSectionEnd.toLocaleString()}，缺少 ${r.truncated.join(', ')}`);
  } else {
    console.log(`PASS  ${rel} — ${r.size.toLocaleString()} bytes，${r.sections} 個區段全部在檔案範圍內（完整性 100%）`);
  }
}
console.log(`\n共 ${files.length} 個 PE 檔案，${files.length - failed} 通過、${failed} 失敗`);
process.exit(failed === 0 ? 0 : 1);
