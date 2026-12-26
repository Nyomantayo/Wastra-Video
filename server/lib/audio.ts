/**
 * Suara akhir proyek: campuran dari shared/mix.ts (hitungan yang sama dengan preview), lalu kenyaringan dan pembatas puncak oleh FFmpeg.
 */
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { Mixdown } from '../../shared/mix.ts';
import type { Project } from '../../shared/project.ts';
import { soundsOf } from '../../shared/sound.ts';
import { RATE } from '../../shared/stretch.ts';
import { FfmpegError, startFfmpeg } from './ffmpeg.ts';
import { DIR } from './paths.ts';
import { PcmPool } from './pcm.ts';
import { findMedia } from './store.ts';
import { speechOf } from './voice.ts';

const n = (v: number) => String(+v.toFixed(5));

export interface Loudness { /** LUFS terintegrasi */ lufs: number; /** puncak sebenarnya, dBTP */ peak: number }
/** Jalankan FFmpeg dengan ebur128 di ujungnya dan baca ringkasannya. `input` = PCM f32 yang dialirkan ke stdin. */
async function meter(args: string[], signal?: AbortSignal, input?: AsyncIterable<Float32Array>): Promise<Loudness> {
  const p = startFfmpeg(args, 'ignore', { stdin: !!input, level: 'info' });
  const kill = () => p.kill();
  signal?.addEventListener('abort', kill, { once: true });
  let log = '';
  p.stderr!.on('data', (d: Buffer) => (log = (log + d).slice(-8000)));
  const done = new Promise<number | null>((res, rej) => { p.on('error', rej); p.on('close', res); });
  // Galat saat menulis masukan ditangani sesudah prosesnya selesai.
  done.catch(() => {});
  let broken: unknown = null;
  if (input) {
    const stdin = p.stdin!;
    let wake = () => {}, closed = false;
    const stop = () => { closed = true; wake(); };
    stdin.on('error', stop); stdin.on('close', stop); stdin.on('drain', () => wake());
    try {
      for await (const pcm of input) {
        if (closed) break;
        if (!stdin.write(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))) await new Promise<void>((res) => { wake = res; if (closed) res(); });
      }
      stdin.end();
    } catch (e) { broken = e; kill(); }
  }
  const code = await done;
  signal?.removeEventListener('abort', kill);
  if (signal?.aborted) throw new FfmpegError('Dibatalkan');
  if (broken) throw broken;
  if (code !== 0) throw new FfmpegError(`FFmpeg gagal (kode ${code}): ${log.trim().slice(-1500)}`);
  // Suara yang benar-benar kosong dilaporkan sebagai "-inf"; disamakan dengan batas bawah alat ukur.
  const last = (re: RegExp) => { const v = Number([...log.matchAll(re)].at(-1)?.[1]); return Number.isFinite(v) ? v : -70; };
  return { lufs: last(/\bI:\s+(\S+) LUFS/g), peak: last(/Peak:\s+(\S+) dBFS/g) };
}
const METER = 'ebur128=peak=true:framelog=quiet';
/** Ukur kenyaringan sebuah file jadi. */
export const measureLoudness = (file: string, signal?: AbortSignal) => meter(['-i', file, '-map', '0:a:0', '-af', METER, '-f', 'null', '-'], signal);

/** Target YouTube. Batas limiter sedikit di bawah -1 dBTP karena AAC bisa menambah puncak. */
export const TARGET = { lufs: -14, peak: -1 };
const CEILING = -1.8, MAX_GAIN = 20;

/**
 * Buat suara akhir proyek sebagai file AAC yang tinggal disalin ke video. `from` = mulai dari detik itu (ekspor sebagian).
 * Dengan loudness 'youtube' hasilnya -14 LUFS, puncak paling tinggi -1 dBTP.
 */
export async function renderAudio(p: Project, duration: number, o: { from?: number; signal?: AbortSignal; onProgress?: (p: number) => void; /** jenis file lain, mis. MP3; bawaan AAC 256 kbps */ as?: { ext: string; args: string[] } } = {}): Promise<{ file: string; loudness: Loudness }> {
  const base = join(DIR.render, p.id), as = o.as ?? { ext: 'm4a', args: ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart'] }, file = `${base}.audio.${as.ext}`, mixed = `${base}.mix.flac`, pool = new PcmPool();
  try {
    // 12 dB ruang kepala: jumlah beberapa suara boleh melewati 0 dB tanpa pecah sebelum limiter.
    const speech = await speechOf(p, { signal: o.signal, onProgress: (v) => o.onProgress?.(0.2 * v) });
    // Campuran yang mulai di tengah sama dengan campuran utuh di titik itu, jadi ekspor sebagian terdengar persis seperti bagian dari ekspor penuh.
    const HEAD = 12, first = Math.round((o.from ?? 0) * RATE), plan = { ...soundsOf(p, findMedia, speech), duration }, mix = new Mixdown(plan, pool, first), total = Math.round(duration * RATE);
    const raw = await meter(['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0', '-af', `volume=-${HEAD}dB,${METER}`, '-c:a', 'flac', '-compression_level', '2', '-sample_fmt', 's32', mixed], o.signal, (async function* () {
      while (mix.at < total && !o.signal?.aborted) { yield await mix.next(Math.min(RATE / 2, total - mix.at)); o.onProgress?.(0.2 + 0.5 * ((mix.at - first) / (total - first))); }
    })());
    const encode = async (gain: number, ceiling: number): Promise<Loudness> => {
      // Limiter bekerja di 192 kHz supaya puncak di antara sampel ikut tertahan.
      const limit = `aresample=${RATE * 4},alimiter=limit=${n(10 ** (ceiling / 20))}:level=0:attack=5:release=80:latency=1,aresample=${RATE}`;
      return meter(['-i', mixed, '-af', `volume=${n(gain)}dB,${limit},${METER}`, ...as.args, '-ar', String(RATE), '-ac', '2', file], o.signal);
    };
    if (p.loudness === 'off' || !(raw.lufs > -70)) return { file, loudness: await encode(HEAD, -0.45) };
    let gain = Math.min(HEAD + MAX_GAIN, TARGET.lufs - raw.lufs), out = await encode(gain, CEILING);
    // Limiter mengurangi sedikit kenyaringan; setel ulang bila meleset.
    for (let i = 0; i < 2 && Math.abs(TARGET.lufs - out.lufs) > 0.2 && gain < HEAD + MAX_GAIN; i++) {
      gain = Math.min(HEAD + MAX_GAIN, gain + Math.min(4, TARGET.lufs - out.lufs));
      out = await encode(gain, CEILING);
    }
    return { file, loudness: out };
  } finally {
    pool.close();
    try { unlinkSync(mixed); } catch { /* belum sempat dibuat */ }
  }
}
