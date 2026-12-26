/** Ekspor proyek, konversi file, dan cuplikan satu frame. */
import { createHash } from 'node:crypto';
import { existsSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Clip, mediaOf, type Job, type Media, type Overlay, type Project, type Range } from '../shared/project.ts';
import { captionShown, censorsFor } from '../shared/layers.ts';
import { liveOf } from '../shared/route.ts';
import { withoutEmpty } from '../shared/slot.ts';
import { fronts, layoutClips, projectDuration, type PlacedClip } from '../shared/timeline.ts';
import { onFrames } from '../shared/sound.ts';
import { onAir, videoHidden } from '../shared/tracks.ts';
import { ROOT, DIR, DISK_RESERVE, freeBytes, RENDER_VERSION } from './lib/paths.ts';
import { UserError } from './lib/errors.ts';
import { ffmpeg } from './lib/ffmpeg.ts';
import { encoderArgs, type Quality } from './lib/gpu.ts';
import { exactFps, Graph, rational, type OutputMode } from './lib/graph.ts';
import { enqueue } from './lib/jobs.ts';
import { mediaFile, shakeStamp } from './lib/mediadata.ts';
import { analyzeShake, unreadShake } from './lib/shake.ts';
import { findMedia, getMedia, getProject } from './lib/store.ts';
import { audioTracksOf } from './media.ts';
import { markSpherical } from './lib/spherical.ts';
import { renderAudio } from './lib/audio.ts';

interface Piece { from: number; count: number; a: PlacedClip | null; b: PlacedClip; /** frame sejak titik nol isi klip a dan b; pecahan pada klip sambungan */ aFirst: number; bFirst: number; /** arah depan a dan b pada hasil 360 */ front: [number, number]; /** hanya sebagian yang dipakai: frame yang dilewati dan yang diambil */ part?: [number, number] }

/**
 * Potong timeline menjadi badan klip dan transisi, dalam frame bulat. Badan klip yang panjang dibagi per 20 detik:
 * mengubah satu teks hanya merender ulang bagiannya, dan ekspor yang terputus melanjutkan dari potongan terakhir.
 */
export function pieces(project: Project): { list: Piece[]; frames: number } {
  const fps = exactFps(project.canvas.fps), list: Piece[] = [], layout = onFrames(layoutClips(project.clips), project.canvas.fps), yaw = fronts(project.clips);
  const s = layout.map((p) => p.first), e = layout.map((p) => p.last), since = (k: number, f: number) => +(f - layout[k]!.origin * fps).toFixed(4);
  const small = [...new Set(project.overlays.flatMap((o) => (o.type === 'video' ? [Math.round(o.start * fps), Math.ceil((o.start + o.duration) * fps - 1e-6)] : [])))].sort((x, y) => x - y);
  layout.forEach((p, k) => {
    const front: Piece['front'] = [yaw.get(layout[k - 1]?.clip.id ?? '') ?? 0, yaw.get(p.clip.id)!];
    const prev = layout[k - 1], lap = prev ? Math.max(0, e[k - 1]! - s[k]!) : 0;
    if (prev && lap > 0) list.push({ from: s[k]!, count: lap, a: prev, b: p, aFirst: since(k - 1, s[k]!), bFirst: since(k, s[k]!), front });
    const from = s[k]! + lap, to = k + 1 < layout.length ? Math.max(from, Math.min(s[k + 1]!, e[k]!)) : e[k]!;
    // Pengurang bintik melihat frame sebelumnya, jadi klip itu dibiarkan utuh supaya tidak berkedip di sambungan.
    const step = p.clip.denoise > 0 ? Infinity : Math.round(20 * fps);
    // Setiap video kecil membuka rekamannya sendiri di GPU. Dipotong di awal dan akhirnya, hanya yang sedang tampil yang dibuka; tanpa ini hasil 8K bisa kehabisan memori.
    const cuts = p.clip.denoise > 0 ? [] : small.filter((f) => f > from && f < to);
    for (const [i, f0] of [from, ...cuts].entries()) {
      const end = cuts[i] ?? to;
      for (let f = f0; f < end; f += step) list.push({ from: f, count: Math.min(step, end - f), a: null, b: p, aFirst: 0, bFirst: since(k, f), front });
    }
  });
  return { list, frames: e.at(-1) ?? 0 };
}

