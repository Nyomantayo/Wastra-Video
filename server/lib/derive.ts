/**
 * Membuat media turunan dari sepotong rekaman: diputar mundur, atau ditambah gambar antara supaya gerak lambatnya mulus.
 * Dikerjakan per potongan kecil yang masing-masing menjadi file sendiri lalu disambung, jadi memori yang dipakai tidak bergantung pada panjang klip.
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Clip, type Derived, type Job, type Media } from '../../shared/project.ts';
import { audioTracksOf, importFile } from '../media.ts';
import { UserError } from './errors.ts';
import { ffmpeg, ffmpegFrames } from './ffmpeg.ts';
import { encoderArgs } from './gpu.ts';
import { exactFps, Graph, rational } from './graph.ts';
import { enqueue, type JobContext } from './jobs.ts';
import { mediaFile, techOf } from './mediadata.ts';
import { trackFile } from './pcm.ts';
import { DIR, DISK_RESERVE, freeBytes, ROOT } from './paths.ts';
import { rifeReady, rifeRun } from './rife.ts';
import { listMedia } from './store.ts';

/** Memori untuk gambar mentah satu potongan. */
const BUDGET = 400e6;
/** Rekaman di luar potongan klip yang ikut dibuat, supaya ujung klip masih bisa digeser sedikit. */
const HANDLE = 0.5;
export interface DeriveRequest { kind: Derived['kind']; start: number; end: number; factor: number; sound: boolean; /** hanya untuk kind smooth: pakai model AI bila terpasang */ ai: boolean }

const slug = (s: string) => s.replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'video';
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** Turunan yang sudah ada dan mencakup potongan ini. */
export function knownDerived(m: Media, o: DeriveRequest): Media | undefined {
  return listMedia().find((x) => x.derived?.from === m.id && x.derived.kind === o.kind && x.status === 'ready' && existsSync(x.path) && x.derived.start <= o.start + 0.02 && x.derived.end >= o.end - 0.02
    && (o.kind === 'smooth' ? x.derived.factor === o.factor : x.hasAudio === (o.sound && m.hasAudio)));
}

export function deriveMedia(m: Media, o: DeriveRequest): Job {
  const label = o.kind === 'reverse' ? 'Memutar mundur' : 'Menghaluskan gerak lambat';
  if (m.kind === 'audio' || m.kind === 'image') throw new UserError('Hanya video yang bisa diputar mundur atau dihaluskan gerak lambatnya.');
  if (m.status !== 'ready' || !existsSync(m.path)) throw new UserError(`File asli "${m.name}" belum siap atau tidak ada lagi di ${m.path}.`, 409);
  if (o.kind === 'smooth' && m.is360) throw new UserError('Gerak lambat halus belum tersedia untuk rekaman 360, karena sambungan dua lensanya akan ikut bergeser. Rekam dengan 60 gambar per detik atau lebih untuk gerak lambat 360.');
  const fps = exactFps(m.fps), first = Math.max(0, Math.floor((o.start - HANDLE) * fps)), last = Math.min(m.frames - 1, Math.ceil((o.end + HANDLE) * fps) - 1);
  if (last - first < 2) throw new UserError('Potongannya terlalu pendek.');
  const count = last - first + 1, factor = o.kind === 'smooth' ? o.factor : 1;
  // Rekaman dua lensa menjadi panorama utuh; ukuran di atas ini tidak menambah detail.
  const width = m.kind === 'insv' ? 7680 : even(m.width), height = m.is360 ? width / 2 : even(m.height), size = (width * height * 0.24 * count * factor) / 8;
  if (freeBytes() - size * 2.2 < DISK_RESERVE) throw new UserError(`Ruang disk tidak cukup: butuh sekitar ${Math.ceil((size * 2.2) / 1e9)} GB. Pendekkan klipnya atau kosongkan disk.`, 507);
  const derived: Derived = { from: m.id, kind: o.kind, start: first / fps, end: (last + 1) / fps, factor };

  return enqueue('convert', `${label}: ${m.name}`, { mediaId: m.id }, async (ctx) => {
    const known = knownDerived(m, o);
    if (known) return { result: { mediaId: known.id } };
    const work = join(DIR.render, `turunan-${Date.now()}`), out = join(DIR.uploads, `${slug(m.name)}_${o.kind === 'reverse' ? 'mundur' : `halus-x${factor}`}_${derived.start.toFixed(2).replace('.', '-')}_${Date.now().toString(36)}.mp4`);
    mkdirSync(work, { recursive: true });
    try {
      const encode = await master(width, height, fps * factor), files = o.kind === 'reverse' ? await backwards(m, first, count, width, height, encode, work, ctx) : await between(m, first, count, factor, encode, work, o.ai, ctx);
      ctx.progress(0.93, 'Menyambung potongan');
      const list = join(work, 'daftar.txt');
      writeFileSync(list, files.map((f) => `file '${f.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`).join('\n'));
      const sound = o.sound && m.hasAudio || o.kind === 'smooth' && m.hasAudio;
      // Semua jalur suara ikut, supaya pilihan jalur di klipnya (mis. mikrofon dan suara game) tetap berlaku.
      const names = sound ? (await audioTracksOf(m).catch(() => [])).map((x) => x.name) : [], tracks = sound ? Math.max(1, names.length) : 0, each = <T,>(f: (i: number) => T[]) => Array.from({ length: tracks }, (_, i) => f(i)).flat();
      // Suara dibaca seluruhnya oleh areverse, tetapi hanya sepanjang potongan ini (sekitar 11 MB per menit).
      await ffmpeg({ signal: ctx.signal, args: ['-f', 'concat', '-safe', '0', '-i', list, ...each((i) => ['-ss', derived.start.toFixed(6), '-t', (count / fps).toFixed(6), '-i', mediaFile(m.id, trackFile(i))]), '-map', '0:v', '-c:v', 'copy', ...(width > 4096 ? ['-tag:v', 'hvc1'] : []),
        ...each((i) => ['-map', `${i + 1}:a`, `-filter:a:${i}`, `aformat=sample_fmts=s16,apad=whole_dur=${(count / fps).toFixed(6)}${o.kind === 'reverse' ? ',areverse' : ''}`, ...(names[i] ? [`-metadata:s:a:${i}`, `handler_name=${names[i]}`] : [])]), ...(sound ? ['-c:a', 'aac', '-b:a', '224k'] : []), '-movflags', '+faststart', `${out}.part.mp4`] });
      renameSync(`${out}.part.mp4`, out);
      ctx.progress(0.95, 'Menyiapkan preview');
      const made = await importFile(out, { name: `${m.name.replace(/\.[^.]+$/, '')} (${o.kind === 'reverse' ? 'mundur' : 'gerak lambat halus'})`, is360: m.is360, derived, wait: true });
      return { result: { mediaId: made.id } };
    } finally { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); rmSync(`${out}.part.mp4`, { force: true }); }
  });
}

