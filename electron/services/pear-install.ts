import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

// GitHub release asset digest for pear-devs/pear-desktop v3.12.1, Windows x64.
export const PEAR_ARCHIVE_SHA256 = '06b3353621176b68bc9dc050828cb259e14fc81cb3d72b9689436dbf05d24c3e';
export const PEAR_ARCHIVE_BYTES = 133031340;
export const PEAR_EXECUTABLE = 'YouTube Music.exe';

const run = promisify(execFile);

export async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function installInventory(root: string, relative = ''): Promise<Record<string, string>> {
  const files: Record<string, string> = Object.create(null);
  const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
  for (const entry of entries) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(files, await installInventory(root, name));
    else if (entry.isFile()) files[name] = await hashFile(path.join(root, name));
    else throw new Error('Pear 安裝內含連結或非一般檔案');
  }
  return files;
}

export async function extractPearArchive(archive: string, destination: string, signal: AbortSignal): Promise<void> {
  const packaged = path.join(process.resourcesPath ?? '', 'pear-tools', '7za.exe');
  const development = path.join(process.cwd(), 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe');
  const binary = await fs.access(packaged).then(() => packaged, () => development);
  const options = { signal, windowsHide: true, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 };
  const { stdout } = await run(binary, ['l', '-slt', '-ba', '--', archive], options);
  const entries = stdout.split(/\r?\n/);
  const names = new Set<string>();
  for (const line of entries) {
    if (/^(Symbolic Link|Hard Link|Alternate Stream) = /.test(line)) throw new Error('Pear 壓縮檔內含連結');
    if (!line.startsWith('Path = ')) continue;
    const name = line.slice(7);
    const segments = name.split(/[/\\]/);
    if (segments.some((segment) => !segment || /[<>:"|?*\x00-\x1f]|[. ]$/.test(segment) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
      throw new Error('Pear 壓縮檔內含無效路徑');
    }
    const key = segments.join('/').toLowerCase();
    if (names.has(key)) throw new Error('Pear 壓縮檔內含重複路徑');
    names.add(key);
  }
  if (!names.has(PEAR_EXECUTABLE.toLowerCase())) throw new Error('Pear 壓縮檔缺少執行檔');
  await run(binary, ['x', '-y', `-o${destination}`, '--', archive], options);
}
