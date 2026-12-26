/** Pembungkus proses FFmpeg/ffprobe. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import { installHint, UserError } from './errors.ts';
import { PROGRAMS, ROOT } from './paths.ts';
import { realProgram } from './program.ts';

/** FFmpeg yang dipasang dari dalam aplikasi (scripts/setup-ffmpeg.ts). */
export const FFMPEG_DIR = join(PROGRAMS, 'ffmpeg');
const locate = (name: 'ffmpeg' | 'ffprobe') => realProgram(process.env[`${name.toUpperCase()}_PATH`] || [join(FFMPEG_DIR, `${name}.exe`)].find((f) => existsSync(f)) || name);
/** Bisa berubah selama aplikasi berjalan (setelah FFmpeg dipasang), jadi jangan disalin ke konstanta. */
export let FFMPEG = locate('ffmpeg');
export let FFPROBE = locate('ffprobe');
const missing = (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? new UserError(installHint('FFmpeg (mesin pengolah video)'), 503, 'ffmpeg') : e);
const answer = (...args: string[]) => spawnSync(FFMPEG, args, { encoding: 'utf8', windowsHide: true }).stdout ?? '';
let major: number | undefined, premultiply: string | undefined;
export function relocateFfmpeg(): void { FFMPEG = locate('ffmpeg'); FFPROBE = locate('ffprobe'); major = premultiply = undefined; }
/** Angka depan versi FFmpeg; build harian yang tidak bernomor dianggap yang terbaru. */
export const ffmpegMajor = () => (major ??= Number(/^ffmpeg version n?(\d+)\./.exec(answer('-version'))?.[1] ?? 99));
/**
 * Warna dikali alfa. FFmpeg baru menandai hasilnya, lalu mencoba menyamakan tandanya sendiri di antara masukan program_opencl,
 * yang tidak bisa dilakukan pada gambar di kartu grafis. Tandanya dibuang; compose.cl sudah tahu warnanya dikali alfa.
 */
export const PREMULTIPLY = () => (premultiply ??= `premultiply=inplace=1${answer('-v', 'quiet', '-h', 'filter=setparams').includes('alpha_mode') ? ',setparams=alpha_mode=unspecified' : ''}`);
/** Masukan gambar RGBA mentah dari pipa ke-`pipe`. Antreannya dibuat pendek supaya hemat memori; sejak versi 9 FFmpeg mengaturnya sendiri dan menolak opsinya. */
export const rawPictures = (width: number, height: number, rate: string, pipe: number) => ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-framerate', rate, ...(ffmpegMajor() < 9 ? ['-thread_queue_size', '2'] : []), '-i', `pipe:${pipe}`];
const children = new Set<ChildProcess>();
process.on('exit', () => { for (const c of children) c.kill(); });

export interface RunOptions {
  args: string[];
  /** data mentah yang ditulis ke stdin (mis. gambar parameter), dibuat bertahap supaya hemat memori */
  input?: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  /** aliran tambahan yang dibaca FFmpeg sebagai pipe:3, pipe:4, dst. (gambar yang berubah tiap bingkai) */
  pipes?: (AsyncIterable<Uint8Array> | Iterable<Uint8Array>)[];
  onStdout?: (chunk: Buffer) => void;
  /** detik output yang sudah selesai */
  onProgress?: (sec: number, speed: number) => void;
  signal?: AbortSignal;
  cwd?: string;
}

