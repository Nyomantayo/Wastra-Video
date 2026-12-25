/**
 * Memasang suara voice over offline (Piper) HANYA di dalam folder project:
 *   .venv/           Python terpisah berisi piper-tts + onnxruntime
 *   assets/voices/   model suara, satu folder per suara
 *   .cache/pip/      cache unduhan pip
 * Aman dijalankan berulang kali: yang sudah benar dilewati, tidak ada file yang dihapus.
 *
 * Jalankan: node scripts/setup-tts.ts
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { stopTts, synthesize, VENV_PYTHON, VOICES, VOICES_DIR } from '../server/lib/tts.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const PACKAGES = ['piper-tts==1.9.2', 'onnxruntime==1.32.0'];
const NEED_FREE_BYTES = 600e6;
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
const step = (s: string) => console.log(`\n> ${s}`);

function run(cmd: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => resolve({ code: -1, out: e.message }));
    p.on('close', (code) => resolve({ code: code ?? -1, out: out.trim() }));
  });
}

const PY_CHECK = 'import sys,struct;print("%d.%d %d"%(sys.version_info[0],sys.version_info[1],struct.calcsize("P")*8))';
async function findPython(): Promise<string[]> {
  for (const cand of [['python'], ['py', '-3'], ['python3']]) {
    const r = await run(cand[0]!, [...cand.slice(1), '-I', '-c', PY_CHECK]);
    const m = /^3\.(\d+) 64/.exec(r.out);
    if (r.code === 0 && m && Number(m[1]) >= 10) return cand;
  }
  throw new Error('Python 3.10 atau lebih baru (64-bit) tidak ditemukan. Pasang dari https://www.python.org/downloads/ lalu jalankan lagi skrip ini.');
}

async function sha256(file: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

async function fetchVerified(url: string, file: string, size: number, hash: string) {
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

async function main() {
  console.log('Memasang voice over offline (Piper). Semua disimpan di dalam folder project ini.');
  const disk = await statfs(ROOT), free = disk.bavail * disk.bsize;
  if (free < NEED_FREE_BYTES) throw new Error(`Ruang disk tersisa ${mb(free)}; butuh sekitar ${mb(NEED_FREE_BYTES)}.`);

  step('1/4 Menyiapkan Python khusus project (.venv)');
  if (existsSync(VENV_PYTHON)) console.log('  ok   .venv sudah ada');
  else {
    const py = await findPython();
    const r = await run(py[0]!, [...py.slice(1), '-I', '-m', 'venv', path.join(ROOT, '.venv')]);
    if (r.code !== 0) throw new Error(`Gagal membuat .venv:\n${r.out}`);
    console.log('  ok   .venv dibuat');
  }

  step('2/4 Memasang piper-tts dan onnxruntime ke .venv');
  const check = PACKAGES.map((p) => p.split('==')).map(([n, v]) => `assert m.version("${n}")=="${v}"`).join(';');
  if ((await run(VENV_PYTHON, ['-I', '-c', `import importlib.metadata as m;${check};import piper_tts`])).code === 0) console.log('  ok   sudah terpasang');
  else {
    console.log('  ...  mengunduh sekitar 70 MB, mohon tunggu');
    const r = await run(VENV_PYTHON, ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check', '--cache-dir', path.join(ROOT, '.cache', 'pip'), 'install', '--only-binary=:all:', ...PACKAGES]);
    if (r.code !== 0) throw new Error(`pip gagal:\n${r.out.slice(-1500)}\nPeriksa koneksi internet, lalu jalankan lagi.`);
    console.log('  ok   terpasang');
  }

  step('3/4 Mengunduh model suara (assets/voices)');
  for (const v of VOICES) {
    console.log(`  ${v.label}  [lisensi: ${v.license}]`);
    for (const f of v.files) await fetchVerified(v.baseUrl + f.name, path.join(VOICES_DIR, v.id, f.name), f.size, f.sha256);
  }

  step('4/4 Uji suara');
  const outDir = path.join(ROOT, '.cache', 'tts');
  await mkdir(outDir, { recursive: true });
  for (const v of VOICES) {
    const outFile = path.join(outDir, `contoh-${v.id}.wav`), t0 = performance.now();
    const { duration } = await synthesize(v.lang.startsWith('id') ? 'Halo! Suara voice over sudah siap dipakai.' : 'Hello! The voice over is ready to use.', { voice: v.id, outFile });
    console.log(`  ok   ${v.label}: ${duration.toFixed(1)} detik suara dibuat dalam ${((performance.now() - t0) / 1000).toFixed(1)} detik -> ${path.relative(ROOT, outFile)}`);
  }
  console.log('\nSelesai. Voice over siap dipakai di editor (tidak perlu internet lagi).');
  console.log('Perhatikan lisensi: suara Indonesia hanya untuk karya NON-KOMERSIAL (CC BY-NC-SA 4.0). Lihat docs/AI-AGENT.md.');
}

main().catch((e: Error) => {
  console.error(`\nGAGAL: ${e.message}`);
  process.exitCode = 1;
}).finally(stopTts);
