/**
 * Alat bantu bersama untuk skrip pemasangan. Semua unduhan masuk ke folder alat (TOOLS) dan diperiksa sidik jarinya.
 * Skrip yang sama dipakai dari terminal dan dari tombol "Pasang" di aplikasi (server/lib/extras.ts): di sana WASTRA_BYTES berisi
 * jumlah byte seluruh unduhan, dan kemajuannya dilaporkan lewat baris "@kemajuan {json}".
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import { download, type Remote } from '../server/lib/download.ts';
import { PROGRAMS, TOOLS } from '../server/lib/paths.ts';
import { unzip } from '../server/lib/zip.ts';

export { PROGRAMS, TOOLS };
export const ROOT = path.resolve(import.meta.dirname, '..');
export const VENV_PYTHON = path.join(TOOLS, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

// ---------- kemajuan ----------
const TOTAL = Number(process.env.WASTRA_BYTES) || 0;
let finished = 0, current = 0, last = 0;
function report(text: string, force = false): void {
  if (!TOTAL || (!force && Date.now() - last < 250)) return;
  last = Date.now();
  console.log(`@kemajuan ${JSON.stringify({ p: Math.min(0.99, (finished + current) / TOTAL), text })}`);
}
/** Judul satu langkah; di aplikasi menjadi keterangan di bawah batang kemajuan. */
export const step = (s: string) => { console.log(`\n> ${s}`); report(s, true); };
const whole = (n: number) => String(Math.round(n / 1e6));

export function run(cmd: string, args: string[], onLine?: (line: string) => void): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: ROOT, windowsHide: true });
    let out = '';
    const read = (d: Buffer) => { out = (out + d).slice(-200_000); if (onLine) for (const l of String(d).split(/\r?\n/)) if (l) onLine(l); };
    p.stdout.on('data', read);
    p.stderr.on('data', read);
    p.on('error', (e) => resolve({ code: -1, out: e.message }));
    p.on('close', (code) => resolve({ code: code ?? -1, out: out.trim() }));
  });
}

export async function requireDisk(bytes: number): Promise<void> {
  mkdirSync(TOOLS, { recursive: true });
  const disk = await statfs(TOOLS), free = disk.bavail * disk.bsize;
  if (free < bytes) throw new Error(`Ruang disk tersisa ${mb(free)}; butuh sekitar ${mb(bytes)}. Kosongkan dulu, lalu coba lagi.`);
}

/** Unduh sekali; file yang sudah utuh dilewati, yang terputus diteruskan, yang rusak dipindah ke samping (tidak dihapus). */
export async function fetchVerified(url: string, file: string, size: number, hash: string): Promise<void> {
  const label = path.basename(file);
  console.log(`  ...  ${label} (${mb(size)})`);
  const how = await download({ url, size, sha256: hash }, file, { onBytes: (n) => { current = n; report(`Mengunduh ${whole(n)} dari ${whole(size)} MB`); } });
  finished += size;
  current = 0;
  console.log(`  ok   ${label} ${how === 'ada' ? 'sudah ada dan utuh' : 'terunduh, isinya cocok'}`);
}
/**
 * Mengisi satu folder program sampai lengkap, baru menaruhnya di tempatnya: aplikasi tidak pernah melihat isi yang setengah jadi
 * bila pemasangan dibatalkan. Isi lama (versi sebelumnya, juga hasil unduhan) diganti.
 */
