/** Alat bantu bersama untuk skrip pemasangan. Semua unduhan masuk ke folder project dan diperiksa checksum-nya. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const VENV_PYTHON = path.join(ROOT, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
export const step = (s: string) => console.log(`\n> ${s}`);

export function run(cmd: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: ROOT, windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => resolve({ code: -1, out: e.message }));
    p.on('close', (code) => resolve({ code: code ?? -1, out: out.trim() }));
  });
}

export async function requireDisk(bytes: number): Promise<void> {
  const disk = await statfs(ROOT), free = disk.bavail * disk.bsize;
  if (free < bytes) throw new Error(`Ruang disk tersisa ${mb(free)}; butuh sekitar ${mb(bytes)}.`);
}

const PY_CHECK = 'import sys,struct;print("%d.%d %d"%(sys.version_info[0],sys.version_info[1],struct.calcsize("P")*8))';
/** Python terpisah untuk project ini; dibuat sekali dan dipakai bersama oleh semua fitur AI. */
export async function ensureVenv(): Promise<void> {
  if (existsSync(VENV_PYTHON)) return console.log('  ok   .venv sudah ada');
  for (const cand of [['python'], ['py', '-3'], ['python3']]) {
    const r = await run(cand[0]!, [...cand.slice(1), '-I', '-c', PY_CHECK]), m = /^3\.(\d+) 64/.exec(r.out);
    if (r.code !== 0 || !m || Number(m[1]) < 10) continue;
    const v = await run(cand[0]!, [...cand.slice(1), '-I', '-m', 'venv', path.join(ROOT, '.venv')]);
    if (v.code !== 0) throw new Error(`Gagal membuat .venv:\n${v.out}`);
    return console.log('  ok   .venv dibuat');
  }
  throw new Error('Python 3.10 atau lebih baru (64-bit) tidak ditemukan. Pasang dari https://www.python.org/downloads/ lalu jalankan lagi skrip ini.');
}

/** Pasang paket pip dengan versi persis, mis. 'numpy==2.5.5'. */
export async function ensurePackages(packages: string[], note: string): Promise<void> {
  const check = packages.map((p) => p.split('==')).map(([n, v]) => `assert m.version("${n}")=="${v}"`).join(';');
  if ((await run(VENV_PYTHON, ['-I', '-c', `import importlib.metadata as m;${check}`])).code === 0) return console.log('  ok   sudah terpasang');
  console.log(`  ...  mengunduh ${note}, mohon tunggu`);
  const r = await run(VENV_PYTHON, ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check', '--cache-dir', path.join(ROOT, '.cache', 'pip'), 'install', '--only-binary=:all:', ...packages]);
  if (r.code !== 0) throw new Error(`pip gagal:\n${r.out.slice(-1500)}\nPeriksa koneksi internet, lalu jalankan lagi.`);
  console.log('  ok   terpasang');
}

async function sha256(file: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

/** Unduh sekali; file yang sudah utuh dilewati, file yang rusak dipindah ke samping (tidak dihapus). */
export async function fetchVerified(url: string, file: string, size: number, hash: string): Promise<void> {
  const label = path.basename(file);
  if (existsSync(file)) {
    if ((await stat(file)).size === size && (await sha256(file)) === hash) return console.log(`  ok   ${label} sudah ada dan utuh`);
    const aside = `${file}.rusak-${Date.now()}`;
    await rename(file, aside);
    console.log(`  !    ${label} tidak cocok dengan checksum; dipindah menjadi ${path.basename(aside)} (tidak dihapus)`);
  }
  await mkdir(path.dirname(file), { recursive: true });
  console.log(`  ...  mengunduh ${label} (${mb(size)})`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Gagal mengunduh ${url}: HTTP ${res.status}`);
  const part = `${file}.part`;
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part));
  const gotSize = (await stat(part)).size, got = await sha256(part);
  if (gotSize !== size || got !== hash) throw new Error(`Unduhan ${label} tidak utuh (ukuran ${gotSize}, seharusnya ${size}). Coba jalankan lagi.`);
  await rename(part, file);
  console.log(`  ok   ${label} terunduh, checksum cocok`);
}