/** Denoise melihat beberapa frame sebelumnya, jadi potongan yang mulai di tengah klip dirender sedikit lebih awal. */
const DENOISE_LEAD = 12;
/**
 * Hanya potongan di dalam frame f0..f1. Potongan yang utuh di dalamnya tidak berubah, sehingga hasil render ekspor penuh
 * dipakai ulang (dan sebaliknya); yang terpotong di tepinya dirender sependek mungkin.
 */
export function partOf(list: readonly Piece[], f0: number, f1: number): Piece[] {
  return list.flatMap((x): Piece[] => {
    const a = Math.max(x.from, f0), b = Math.min(x.from + x.count, f1), skip = a - x.from;
    if (b <= a) return [];
    if (!skip && b === x.from + x.count) return [x];
    // Transisi bergantung pada panjang utuhnya: dirender penuh, lalu diambil bagiannya.
    if (x.a) return [{ ...x, part: [skip, b - a] }];
    const lead = x.b.clip.denoise > 0 ? Math.min(skip, DENOISE_LEAD) : 0;
    return [{ ...x, from: a - lead, count: b - a + lead, bFirst: +(x.bFirst + skip - lead).toFixed(4), ...(lead ? { part: [lead, b - a] as [number, number] } : {}) }];
  });
}
const kept = (x: Piece) => x.part?.[1] ?? x.count;

function readyMedia(id: string): Media {
  const m = getMedia(id);
  if (m.status !== 'ready') throw new UserError(`Media "${m.name}" ${m.status === 'error' ? 'gagal diproses' : 'masih diproses, tunggu sebentar'}`, 409);
  if (!existsSync(m.path)) throw new UserError(`File asli "${m.name}" tidak ada lagi di ${m.path}. Kembalikan filenya ke lokasi itu.`, 409);
  return m;
}
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
interface Target { width: number; height: number; mode: OutputMode; draft?: boolean; /** hasil 10-bit */ deep?: boolean }

async function pieceGraph(project: Project, x: Piece, t: Target): Promise<{ g: Graph; out: string }> {
  const g = await Graph.create(t.width, t.height, project.canvas.fps, x.count, t.deep);
  const hidden = videoHidden(project), b = hidden ? await g.blank(project) : await g.clip(project, x.b.clip, readyMedia(x.b.clip.mediaId), x.bFirst, { ...t, front: x.front[1] });
  let out = b;
  if (x.a && !hidden) {
    const a = await g.clip(project, x.a.clip, readyMedia(x.a.clip.mediaId), x.aFirst, { ...t, front: x.front[0] });
    out = g.transition(a, b, x.b.clip.transition.type, t.mode === '360');
  }
  out = await g.overlays(out, project, x.from / g.fps, t);
  if (x.part) { const l = g.label('part'); g.add(`[${out}]trim=start_frame=${x.part[0]}:end_frame=${x.part[0] + x.part[1]},setpts=PTS-STARTPTS[${l}]`); out = l; }
  return { g, out };
}