export async function replaceFolder(dir: string, fill: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = `${dir}.baru`, old = `${dir}.lama`;
  // Terhenti tepat di antara dua pergantian nama: yang lama dikembalikan dulu, supaya tidak ikut terbuang.
  if (!existsSync(dir) && existsSync(old)) await move(old, dir);
  for (const d of [tmp, old]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await fill(tmp);
  if (existsSync(dir)) await move(dir, old).catch(() => { throw new Error(`${path.basename(dir)} sedang dipakai. Tunggu ekspor selesai, lalu coba lagi.`); });
  try { await move(tmp, dir); } catch (e) {
    if (existsSync(old)) await move(old, dir);
    throw new Error(`${path.basename(dir)} belum bisa dipasang karena filenya masih ditahan program lain, biasanya antivirus. Tunggu sebentar, lalu coba lagi. (${(e as Error).message.slice(0, 80)})`);
  }
  rmSync(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
/** Antivirus memindai program yang baru diekstrak dan menahan foldernya beberapa detik, jadi pergantian namanya dicoba berulang. */
async function move(from: string, to: string): Promise<void> {
  for (const until = Date.now() + 20_000; ; await new Promise((r) => setTimeout(r, 400))) {
    try { return renameSync(from, to); } catch (e) { if (Date.now() > until || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; }
  }
}
/** Unduh arsip ZIP lalu ambil isinya yang dipilih. Arsipnya dibuang setelah berhasil supaya tidak memakan disk dua kali. */
export async function fetchArchive(r: Remote, to: string, pick: (name: string) => string | null): Promise<string[]> {
  const file = path.join(PROGRAMS, 'unduhan', path.basename(new URL(r.url).pathname));
  await fetchVerified(r.url, file, r.size, r.sha256);
  report('Membuka hasil unduhan', true);
  const list = await unzip(file, to, pick);
  await unlink(file);
  return list;
}

// ---------- Python ----------
/** Python resmi dari python.org dalam bentuk paket NuGet: cukup diekstrak, tanpa memasang apa pun ke Windows. */
export const PYTHON: Remote & { version: string } = { version: '3.13.17', url: 'https://api.nuget.org/v3-flatcontainer/python/3.13.17/python.3.13.17.nupkg', size: 14826465, sha256: 'dce409744b088f94c6e37ba41f8100c384c27e029e843237364c602d30d475e5' };
const PY_CHECK = 'import sys,struct;print("%d.%d %d"%(sys.version_info[0],sys.version_info[1],struct.calcsize("P")*8))';
/** Paket AI yang dipakai tersedia untuk Python 3.10 sampai 3.14. */
async function pythonOnPc(): Promise<string[] | null> {
  if (process.env.WASTRA_PYTHON === 'sendiri') return null; // untuk mencoba keadaan komputer tanpa Python
  for (const cand of [['python'], ['py', '-3'], ['python3']]) {
    const r = await run(cand[0]!, [...cand.slice(1), '-I', '-c', PY_CHECK]), m = /^3\.(\d+) 64/.exec(r.out);
    if (r.code === 0 && m && Number(m[1]) >= 10 && Number(m[1]) <= 14) return cand;
  }
  return null;
}
async function ownPython(): Promise<string[]> {
  const dir = path.join(PROGRAMS, 'python'), exe = path.join(dir, 'python.exe');
  if (process.platform !== 'win32') throw new Error('Python 3.10 sampai 3.14 (64-bit) tidak ditemukan. Pasang dulu, lalu jalankan lagi.');
  if ((await run(exe, ['-I', '-c', PY_CHECK])).code !== 0) {
    console.log('  ...  Python belum ada di komputer ini, mengunduh yang resmi khusus untuk aplikasi ini');
    await replaceFolder(dir, async (tmp) => { await fetchArchive(PYTHON, tmp, (n) => (n.startsWith('tools/') ? n.slice(6) : null)); });
  }
  return [exe];
}
/** Python terpisah untuk aplikasi ini; dibuat sekali dan dipakai bersama oleh semua fitur AI. */
export async function ensureVenv(): Promise<void> {
  const dir = path.join(TOOLS, '.venv');
  if (existsSync(VENV_PYTHON)) {
    if ((await run(VENV_PYTHON, ['-I', '-c', PY_CHECK])).code === 0) return console.log('  ok   .venv sudah ada');
    // Python asalnya sudah dicopot, atau folder aplikasinya dipindah: alamat di dalam .venv tidak berlaku lagi.
    const aside = `${dir}.rusak-${Date.now()}`;
    renameSync(dir, aside);
    console.log(`  !    .venv lama tidak bisa dijalankan; dipindah menjadi ${path.basename(aside)} (tidak dihapus)`);
  }
  const py = await pythonOnPc() ?? await ownPython();
  report('Menyiapkan Python', true);
  const v = await run(py[0]!, [...py.slice(1), '-I', '-m', 'venv', dir]);
  if (v.code !== 0) throw new Error(`Gagal membuat .venv:\n${v.out}`);
  console.log('  ok   .venv dibuat');
}

/** Pasang paket pip dengan versi persis, mis. 'numpy==2.5.5'. Tanpa "-X utf8" pip berhenti saat menulis nama folder berhuruf di luar abjad Windows. */
export async function ensurePackages(packages: string[], note: string): Promise<void> {
  const check = packages.map((p) => p.split('==')).map(([n, v]) => `assert m.version("${n}")=="${v}"`).join(';');
  if ((await run(VENV_PYTHON, ['-I', '-c', `import importlib.metadata as m;${check}`])).code === 0) return console.log('  ok   sudah terpasang');
  await pip(packages, note);
}
/** `options` = pilihan tambahan untuk "pip install", mis. --target. */
export async function pip(packages: readonly string[], note: string, options: readonly string[] = []): Promise<void> {
  console.log(`  ...  mengunduh ${note}, mohon tunggu`);
  report('Mengunduh paket Python', true);
  const version = Number(/pip (\d+)/.exec((await run(VENV_PYTHON, ['-I', '-X', 'utf8', '-m', 'pip', '--version'])).out)?.[1] ?? 0);
  let before = 0;
  const r = await run(VENV_PYTHON, ['-I', '-X', 'utf8', '-m', 'pip', '--isolated', '--disable-pip-version-check', '--cache-dir', path.join(TOOLS, '.cache', 'pip'), 'install', '--only-binary=:all:', ...(version >= 25 ? ['--progress-bar', 'raw'] : []), ...options, ...packages], (l) => {
    const m = /^Progress (\d+) of (\d+)/.exec(l);
    if (m) { const n = Number(m[1]); if (n < before) finished += before; before = current = n; report('Mengunduh paket Python'); } else if (/^Installing collected/.test(l)) report('Memasang paket Python', true);
  });
  finished += before;
  current = 0;
  if (r.code !== 0) throw new Error(`pip gagal:\n${r.out.slice(-1500)}\nPeriksa koneksi internet, lalu coba lagi.`);
  console.log('  ok   terpasang');
}

/** Bungkus skrip pemasangan: pesan galat yang rapi dan kode keluar 1 bila gagal. */
export async function main(work: () => Promise<void>): Promise<void> {
  try { await work(); } catch (e) {
    console.error(`\nGAGAL: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