export class FfmpegError extends Error {}
/** Alamat file di dalam teks filter. Titik dua drive, koma, dan kurung siku punya arti khusus di sana, di dua lapis pembacaan. */
export const filterPath = (file: string) => file.replaceAll('\\', '/').replace(/[':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');

/** Tulis bertahap: potongan berikutnya baru dibuat setelah yang sebelumnya diambil FFmpeg, jadi memori tetap kecil. */
function feed(to: Writable, from: NonNullable<RunOptions['input']>, failed: (e: Error) => void): void {
  let closed = false, wake = () => {};
  // FFmpeg boleh menutup masukannya lebih awal (jumlah frame sudah cukup); itu bukan galat.
  const stop = () => { closed = true; wake(); };
  to.on('error', stop);
  to.on('close', stop);
  to.on('drain', () => wake());
  void (async () => {
    for await (const chunk of from) {
      if (closed) break;
      if (!to.write(chunk)) await new Promise<void>((r) => { wake = r; if (closed) r(); });
    }
    to.end();
  })().catch((e: Error) => { console.error('Gambar untuk FFmpeg gagal dibuat:', e.message); failed(e); to.destroy(); });
}
function track(p: ChildProcess) {
  children.add(p);
  p.on('close', () => children.delete(p));
}

/** Proses FFmpeg yang diatur sendiri oleh pemanggilnya; tetap dihentikan bila server berhenti. */
export function startFfmpeg(args: string[], stdout: 'pipe' | 'ignore', o: { stdin?: boolean; level?: string } = {}): ChildProcess {
  const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-nostats', '-v', o.level ?? 'error', '-y', ...args], { stdio: [o.stdin ? 'pipe' : 'ignore', stdout, 'pipe'], cwd: ROOT, windowsHide: true });
  track(p);
  return p;
}

export async function ffmpeg(o: RunOptions): Promise<void> {
  // Sinyal yang sudah lewat tidak memanggil pendengarnya lagi: tanpa ini FFmpeg berjalan sampai selesai setelah dibatalkan.
  if (o.signal?.aborted) throw new FfmpegError('Dibatalkan');
  const args = ['-hide_banner', '-nostdin', '-v', 'error', ...(o.onProgress ? ['-progress', 'pipe:2', '-nostats'] : []), '-y', ...o.args];
  const p = spawn(FFMPEG, args, { stdio: [o.input ? 'pipe' : 'ignore', o.onStdout ? 'pipe' : 'ignore', 'pipe', ...(o.pipes ?? []).map(() => 'pipe' as const)], cwd: o.cwd ?? ROOT, windowsHide: true });
  track(p);
  const kill = () => p.kill();
  o.signal?.addEventListener('abort', kill, { once: true });
  let err = '', pending = '', sec = 0;
  p.stderr!.on('data', (d: Buffer) => {
    if (!o.onProgress) { err = (err + d).slice(-4000); return; }
    const lines = (pending + d).split(/\r?\n/);
    pending = lines.pop()!;
    for (const line of lines) {
      const m = /^([a-z_0-9.]+)=(.*)$/.exec(line.trim());
      if (!m) { err = (err + line + '\n').slice(-4000); continue; }
      if (m[1] === 'out_time_us' && Number(m[2]) >= 0) sec = Number(m[2]) / 1e6;
      if (m[1] === 'speed') o.onProgress(sec, parseFloat(m[2]!) || 0);
    }
  });
  if (o.onStdout) p.stdout!.on('data', o.onStdout);
  // FFmpeg menganggap masukan yang putus sebagai akhir video dan keluar dengan kode 0, jadi galatnya dicatat di sini.
  let broken: Error | undefined;
  const failed = (e: Error) => { broken ??= e; p.kill(); };
  if (o.input) feed(p.stdin!, o.input, failed);
  o.pipes?.forEach((x, i) => feed(p.stdio[i + 3] as Writable, x, failed));
  const code = await new Promise<number | null>((res, rej) => { p.on('error', (e) => rej(missing(e))); p.on('close', res); });
  o.signal?.removeEventListener('abort', kill);
  if (o.signal?.aborted) throw new FfmpegError('Dibatalkan');
  if (broken) throw broken;
  if (code !== 0) throw new FfmpegError(`FFmpeg gagal (kode ${code}): ${(err + pending).trim().slice(-1500)}`);
}

/** Jalankan `stop` saat dibatalkan, juga bila pembatalannya sudah lewat sebelum prosesnya dimulai: peristiwa "abort" tidak datang dua kali. */
export function onAbort(signal: AbortSignal | undefined, stop: () => void): void {
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
}

/** Baca stdout FFmpeg sebagai frame berukuran tetap. */
export async function ffmpegFrames(o: { args: string[]; frameBytes: number; onFrame: (b: Buffer) => void; signal?: AbortSignal; input?: RunOptions['input'] }): Promise<void> {
  const frame = Buffer.alloc(o.frameBytes);
  let filled = 0;
  await ffmpeg({
    args: o.args, signal: o.signal, input: o.input,
    onStdout: (chunk) => {
      let p = 0;
      while (p < chunk.length) {
        const n = Math.min(chunk.length - p, o.frameBytes - filled);
        chunk.copy(frame, filled, p, p + n);
        filled += n; p += n;
        if (filled === o.frameBytes) { o.onFrame(frame); filled = 0; }
      }
    },
  });
}

/** Jalankan sampai selesai dan ambil semua yang ditulisnya. Kode keluar tidak diperiksa. */
export async function capture(program: 'ffmpeg' | 'ffprobe', args: string[]): Promise<{ out: string; err: string; code: number | null }> {
  const p = spawn(program === 'ffmpeg' ? FFMPEG : FFPROBE, ['-hide_banner', ...args], { stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT, windowsHide: true });
  track(p);
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  const code = await new Promise<number | null>((res, rej) => { p.on('error', (e) => rej(missing(e))); p.on('close', res); });
  return { out, err, code };
}
const ffprobe = (args: string[]) => capture('ffprobe', ['-v', 'error', ...args]);
/** Waktu tampil semua frame video, berurutan (detik). */
export async function packetTimes(file: string): Promise<number[]> {
  const { out } = await ffprobe(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]);
  return out.split(/[\r\n,]+/).map(Number.parseFloat).filter(Number.isFinite).sort((a, b) => a - b);
}
/** Ukuran dan waktu tiap gambar sebuah GIF atau APNG. */
export async function probeFrames(file: string, format: string): Promise<{ streams: { width: number; height: number }[]; packets: { pts_time?: string; duration_time?: string }[] }> {
  const { out } = await ffprobe(['-f', format, '-select_streams', 'v:0', '-show_entries', 'stream=width,height:packet=pts_time,duration_time', '-of', 'json', file]);
  return { streams: [], packets: [], ...JSON.parse(out || '{}') };
}
export async function probe(file: string): Promise<any> {
  const { out, err, code } = await ffprobe(['-print_format', 'json', '-show_format', '-show_streams', file]);
  if (code !== 0) {
    console.error(`ffprobe ${file}:`, err.trim().slice(-400));
    throw new UserError('File rusak, belum tersalin utuh, atau bukan file media yang dikenali.');
  }
  return JSON.parse(out);
}