/** Bagian proyek yang memengaruhi gambar potongan ini. */
/** Jejak yang diikuti overlay, dan bagian mana dari jejak itu yang dilewati potongan ini. */
function liveKey(project: Project, o: Overlay, t0: number, t1: number): unknown {
  const live = liveOf(project, o, findMedia);
  return live && [live.route, live.clocked, live.at(t0 - o.start).sec, live.at((t0 + t1) / 2 - o.start).sec, live.at(t1 - o.start).sec, live.at(t0 - o.start).km, live.at(t1 - o.start).km];
}
function pieceKey(project: Project, x: Piece, t: Target, extra: unknown): string {
  const fps = exactFps(project.canvas.fps), t0 = x.from / fps, t1 = t0 + x.count / fps;
  const log = (id: string) => { const m = getMedia(id); return m.log ? [m.log, !!m.wide] : 0; };
  // Yang hanya mengubah suara tidak boleh membuat gambarnya dirender ulang.
  const look = (p: PlacedClip | null) => p && !videoHidden(project) && (({ name: _n, note: _o, volume: _v, audioEnhance: _e, volumeKeys: _k, slot: _s, audioFx: _f, audioMix: _m, audioCut: _c, audioFrom: _r, take: _t, ...c }) => ({ ...c, transition: 0, src: statSync(getMedia(c.mediaId).path).mtimeMs, prep: getMedia(c.mediaId).createdAt, log: log(c.mediaId), group: project.groups.find((g) => g.id === c.group) ?? 0, shake: c.steady.mode === 'off' ? 0 : shakeStamp(c.mediaId) }))(p.clip);
  return createHash('sha1').update(JSON.stringify([RENDER_VERSION, project.canvas, project.master, t, t.mode === '360' ? x.front : 0, x.count, x.aFirst, x.bFirst, look(x.a), look(x.b), x.a ? x.b.clip.transition.type : 0,
    project.overlays.filter((o) => o.start < t1 && o.start + o.duration > t0).map((o) => ({ ...o, start: +(o.start - t0).toFixed(4), volume: 0, lane: 0, group: 0, groupName: 0,
      // Bilah kemajuan mengikuti seluruh video, jadi letak potongannya di timeline ikut menentukan gambarnya.
      ...(o.type === 'shape' && o.of === 'project' && (o.shape === 'progress' || o.shape === 'ring') && { whole: [+t0.toFixed(4), +projectDuration(project).toFixed(4)] }), ...(((o.type === 'text' || o.type === 'shape') && o.route) && { live: liveKey(project, o, t0, t1) }), ...(o.type === 'video' ? { audioEnhance: 0, volumeKeys: 0, audioFx: 0, audioMix: 0 } : {}), hidden: o.type === 'video' ? [censorsFor(project.clips, o.mediaId), log(o.mediaId)] : 0, shake: o.type === 'video' && o.steady.mode !== 'off' ? shakeStamp(o.mediaId) : 0 })),
    { ...project.captions, second: 0, show: 0, items: project.captions.visible ? project.captions.items.filter((c) => c.start < t1 && c.end > t0).map((x) => captionShown(project.captions, x)).map(({ item: c, below }) => [c.text, below, +(c.start - t0).toFixed(4), +(c.end - t0).toFixed(4), c.wordStarts?.map((w) => +(w - t0).toFixed(4))]) : [] }, extra, ...(x.part ?? [])])).digest('hex').slice(0, 24);
}

const slug = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'video';
const stamp = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
export const exportInfo = (file: string) => { const path = join(DIR.exports, basename(file)), s = statSync(path); return { file: basename(file), path, url: `/api/exports/${encodeURIComponent(basename(file))}`, size: s.size, createdAt: s.birthtime.toISOString() }; };

function requireDisk(bytes: number): void {
  const free = freeBytes(), gb = (n: number) => (n / 1e9).toFixed(1).replace('.', ',');
  if (free - bytes < DISK_RESERVE) throw new UserError(`Ruang disk tidak cukup: butuh sekitar ${gb(bytes)} GB, tersisa ${gb(free)} GB (aplikasi selalu menyisakan ${gb(DISK_RESERVE)} GB).`, 507);
}

