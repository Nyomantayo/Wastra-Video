/** Gambar antara dengan model RIFE (MIT) lewat rife-ncnn-vulkan. Pemasangannya pilihan: `npm run setup-slowmo`. */
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ffmpeg } from './ffmpeg.ts';
import { TOOLS } from './paths.ts';

const HOME = join(TOOLS, 'assets', 'models', 'rife'), PROGRAM = join(HOME, process.platform === 'win32' ? 'rife-ncnn-vulkan.exe' : 'rife-ncnn-vulkan'), MODEL = join(HOME, 'rife-v4.6');
export const rifeReady = () => existsSync(PROGRAM) && existsSync(join(MODEL, 'flownet.bin'));

interface Run { input: string[]; filter: string; /** gambar asli yang dihasilkan, dan apakah satu gambar sesudahnya ikut dibaca */ frames: number; next: boolean; factor: number; rate: string; encode: string[]; file: string; work: string; signal: AbortSignal; onProgress: (part: number) => void }
export async function rifeRun(o: Run): Promise<void> {
  const a = join(o.work, 'asli'), b = join(o.work, 'antara');
  for (const d of [a, b]) mkdirSync(d, { recursive: true });
  try {
    await ffmpeg({ signal: o.signal, args: [...o.input, '-vf', `${o.filter},scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24`, '-fps_mode', 'passthrough', '-compression_level', '1', '-start_number', '1', join(a, '%08d.png')] });
    const got = readdirSync(a).length;
    // Gambar ke-i dari n x faktor jatuh tepat di waktu i / faktor; sesudah gambar terakhir, gambarnya ditahan.
    if (got >= 2) await run(['-i', a, '-o', b, '-m', MODEL, '-n', String(got * o.factor), '-f', '%08d.png', '-j', '2:2:3'], o.signal, () => o.onProgress(Math.min(0.95, readdirSync(b).length / (o.frames * o.factor))));
    const from = got >= 2 ? [`-framerate`, o.rate, '-start_number', '1', '-i', join(b, '%08d.png')] : ['-loop', '1', '-framerate', o.rate, '-i', join(a, '00000001.png')];
    await ffmpeg({ signal: o.signal, args: [...from, '-frames:v', String(o.frames * o.factor), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-r', o.rate, ...o.encode, o.file] });
  } finally { rmSync(o.work, { recursive: true, force: true }); }
}
function run(args: string[], signal: AbortSignal, tick: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(PROGRAM, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setInterval(tick, 1000), kill = () => p.kill(), quit = () => p.kill();
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    signal.addEventListener('abort', kill, { once: true });
    process.on('exit', quit);
    const end = (e?: Error) => { clearInterval(timer); signal.removeEventListener('abort', kill); process.off('exit', quit); if (e) reject(e); else resolve(); };
    p.on('error', (e) => end(e));
    p.on('close', (code) => end(signal.aborted ? new Error('Dibatalkan') : code === 0 ? undefined : new Error(`Model gambar antara gagal (kode ${code}): ${err.trim().slice(-400)}`)));
  });
}
