/**
 * Campuran suara: suara asli klip, suara video kecil (PiP), musik, voice over, ducking, dan kenyaringan akhir.
 * Waktu dan ducking memakai rumus yang sama dengan preview (shared/timeline.ts).
 */
import { spawn } from 'node:child_process';
import { closeSync, openSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { AUDIO_ENHANCE, Project } from '../../shared/project.ts';
import { layoutClips } from '../../shared/timeline.ts';
import { DENOISE, Denoiser } from './denoise.ts';
import { FFMPEG, FfmpegError, ffmpeg } from './ffmpeg.ts';
import { exactFps } from './graph.ts';
import { mediaFile } from './mediadata.ts';
import { DIR } from './paths.ts';
import { getMedia } from './store.ts';
import { RATE, Stretcher, type Timed } from './stretch.ts';

type Enhance = (typeof AUDIO_ENHANCE)[number];
const n = (v: number) => String(+v.toFixed(5));

/** Filter sebelum dan sesudah pembersih derau (server/lib/denoise.ts). */
const BEFORE = { voice: 'highpass=f=80:p=2', wind: 'highpass=f=100:p=2' };
const AFTER = { voice: 'equalizer=f=260:t=q:w=1:g=-2,equalizer=f=3200:t=q:w=0.8:g=3,acompressor=threshold=0.1:ratio=2:attack=10:release=200:makeup=1.3', wind: '' };
/** Pembersih perlu waktu mengenali derau, jadi mulai membaca sedikit lebih awal lalu bagian itu dibuang. */
const WARMUP = 1.5;

interface Stage { push(pcm: Float32Array): void; end(): void }
/** Decode dengan FFmpeg, lewatkan ke tahap-tahap JavaScript, tulis PCM mentah f32le stereo 48 kHz. */
async function pcmFile(o: { args: string[]; stages: (write: (pcm: Float32Array) => void) => Stage; outFile: string; signal?: AbortSignal }): Promise<void> {
  const fd = openSync(o.outFile, 'w');
  try {
    const first = o.stages((pcm) => writeSync(fd, pcm));
    let rest: Buffer = Buffer.alloc(0);
    await ffmpeg({
      args: [...o.args, '-ar', String(RATE), '-ac', '2', '-f', 'f32le', '-'], signal: o.signal,
      onStdout: (chunk) => {
        const all = rest.length ? Buffer.concat([rest, chunk]) : chunk, size = all.length - (all.length % 8);
        rest = Buffer.from(all.subarray(size));
        // Salin supaya awal datanya rata 4 byte.
        first.push(new Float32Array(new Uint8Array(all.subarray(0, size)).buffer));
      },
    });
    first.end();
  } finally { closeSync(fd); }
}

interface Source { args: string[]; chain: string }
/** Input FFmpeg untuk potongan file audio. Yang perlu dijernihkan atau diubah kecepatannya disiapkan dulu ke file sementara. */
async function source(o: { file: string; clip: Timed; enhance: Enhance; loop?: boolean; tmp: () => string; signal?: AbortSignal }): Promise<Source> {
  const { clip, enhance } = o, len = clip.out - clip.in, paced = clip.speedCurve.length > 0 || Math.abs(clip.speed - 1) > 1e-4;
  const read = (from: number, d: number) => [...(o.loop ? ['-stream_loop', '-1'] : []), '-ss', n(from), '-t', n(d), '-i', o.file];
  if (!paced && enhance === 'none') return { args: read(clip.in, len), chain: 'asetpts=PTS-STARTPTS' };
  const pre = enhance === 'none' || o.loop ? 0 : Math.min(WARMUP, clip.in), outFile = o.tmp();
  await pcmFile({
    args: [...read(clip.in - pre, len + pre), ...(enhance === 'none' ? [] : ['-af', BEFORE[enhance]])], outFile, signal: o.signal,
    stages: (write) => {
      let next: Stage = { push: write, end: () => {} };
      if (paced) next = new Stretcher(clip, next.push);
      if (enhance === 'none') return next;
      const after = next;
      let skip = Math.round(pre * RATE) * 2;
      const clean = new Denoiser(DENOISE[enhance], (pcm) => { const cut = Math.min(skip, pcm.length); skip -= cut; if (cut < pcm.length) after.push(pcm.subarray(cut)); });
      return { push: (pcm) => clean.push(pcm), end: () => { clean.end(); after.end(); } };
    },
  });
  return { args: ['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', outFile], chain: ['asetpts=PTS-STARTPTS', enhance !== 'none' && AFTER[enhance]].filter(Boolean).join(',') };
}

export interface Loudness { /** LUFS terintegrasi */ lufs: number; /** puncak sebenarnya, dBTP */ peak: number }
/** Jalankan FFmpeg dengan ebur128 di ujungnya dan baca ringkasannya. */
async function meter(args: string[], signal?: AbortSignal): Promise<Loudness> {
  const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-nostats', '-v', 'info', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const kill = () => p.kill();
  signal?.addEventListener('abort', kill, { once: true });
  process.once('exit', kill);
  let log = '';
  p.stderr.on('data', (d: Buffer) => (log = (log + d).slice(-8000)));
  const code = await new Promise<number | null>((res, rej) => { p.on('error', rej); p.on('close', res); });
  signal?.removeEventListener('abort', kill);
  process.off('exit', kill);
  if (signal?.aborted) throw new FfmpegError('Dibatalkan');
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

/** Perintah pencampur tanpa penyetelan kenyaringan. Hasilnya bisa melewati 0 dB, jadi harus ditulis dengan ruang kepala. */
async function mixGraph(p: Project, duration: number, tmp: (name: string) => string, signal?: AbortSignal): Promise<{ inputs: string[]; filter: string }> {
  const inputs: string[] = [], filters: string[] = [], bed: string[] = [], front: string[] = [];
  let index = 0;
  const next = () => tmp(`${index}.f32`), still = { speed: 1, speedCurve: [] };
  const add = (args: string[], chain: (string | false)[], start: number, ducked: boolean) => {
    const l = `a${index}`, delay = Math.max(0, Math.round(start * RATE));
    inputs.push(...args);
    filters.push(`[${index}:a]${[...chain, `aresample=${RATE}`, 'aformat=sample_fmts=fltp:channel_layouts=stereo', delay > 0 && `adelay=${delay}S:all=1`].filter(Boolean).join(',')}[${l}]`);
    (ducked ? bed : front).push(`[${l}]`);
    index++;
  };
  const edges = (len: number, fin: number, fout: number) => [`afade=t=in:d=${n(fin)}`, `afade=t=out:st=${n(Math.max(0, len - fout))}:d=${n(fout)}`];
  // Gambar dipotong per frame bulat; suara ikut titik yang sama.
  const fps = exactFps(p.canvas.fps), snap = (t: number) => Math.round(t * fps) / fps;

  const layout = layoutClips(p.clips);
  for (const [i, c] of layout.entries()) {
    const m = getMedia(c.clip.mediaId), { clip } = c;
    if (!m.hasAudio || clip.volume <= 0) continue;
    const s = await source({ file: mediaFile(m.id, 'audio.m4a'), clip, enhance: clip.audioEnhance, tmp: next, signal });
    add(s.args, [s.chain, `volume=${n(clip.volume)}`, ...edges(c.duration, Math.max(0.01, c.transition), Math.max(0.01, layout[i + 1]?.transition ?? 0))], snap(c.start), true);
  }
  for (const o of p.overlays) {
    if (o.type !== 'video' || o.volume <= 0 || o.start >= duration) continue;
    const m = getMedia(o.mediaId);
    if (!m.hasAudio || o.in >= m.duration) continue;
    const s = await source({ file: mediaFile(m.id, 'audio.m4a'), clip: { ...still, in: o.in, out: o.in + o.duration * o.speed, speed: o.speed }, enhance: 'none', tmp: next, signal });
    add(s.args, [s.chain, `volume=${n(o.volume)}`, ...edges(o.duration, 0.05, 0.05)], snap(o.start), true);
  }
  for (const a of p.audio) {
    const m = getMedia(a.mediaId);
    if (!m.hasAudio || a.volume <= 0 || a.start >= duration) continue;
    const s = await source({ file: mediaFile(m.id, 'audio.m4a'), clip: { ...still, in: a.in, out: a.in + a.duration }, enhance: a.enhance, loop: a.loop && a.in + a.duration > m.duration, tmp: next, signal });
    add(s.args, [s.chain, `volume=${n(a.volume)}`, a.fadeIn > 0 && `afade=t=in:d=${n(a.fadeIn)}`, a.fadeOut > 0 && `afade=t=out:st=${n(Math.max(0, a.duration - a.fadeOut))}:d=${n(a.fadeOut)}`], a.start, a.kind !== 'voice');
  }

  const silence = (l: string) => filters.push(`anullsrc=r=${RATE}:cl=stereo,aformat=sample_fmts=fltp,atrim=duration=${n(duration)}[${l}]`);
  const sum = (list: string[], out: string, after = '') => filters.push(`${list.join('')}amix=inputs=${list.length}:duration=first:normalize=0${after}[${out}]`);
  const voices = p.audio.filter((a) => a.kind === 'voice');
  silence('base');
  if (bed.length && voices.length && p.ducking.enabled) {
    // Sama dengan duckingGain(): turun-naik linear 0,35 dtk di tepi tiap voice over. Dihitung sekali untuk semua latar.
    const low = 1 - 0.9 * p.ducking.amount, RAMP = 0.35;
    const dip = voices.map((v) => `clip(${n(low)}+${n(1 - low)}*max(${n(v.start)}-t,t-${n(v.start + v.duration)})/${RAMP},${n(low)},1)`).reduce((a, b) => `min(${a},${b})`);
    silence('under');
    sum(['[under]', ...bed], 'bed', `,asetnsamples=512,volume=eval=frame:volume='${dip}'`);
    bed.splice(0, Infinity, '[bed]');
  }
  sum(['[base]', ...bed, ...front], 'mix');
  return { inputs, filter: filters.join(';\n') };
}

/**
 * Buat suara akhir proyek sebagai file AAC yang tinggal disalin ke video. `from` = mulai dari detik itu (ekspor sebagian).
 * Dengan loudness 'youtube' hasilnya -14 LUFS, puncak paling tinggi -1 dBTP.
 */
export async function renderAudio(p: Project, duration: number, o: { from?: number; signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<{ file: string; loudness: Loudness }> {
  const base = join(DIR.render, p.id), made: string[] = [], file = `${base}.audio.m4a`;
  const tmp = (name: string) => { const f = `${base}.${name}`; made.push(f); return f; };
  try {
    // 12 dB ruang kepala: jumlah beberapa suara boleh melewati 0 dB tanpa pecah sebelum limiter.
    const { inputs, filter } = await mixGraph(p, duration, tmp, o.signal), HEAD = 12;
    const script = tmp('mix.txt'), mixed = tmp('mix.flac');
    // Filter lewat file karena panjang perintah Windows dibatasi 32 ribu huruf.
    writeFileSync(script, `${filter};\n[mix]${o.from ? `atrim=start=${n(o.from)},asetpts=PTS-STARTPTS,` : ''}volume=-${HEAD}dB,${METER}[out]`);
    const raw = await meter([...inputs, '-/filter_complex', script, '-map', '[out]', '-c:a', 'flac', '-compression_level', '2', '-sample_fmt', 's32', mixed], o.signal);
    o.onProgress?.(0.6);
    const encode = async (gain: number, ceiling: number): Promise<Loudness> => {
      // Limiter bekerja di 192 kHz supaya puncak di antara sampel ikut tertahan.
      const limit = `aresample=${RATE * 4},alimiter=limit=${n(10 ** (ceiling / 20))}:level=0:attack=5:release=80:latency=1,aresample=${RATE}`;
      return meter(['-i', mixed, '-af', `volume=${n(gain)}dB,${limit},${METER}`, '-c:a', 'aac', '-b:a', '256k', '-ar', String(RATE), '-ac', '2', '-movflags', '+faststart', file], o.signal);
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
    // Hanya berkas sementara yang baru saja dibuat fungsi ini.
    for (const f of made) try { unlinkSync(f); } catch { /* belum sempat dibuat */ }
  }
}