/** range = hanya bagian timeline itu yang diekspor, gambar dan suaranya. */
export function exportProject(id: string, o: { quality: Quality; mode: OutputMode; scale: number; width?: number; range?: Range; deep?: boolean }): Job {
  const { project: full, skipped, at } = withoutEmpty(getProject(id).project, findMedia), project = onAir(structuredClone(full));
  if (!project.clips.length) throw new UserError(skipped.length ? 'Semua bagian masih kosong. Isi minimal satu bagian dengan rekaman dulu, lalu ekspor lagi.' : 'Proyek belum punya klip. Tambahkan minimal satu klip ke timeline.');
  if (o.range && skipped.length) o = { ...o, range: { from: at(o.range.from), to: at(o.range.to) } };
  for (const c of project.clips) { readyMedia(c.mediaId); if (c.audioFrom) readyMedia(c.audioFrom.mediaId); }
  for (const a of [...project.audio, ...project.overlays.flatMap((o) => { const mediaId = mediaOf(o); return mediaId ? [{ mediaId }] : []; })]) readyMedia(a.mediaId);
  const t: Target = o.mode === '360' ? { width: o.width ?? 3840, height: (o.width ?? 3840) / 2, mode: '360' } : { width: even(project.canvas.width * o.scale), height: even(project.canvas.height * o.scale), mode: 'flat' };
  if (o.deep) t.deep = true;
  if (Math.max(t.width, t.height) > 8192) throw new UserError('Resolusi hasil melebihi 8192 piksel; kecilkan skala.');
  if (o.mode === '360' && !project.clips.some((c) => getMedia(c.mediaId).is360)) throw new UserError('Mode 360 butuh minimal satu klip 360.');
  const all = pieces(project), fps = exactFps(project.canvas.fps), first = o.range ? Math.max(0, Math.round(o.range.from * fps)) : 0, last = o.range ? Math.min(all.frames, Math.round(o.range.to * fps)) : all.frames;
  if (last <= first) throw new UserError(`Bagian yang dipilih kosong. Videonya sepanjang ${(all.frames / fps).toFixed(1).replace('.', ',')} detik; pilih titik masuk dan keluar di dalamnya.`);
  const whole = !first && last === all.frames, list = whole ? all.list : partOf(all.list, first, last), frames = last - first;
  const bpp = { high: 0.24, medium: 0.12, small: 0.06 }[o.quality];
  requireDisk((t.width * t.height * bpp * frames * 2) / 8);

  return enqueue('export', project.name, { projectId: id }, async ({ signal, progress }) => {
    const encode = [...await encoderArgs(t.width, t.height, o.quality, fps, t.deep), '-an', '-video_track_timescale', '90000'];
    // Penghalus yang dinyalakan lewat API bisa jadi belum punya data; tanpa ini hasilnya diam-diam tetap bergoyang.
    for (const m of unreadShake(project)) await analyzeShake(m, (p) => progress(0, `Membaca goyangan ${m.name} (${Math.round(p * 100)}%)`), signal);
    const files: string[] = [];
    let done = 0;
    for (const x of list) {
      const file = join(DIR.render, `${pieceKey(project, x, t, encode)}.mp4`);
      if (!existsSync(file)) {
        const { g, out } = await pieceGraph(project, x, t), { args, input, pipes } = g.build(out, [...encode, `${file}.part.mp4`]);
        await ffmpeg({
          args, input, pipes, signal, cwd: ROOT,
          onProgress: (sec) => progress((0.95 * (done + sec * fps)) / frames, `Merender scene ${x.b.index + 1} dari ${project.clips.length}`),
        });
        renameSync(`${file}.part.mp4`, file);
      }
      files.push(file);
      done += kept(x);
      progress((0.95 * done) / frames);
    }
    progress(0.95, 'Menggabungkan video dan suara');
    const listFile = join(DIR.render, `${project.id}.concat.txt`);
    writeFileSync(listFile, files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const name = `${slug(project.name)}_${o.mode === '360' ? '360_' : ''}${whole ? '' : 'bagian_'}${stamp()}.mp4`, target = join(DIR.exports, name);
    // Jalur suara kedua pada rekaman yang diimpor dengan versi lama baru disiapkan saat dibutuhkan.
    for (const x of [...project.clips, ...project.audio, ...project.overlays.filter((v) => v.type === 'video')]) if (x.audioMix.length > 1) await audioTracksOf(getMedia(x.mediaId));
    const sound = await renderAudio(project, last / fps, { signal, from: first / fps, onProgress: (v) => progress(0.95 + 0.04 * v) });
    await ffmpeg({
      signal, args: ['-f', 'concat', '-safe', '0', '-i', listFile, '-i', sound.file, '-map', '0:v', '-map', '1:a', '-c', 'copy',
        ...(t.width > 4096 || t.deep ? ['-tag:v', 'hvc1'] : []), '-t', (frames / fps).toFixed(6), ...(o.mode === '360' ? [] : ['-movflags', '+faststart']), `${target}.part.mp4`],
    });
    if (o.mode === '360') await markSpherical(`${target}.part.mp4`);
    renameSync(`${target}.part.mp4`, target);
    return { output: exportInfo(name), result: { loudness: sound.loudness, ...(skipped.length && { skipped: skipped.map((c) => c.name) }) } };
  });
}

export const FORMATS = {
  'mp4-360-4k': { label: 'MP4 360 4K', width: 3840, height: 1920, pano: true, ext: 'mp4', bpf: 0.2 },
  'mp4-360-8k': { label: 'MP4 360 8K', width: 7680, height: 3840, pano: true, ext: 'mp4', bpf: 0.12 },
  'mov-prores-360': { label: 'ProRes 360 4K', width: 3840, height: 1920, pano: true, ext: 'mov', bpf: 2.6 },
  'mp4-flat-1080': { label: 'MP4 biasa 1080p', width: 1920, height: 1080, pano: false, ext: 'mp4', bpf: 0.25 },
} as const;
export type Format = keyof typeof FORMATS;

export function convertMedia(mediaId: string, format: Format, stabilization: Clip['stabilization']): Job {
  const m = readyMedia(mediaId), f = FORMATS[format];
  if (m.kind === 'audio' || m.kind === 'image') throw new UserError('Konversi hanya untuk video.');
  if (f.pano && !m.is360) throw new UserError('Format 360 hanya untuk video 360.');
  const fps = exactFps(m.fps);
  requireDisk((f.width * f.height * f.bpf * m.frames) / 8);
  const base = `${slug(m.name.replace(/\.[^.]+$/, ''))}_${format}_${stamp()}`;
  return enqueue('convert', `${m.name} → ${f.label}`, { mediaId }, async ({ signal, progress }) => {
    const clip = Clip.parse({ id: 'c', mediaId, in: 0, out: m.duration, stabilization, fit: 'contain' });
    const g = await Graph.create(f.width, f.height, m.fps, m.frames);
    const out = await g.clip({ canvas: { width: f.width, height: f.height, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, m, 0, { mode: f.pano ? '360' : 'flat' });
    const audio = m.hasAudio ? g.input('-i', mediaFile(m.id, 'audio.m4a')) : -1;
    const video = f.ext === 'mov' ? ['-c:v', 'prores_aw', '-profile:v', '2', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le', '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709'] : await encoderArgs(f.width, f.height, 'high', fps);
    const target = join(DIR.exports, `${base}.${f.ext}`), part = join(DIR.exports, `${base}.part.${f.ext}`);
    const sound = audio < 0 ? [] : ['-map', `${audio}:a`, ...(f.ext === 'mov' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'copy'])];
    const { args, input } = g.build(out, [...video, ...sound, ...(f.pano ? [] : ['-movflags', '+faststart']), part]);
    await ffmpeg({ args, input, signal, cwd: ROOT, onProgress: (sec) => progress((sec * fps) / m.frames, 'Mengonversi') });
    if (f.pano) await markSpherical(part);
    renameSync(part, target);
    return { output: exportInfo(`${base}.${f.ext}`) };
  });
}

// ---------- cuplikan gambar ----------
let active = 0;
const waiting: (() => void)[] = [];
/** Maksimal dua cuplikan sekaligus supaya VRAM/RAM aman saat AI agent meminta banyak gambar. */
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}
async function grab(g: Graph, out: string, q = 3): Promise<Buffer> {
  const chunks: Buffer[] = [], { args, input, pipes } = g.jpeg(out, q);
  await ffmpeg({ args, input, pipes, cwd: ROOT, onStdout: (c) => chunks.push(c) });
  if (!chunks.length) throw new UserError('Frame tidak bisa dirender pada waktu itu');
  return Buffer.concat(chunks);
}
export interface FrameView { t: number; yaw: number; pitch: number; roll: number; fov: number; lens: number; stab: Clip['stabilization']; w: number; h: number; equirect: boolean; steady?: Clip['steady']; optics?: Clip['optics'] }
export const mediaFrame = (id: string, v: FrameView, best = false) => limited(async () => {
  const m = readyMedia(id);
  if (m.kind === 'audio') throw new UserError('Media audio tidak punya gambar');
  const t = Math.min(v.t, Math.max(0, m.duration - 1.5 / (m.fps || 30)));
  const clip = Clip.parse({ id: 'f', mediaId: id, in: t, out: t + 1, stabilization: v.stab, fit: 'contain', ...(v.steady && { steady: v.steady }), ...(v.optics && { optics: v.optics }), camera: [{ t: 0, yaw: v.yaw, pitch: v.pitch, roll: v.roll, fov: v.fov, lens: v.lens }] });
  const g = await Graph.create(v.w, v.h, 30, 1);
  const out = await g.clip({ canvas: { width: v.w, height: v.h, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, m, 0, { mode: v.equirect ? '360' : 'flat', draft: !best && (v.equirect ? v.w <= 2048 : v.w <= 640) });
  return grab(g, out, best ? 2 : 3);
});
/** Satu frame hasil akhir. mode '360' = panorama penuh persis seperti yang diunggah ke YouTube 360. */
export const projectFrame = (id: string, t: number, w: number, mode: 'flat' | '360' = 'flat') => limited(async () => {
  const project = onAir(getProject(id).project), fps = exactFps(project.canvas.fps), { list, frames } = pieces(project);
  for (const m of unreadShake(project)) await analyzeShake(m);
  const k = Math.min(1, w / project.canvas.width);
  const target: Target = mode === '360' ? { width: even(w), height: even(w / 2), mode, draft: w <= 1000 } : { width: even(project.canvas.width * k), height: even(project.canvas.height * k), mode: 'flat', draft: Math.max(project.canvas.width, project.canvas.height) * k <= 1000 };
  if (!list.length) {
    const g = await Graph.create(target.width, target.height, project.canvas.fps, 1);
    return grab(g, await g.overlays(await g.blank(project), project, t, target));
  }
  const f = Math.max(0, Math.min(frames - 1, Math.floor(t * fps + 1e-6))), x = list.find((p) => f >= p.from && f < p.from + p.count) ?? list.at(-1)!;
  if (!x.a) {
    const { g, out } = await pieceGraph(project, { ...x, from: f, count: 1, bFirst: x.bFirst + f - x.from }, target);
    return grab(g, out);
  }
  // Di tengah transisi: render transisinya sampai frame ini, ambil frame terakhir.
  const { g, out } = await pieceGraph(project, x, target), l = g.label('pick');
  g.add(`[${out}]select='eq(n,${f - x.from})'[${l}]`);
  return grab(g, l);
});
/**
 * Satu klip saja, memenuhi bingkai, tanpa teks dan warna seluruh video. `at` = bagian klip 0..1; `bare` = tanpa koreksi warnanya sendiri
 * (rekaman log dan LUT tetap diubah dulu), untuk diukur saat menyamakan warna.
 */
export const clipFrame = (id: string, clipId: string, o: { at?: number; w: number; bare?: boolean }) => limited(async () => {
  const { project } = getProject(id), clip = project.clips.find((c) => c.id === clipId);
  if (!clip) throw new UserError(`Klip "${clipId}" tidak ada di proyek ini`, 404);
  const plain = Clip.parse({ id: 'x', mediaId: clip.mediaId, in: 0, out: 1 }), src = clip.in + (clip.out - clip.in) * (o.at ?? 0.5);
  const shot: Clip = { ...clip, in: src, out: Math.max(src + 0.1, clip.out), speed: 1, speedCurve: [], scale: 1, x: 0, y: 0, radius: 0, fit: 'cover', denoise: 0, motionBlur: 0, fx: plain.fx, group: null, ...(o.bare ? { grade: plain.grade, color: { ...plain.color, lut: clip.color.lut }, masks: [] } : {}) };
  const w = even(o.w), h = even((o.w * project.canvas.height) / project.canvas.width), g = await Graph.create(w, h, 30, 1);
  return grab(g, await g.clip({ canvas: { ...project.canvas, background: { type: 'color', color: '#000000' } } }, shot, readyMedia(clip.mediaId), 0, { mode: 'flat', draft: true }), 2);
});
/** Simpan pandangan sekarang sebagai foto kualitas penuh. */
export async function savePhoto(id: string, v: FrameView): Promise<ReturnType<typeof exportInfo>> {
  const name = `${slug(getMedia(id).name.replace(/\.[^.]+$/, ''))}_foto_${stamp()}.jpg`;
  writeFileSync(join(DIR.exports, name), await mediaFrame(id, v, true));
  return exportInfo(name);
}
/** Satu frame menjadi gambar diam di media. Rekaman 360 menjadi panorama utuh, jadi masih bisa dilihat ke segala arah. */
export async function freezeFrame(id: string, t: number, stab: Clip['stabilization'], look: Partial<Pick<Clip, 'steady' | 'optics'>> = {}): Promise<string> {
  const m = readyMedia(id), w = m.is360 ? Math.min(7680, m.kind === 'insv' ? 7680 : m.width) : m.width, h = m.is360 ? w / 2 : m.height;
  if (look.steady && look.steady.mode !== 'off' && m.kind === 'video' && !m.is360 && !shakeStamp(id)) await analyzeShake(m);
  const file = join(DIR.uploads, `${slug(m.name.replace(/\.[^.]+$/, ''))}_beku_${t.toFixed(2).replace('.', '-')}_${stamp()}.jpg`);
  writeFileSync(file, await mediaFrame(id, { t, yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0, stab, w: even(w), h: even(h), equirect: m.is360, ...look }, true));
  return file;
}
export { rational };