/** Turunan akan dirender sekali lagi saat ekspor, jadi disimpan setingkat lebih baik daripada hasil ekspor. */
async function master(w: number, h: number, fps: number): Promise<string[]> {
  const a = await encoderArgs(w, h, 'high', fps), more = (k: string, f: (v: string) => string) => { const i = a.indexOf(k); if (i >= 0) a[i + 1] = f(a[i + 1]!); };
  for (const k of ['-cq', '-crf', '-qp_i', '-qp_p', '-global_quality', '-q:v']) more(k, (v) => String(Number(v) - 4));
  for (const k of ['-maxrate', '-bufsize']) more(k, (v) => `${parseInt(v) * 2}M`);
  return [...a, '-an', '-video_track_timescale', '90000'];
}

/** Potongan dari belakang ke depan; masing-masing dibalik di memori. Lewat susunan render yang sama dengan ekspor, jadi warna dan rekaman 360 ikut benar. */
async function backwards(m: Media, first: number, count: number, w: number, h: number, encode: string[], work: string, { signal, progress }: JobContext): Promise<string[]> {
  const fps = exactFps(m.fps), step = Math.max(4, Math.min(240, Math.floor(BUDGET / (w * h * 1.5)))), files: string[] = [];
  for (let done = 0; done < count; done += step) {
    const n = Math.min(step, count - done), from = first + count - done - n, file = join(work, `${String(files.length).padStart(5, '0')}.mp4`);
    const g = await Graph.create(w, h, m.fps, n), clip = Clip.parse({ id: 'm', mediaId: m.id, in: (from + 0.01) / fps, out: (from + n) / fps, stabilization: 'off' });
    // Rekaman log tetap disimpan sebagai log: jenisnya ikut diwarisi, jadi mengubahnya nanti berlaku juga untuk versi ini.
    const out = await g.clip({ canvas: { width: w, height: h, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, { ...m, log: undefined }, 0, { mode: m.is360 ? '360' : 'flat' }), back = g.label('mundur');
    // Aliran itu masih berlanjut sesudah frame terakhir potongan, jadi dipotong dulu sebelum dibalik.
    g.add(`[${out}]trim=end_frame=${n},reverse,setpts=N/(${rational(m.fps).join("/")})/TB[${back}]`);
    const { args, input } = g.build(back, [...encode, file]);
    await ffmpeg({ args, input, signal, cwd: ROOT, onProgress: (sec) => progress((0.92 * (done + sec * fps)) / count, 'Memutar mundur') });
    files.push(file);
  }
  return files;
}

/** Frame sumber `from` sepanjang `n`, tegak dan berwarna BT.709, seperti yang dibaca ekspor. */
export function readFrames(m: Media, from: number, n: number): { input: string[]; filter: string } {
  const tech = techOf(m), fps = exactFps(m.fps);
  return {
    input: [...(from > 0 ? ['-noaccurate_seek', '-ss', (from / fps).toFixed(6)] : []), '-an', '-i', m.path],
    filter: `${tech.deinterlace ? `${tech.deinterlace},` : ''}fps=${rational(fps).join('/')}:round=near:start_time=0,trim=end_frame=${n},${tech.shape ? `${tech.shape},` : ''}${tech.colorFix ? `${tech.colorFix},` : ''}scale=out_range=tv:out_color_matrix=bt709,format=yuv420p`,
  };
}

/** Nomor frame (dari `first`) tempat adegan baru mulai. Gambar antara dua adegan tidak boleh dileburkan. */
export async function cutsIn(m: Media, first: number, count: number, signal?: AbortSignal): Promise<number[]> {
  const fps = exactFps(m.fps), w = 96, h = 54, bytes = w * h, cuts: number[] = [];
  let prev: Buffer | null = null, i = 0;
  const change: number[] = [];
  // Tanpa 'passthrough', awal yang setengah frame lebih cepat membuat frame pertama digandakan dan semua nomor potongan meleset satu.
  await ffmpegFrames({ signal, args: [...(first ? ['-ss', ((first - 0.5) / fps).toFixed(6)] : []), '-i', mediaFile(m.id, 'proxy.mp4'), '-an', '-frames:v', String(count), '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], frameBytes: bytes, onFrame: (b) => {
    if (prev) { let d = 0; for (let k = 0; k < bytes; k++) d += Math.abs(b[k]! - prev[k]!); change[i] = d / bytes; }
    prev = Buffer.from(b); i++;
  } });
  for (let k = 1; k < change.length; k++) {
    const near = change.slice(Math.max(1, k - 6), k + 7).filter((_, j) => j !== Math.min(6, k - 1)).sort((a, b) => a - b), usual = near[near.length >> 1] ?? 0;
    if (change[k]! > 14 && change[k]! > 3 * usual + 6) cuts.push(k);
  }
  return cuts;
}

/** Tiap gambar asli diikuti `factor - 1` gambar antara. */
async function between(m: Media, first: number, count: number, factor: number, encode: string[], work: string, ai: boolean, ctx: JobContext): Promise<string[]> {
  const fps = exactFps(m.fps), [rn, rd] = rational(fps), rate = `${rn * factor}/${rd}`, cuts = await cutsIn(m, first, count, ctx.signal), useAi = ai && rifeReady();
  // Satu potongan tidak pernah melewati pergantian adegan; potongan lain meminjam satu frame berikutnya supaya sambungannya tetap mulus.
  const long = useAi ? Math.max(12, Math.min(60, Math.floor(1.2e8 / (m.width * m.height)))) : 24, parts: { from: number; n: number; next: boolean }[] = [];
  for (const [i, a] of [0, ...cuts].entries()) { const end = cuts[i] ?? count; for (let f = a; f < end; f += long) { const n = Math.min(long, end - f); parts.push({ from: f, n, next: f + n < end }); } }
  const files = parts.map((_, i) => join(work, `${String(i).padStart(5, '0')}.mp4`)), done = parts.map(() => 0);
  const say = (i: number, f: number) => { done[i] = f; ctx.progress((0.92 * done.reduce((a, b) => a + b, 0)) / count, 'Membuat gambar antara'); };
  // Satu potongan gagal: yang lain ikut dihentikan, dan semuanya ditunggu berhenti sebelum folder kerjanya dibuang.
  const halt = new AbortController(), signal = AbortSignal.any([ctx.signal, halt.signal]);
  let broken: unknown;
  const one = async (i: number) => {
    const p = parts[i]!, { input, filter } = readFrames(m, first + p.from, p.n + (p.next ? 1 : 0));
    if (useAi) await rifeRun({ input, filter, frames: p.n, next: p.next, factor, rate, encode, file: files[i]!, work: join(work, `ai${i}`), signal, onProgress: (f) => say(i, f * p.n) });
    // Penghitung geraknya tidak mengeluarkan dua gambar terakhir, jadi ujungnya diberi salinan yang kemudian dibuang.
    else await ffmpeg({ signal, args: [...input, '-filter_threads', '1', '-vf', `${filter},tpad=stop=3:stop_mode=clone,minterpolate=fps=${rate}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=none,trim=end_frame=${p.n * factor}`, '-r', rate, ...encode, files[i]!], onProgress: (sec) => say(i, (sec * fps)) });
    say(i, p.n);
  };
  let next = 0;
  // Penghitung gerak FFmpeg hanya memakai satu inti; model AI sudah memenuhi GPU sendirian.
  await Promise.all(Array.from({ length: useAi ? 1 : Math.max(1, Math.min(6, availableParallelism() - 4, Math.floor(1.6e7 / (m.width * m.height)) || 1)) }, async () => { try { while (next < parts.length && !signal.aborted) await one(next++); } catch (e) { broken ??= e; halt.abort(); } }));
  if (broken || signal.aborted) throw broken ?? new Error('Dibatalkan');
  return files;
}
