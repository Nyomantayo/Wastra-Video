/** Pembungkus proses FFmpeg/ffprobe. */
import { spawn, type ChildProcess } from 'node:child_process';
import { UserError } from './errors.ts';

export const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const children = new Set<ChildProcess>();
process.on('exit', () => { for (const c of children) c.kill(); });

export interface RunOptions {
  args: string[];
  /** data mentah yang ditulis ke stdin (mis. gambar parameter), dibuat bertahap supaya hemat memori */
  input?: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  onStdout?: (chunk: Buffer) => void;
  /** detik output yang sudah selesai */
  onProgress?: (sec: number, speed: number) => void;
  signal?: AbortSignal;
  cwd?: string;
}

export class FfmpegError extends Error {}
/** Alamat file di dalam teks filter. Titik dua drive, koma, dan kurung siku punya arti khusus di sana, di dua lapis pembacaan. */
export const filterPath = (file: string) => file.replaceAll('\\', '/').replace(/[':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');

function track(p: ChildProcess) {
  children.add(p);
  p.on('close', () => children.delete(p));
}

/** Proses FFmpeg yang diatur sendiri oleh pemanggilnya; tetap dihentikan bila server berhenti. */
export function startFfmpeg(args: string[], stdout: 'pipe' | 'ignore', o: { stdin?: boolean; level?: string } = {}): ChildProcess {
  const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-nostats', '-v', o.level ?? 'error', '-y', ...args], { stdio: [o.stdin ? 'pipe' : 'ignore', stdout, 'pipe'], windowsHide: true });
  track(p);
  return p;
}

export async function ffmpeg(o: RunOptions): Promise<void> {
  const args = ['-hide_banner', '-nostdin', '-v', 'error', ...(o.onProgress ? ['-progress', 'pipe:2', '-nostats'] : []), '-y', ...o.args];
  const p = spawn(FFMPEG, args, { stdio: [o.input ? 'pipe' : 'ignore', o.onStdout ? 'pipe' : 'ignore', 'pipe'], cwd: o.cwd, windowsHide: true });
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
  if (o.input) {
    const stdin = p.stdin!;
    let closed = false, wake = () => {};
    // FFmpeg boleh menutup stdin lebih awal (jumlah frame sudah cukup); itu bukan galat.
    const stop = () => { closed = true; wake(); };
    stdin.on('error', stop);
    stdin.on('close', stop);
    stdin.on('drain', () => wake());
    void (async () => {
      for await (const chunk of o.input!) {
        if (closed) break;
        if (!stdin.write(chunk)) await new Promise<void>((r) => { wake = r; if (closed) r(); });
      }
      stdin.end();
    })();
  }
  const code = await new Promise<number | null>((res, rej) => { p.on('error', rej); p.on('close', res); });
  o.signal?.removeEventListener('abort', kill);
  if (o.signal?.aborted) throw new FfmpegError('Dibatalkan');
  if (code !== 0) throw new FfmpegError(`FFmpeg gagal (kode ${code}): ${(err + pending).trim().slice(-1500)}`);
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

async function ffprobe(args: string[]): Promise<{ out: string; err: string; code: number | null }> {
  const p = spawn(FFPROBE, ['-v', 'error', ...args], { windowsHide: true });
  track(p);
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  const code = await new Promise<number | null>((res, rej) => { p.on('error', rej); p.on('close', res); });
  return { out, err, code };
}
/** Waktu tampil semua frame video, berurutan (detik). */
export async function packetTimes(file: string): Promise<number[]> {
  const { out } = await ffprobe(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]);
  return out.split(/[\r\n,]+/).map(Number.parseFloat).filter(Number.isFinite).sort((a, b) => a - b);
}
export async function probe(file: string): Promise<any> {
  const { out, err, code } = await ffprobe(['-print_format', 'json', '-show_format', '-show_streams', file]);
  if (code !== 0) {
    console.error(`ffprobe ${file}:`, err.trim().slice(-400));
    throw new UserError('File rusak, belum tersalin utuh, atau bukan file media yang dikenali.');
  }
  return JSON.parse(out);
}
