/** Ekspor proyek, konversi file, dan cuplikan satu frame. */
import { createHash } from 'node:crypto';
import { existsSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Clip, mediaOf, type Job, type Media, type Overlay, type Project, type Range } from '../shared/project.ts';
import { captionShown, censorsFor } from '../shared/layers.ts';
import { liveOf } from '../shared/route.ts';
import { withoutEmpty } from '../shared/slot.ts';
import { fronts, layoutClips, projectDuration, type PlacedClip } from '../shared/timeline.ts';
import { mediaIds } from '../shared/replace.ts';
import { onFrames } from '../shared/sound.ts';
import { onAir, videoHidden } from '../shared/tracks.ts';
import { ROOT, DIR, DISK_RESERVE, freeBytes, RENDER_VERSION } from './lib/paths.ts';
import { UserError } from './lib/errors.ts';
import { ffmpeg } from './lib/ffmpeg.ts';
import { encoderArgs } from './lib/gpu.ts';
import { exactFps, Graph, rational, type OutputMode } from './lib/graph.ts';
import { enqueue } from './lib/jobs.ts';
import { mediaFile, shakeStamp } from './lib/mediadata.ts';
import { analyzeShake, unreadShake } from './lib/shake.ts';
import { findMedia, getMedia, getProject } from './lib/store.ts';
import { markSpherical } from './lib/spherical.ts';

export interface Piece { from: number; count: number; a: PlacedClip | null; b: PlacedClip; /** frame sejak titik nol isi klip a dan b; pecahan pada klip sambungan */ aFirst: number; bFirst: number; /** arah depan a dan b pada hasil 360 */ front: [number, number]; /** hanya sebagian yang dipakai: frame yang dilewati dan yang diambil */ part?: [number, number] }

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
export const kept = (x: Piece) => x.part?.[1] ?? x.count;

export function readyMedia(id: string): Media {
  const m = getMedia(id);
  if (m.status !== 'ready') throw new UserError(`Media "${m.name}" ${m.status === 'error' ? 'gagal diproses' : 'masih diproses, tunggu sebentar'}`, 409);
  if (!existsSync(m.path)) throw new UserError(`File asli "${m.name}" tidak ada lagi di ${m.path}. Buka panel Media, tekan "Cari filenya", lalu tunjukkan tempat barunya.`, 409);
  return m;
}
/** Semua file yang hilang disebut sekaligus, supaya tidak ketahuan satu per satu. */
export function assertFiles(project: Project): void {
  const gone = mediaIds(project).flatMap((id) => { const m = findMedia(id); return m && !existsSync(m.path) ? [m.name] : []; });
  if (gone.length > 1) throw new UserError(`${gone.length} rekaman di proyek ini tidak ditemukan: ${gone.slice(0, 4).join(', ')}${gone.length > 4 ? `, dan ${gone.length - 4} lainnya` : ''}. Buka panel Media, tekan "Cari filenya", lalu ekspor lagi.`, 409);
  for (const id of mediaIds(project)) { const m = findMedia(id); if (m && !existsSync(m.path)) readyMedia(id); }
}
export const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
export interface Target { width: number; height: number; mode: OutputMode; draft?: boolean; /** hasil 10-bit */ deep?: boolean }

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
  /** Berubah bila file aslinya diganti di alamat yang sama, atau medianya disiapkan ulang. */
  const fresh = (id: string) => { const m = findMedia(id); return m && [statSync(m.path).mtimeMs, m.createdAt]; }, bg = project.canvas.background;
  // Yang menempel pada pemandangan mengikuti kamera klipnya, walau gambar klipnya sendiri disembunyikan.
  const unseen = videoHidden(project) && !project.overlays.some((o) => o.anchor);
  // Yang hanya mengubah suara tidak boleh membuat gambarnya dirender ulang.
  const look = (p: PlacedClip | null) => p && !unseen && (({ name: _n, note: _o, volume: _v, audioEnhance: _e, volumeKeys: _k, slot: _s, audioFx: _f, audioMix: _m, audioCut: _c, audioFrom: _r, take: _t, ...c }) => ({ ...c, transition: 0, src: statSync(getMedia(c.mediaId).path).mtimeMs, prep: getMedia(c.mediaId).createdAt, log: log(c.mediaId), group: project.groups.find((g) => g.id === c.group) ?? 0, shake: c.steady.mode === 'off' ? 0 : shakeStamp(c.mediaId), behind: c.matte?.background?.type === 'image' ? fresh(c.matte.background.mediaId) : 0 }))(p.clip);
  return createHash('sha1').update(JSON.stringify([RENDER_VERSION, project.canvas, bg.type === 'image' ? fresh(bg.mediaId) : 0, project.master, t, t.mode === '360' ? x.front : 0, x.count, x.aFirst, x.bFirst, look(x.a), look(x.b), x.a ? x.b.clip.transition.type : 0,
    project.overlays.filter((o) => o.start < t1 && o.start + o.duration > t0).map((o) => ({ ...o, start: +(o.start - t0).toFixed(4), volume: 0, lane: 0, group: 0, groupName: 0, ...((o.type === 'image' || o.type === 'video') && { src: fresh(o.mediaId) }),
      // Bilah kemajuan mengikuti seluruh video, jadi letak potongannya di timeline ikut menentukan gambarnya.
      ...(o.type === 'shape' && o.of === 'project' && (o.shape === 'progress' || o.shape === 'ring') && { whole: [+t0.toFixed(4), +projectDuration(project).toFixed(4)] }), ...(((o.type === 'text' || o.type === 'shape') && o.route) && { live: liveKey(project, o, t0, t1) }), ...(o.type === 'video' ? { audioEnhance: 0, volumeKeys: 0, audioFx: 0, audioMix: 0 } : {}), hidden: o.type === 'video' ? [censorsFor(project.clips, o.mediaId), log(o.mediaId)] : 0, shake: o.type === 'video' && o.steady.mode !== 'off' ? shakeStamp(o.mediaId) : 0 })),
    { ...project.captions, second: 0, show: 0, items: project.captions.visible ? project.captions.items.filter((c) => c.start < t1 && c.end > t0).map((x) => captionShown(project.captions, x)).map(({ item: c, below }) => [c.text, below, +(c.start - t0).toFixed(4), +(c.end - t0).toFixed(4), c.wordStarts?.map((w) => +(w - t0).toFixed(4))]) : [] }, extra, ...(x.part ?? [])])).digest('hex').slice(0, 24);
}

export const slug = (s: string) => s.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'video';
export const stamp = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
/** Nama file yang belum dipakai: dua hasil yang selesai pada detik yang sama tidak boleh saling menimpa. */
export function freeName(folder: string, base: string, ext: string): string {
  for (let i = 1; ; i++) { const name = `${base}${i > 1 ? `-${i}` : ''}.${ext}`; if (!existsSync(join(folder, name))) return name; }
}
export const exportInfo = (file: string) => { const path = join(DIR.exports, basename(file)), s = statSync(path); return { file: basename(file), path, url: `/api/exports/${encodeURIComponent(basename(file))}`, size: s.size, createdAt: s.birthtime.toISOString() }; };

export function requireDisk(bytes: number): void {
  const free = freeBytes(), gb = (n: number) => (n / 1e9).toFixed(1).replace('.', ',');
  if (free - bytes < DISK_RESERVE) throw new UserError(`Ruang disk tidak cukup: butuh sekitar ${gb(bytes)} GB, tersisa ${gb(free)} GB (aplikasi selalu menyisakan ${gb(DISK_RESERVE)} GB).`, 507);
}

/** Render potongan-potongan ke cache dan kembalikan filenya, berurutan. Yang sudah pernah dirender dengan pengaturan sama tidak diulang. */
export async function renderPieces(project: Project, list: readonly Piece[], t: Target, encode: string[], o: { ext?: 'mp4' | 'mov'; signal?: AbortSignal; onProgress?: (frames: number, message?: string) => void } = {}): Promise<string[]> {
  const fps = exactFps(project.canvas.fps), files: string[] = [], ext = o.ext ?? 'mp4';
  let done = 0;
  for (const x of list) {
    const file = pieceFile(project, x, t, encode, ext);
    if (!existsSync(file)) {
      const { g, out } = await pieceGraph(project, x, t), { args, input, pipes } = g.build(out, [...encode, `${file}.part.${ext}`]);
      await ffmpeg({ args, input, pipes, signal: o.signal, cwd: ROOT, onProgress: (sec) => o.onProgress?.(done + Math.min(kept(x), sec * fps), `Merender klip ${x.b.index + 1} dari ${project.clips.length}`) });
      renameSync(`${file}.part.${ext}`, file);
    }
    files.push(file);
    done += kept(x);
    o.onProgress?.(done);
  }
  return files;
}
export const pieceFile = (project: Project, x: Piece, t: Target, encode: string[], ext: 'mp4' | 'mov' = 'mp4') => join(DIR.render, `${pieceKey(project, x, t, encode)}.${ext}`);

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
  return enqueue('convert', `${m.name} → ${f.label}`, { mediaId }, async ({ signal, progress }) => {
    const clip = Clip.parse({ id: 'c', mediaId, in: 0, out: m.duration, stabilization, fit: 'contain' });
    const g = await Graph.create(f.width, f.height, m.fps, m.frames);
    const out = await g.clip({ canvas: { width: f.width, height: f.height, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, m, 0, { mode: f.pano ? '360' : 'flat' });
    const audio = m.hasAudio ? g.input('-i', mediaFile(m.id, 'audio.m4a')) : -1;
    const video = f.ext === 'mov' ? ['-c:v', 'prores_aw', '-profile:v', '2', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le', '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709'] : await encoderArgs(f.width, f.height, 'high', fps);
    const name = freeName(DIR.exports, `${slug(m.name.replace(/\.[^.]+$/, ''))}_${format}_${stamp()}`, f.ext), target = join(DIR.exports, name), part = `${target}.part.${f.ext}`;
    const sound = audio < 0 ? [] : ['-map', `${audio}:a`, ...(f.ext === 'mov' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'copy'])];
    const { args, input } = g.build(out, [...video, ...sound, ...(f.pano ? [] : ['-movflags', '+faststart']), part]);
    try {
      await ffmpeg({ args, input, signal, cwd: ROOT, onProgress: (sec) => progress((sec * fps) / m.frames, 'Mengonversi') });
      if (f.pano) await markSpherical(part);
      renameSync(part, target);
    } finally { rmSync(part, { force: true }); }
    return { output: exportInfo(name) };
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
async function grab(g: Graph, out: string, q: number | 'png' = 3): Promise<Buffer> {
  const chunks: Buffer[] = [], { args, input, pipes } = q === 'png' ? g.png(out) : g.jpeg(out, q);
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
export const projectFrame = (id: string, t: number, w: number, mode: 'flat' | '360' = 'flat', best?: 'png' | 'jpg') => limited(async () => {
  const project = onAir(getProject(id).project), q = best === 'png' ? 'png' as const : best ? 2 : 3, fps = exactFps(project.canvas.fps), { list, frames } = pieces(project);
  for (const m of unreadShake(project)) await analyzeShake(m);
  const k = best ? w / project.canvas.width : Math.min(1, w / project.canvas.width);
  const target: Target = mode === '360' ? { width: even(w), height: even(w / 2), mode, draft: !best && w <= 1000 } : { width: even(project.canvas.width * k), height: even(project.canvas.height * k), mode: 'flat', draft: !best && Math.max(project.canvas.width, project.canvas.height) * k <= 1000 };
  if (!list.length) {
    const g = await Graph.create(target.width, target.height, project.canvas.fps, 1);
    return grab(g, await g.overlays(await g.blank(project), project, t, target), q);
  }
  const f = Math.max(0, Math.min(frames - 1, Math.floor(t * fps + 1e-6))), x = list.find((p) => f >= p.from && f < p.from + p.count) ?? list.at(-1)!;
  if (!x.a) {
    const { g, out } = await pieceGraph(project, { ...x, from: f, count: 1, bFirst: x.bFirst + f - x.from }, target);
    return grab(g, out, q);
  }
  // Di tengah transisi: render transisinya sampai frame ini, ambil frame terakhir.
  const { g, out } = await pieceGraph(project, x, target), l = g.label('pick');
  g.add(`[${out}]select='eq(n,${f - x.from})'[${l}]`);
  return grab(g, l, q);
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
  // Namanya dipilih sesudah gambarnya jadi: beberapa foto yang diminta bersamaan tidak boleh memilih nama yang sama.
  const picture = await mediaFrame(id, v, true), name = freeName(DIR.exports, `${slug(getMedia(id).name.replace(/\.[^.]+$/, ''))}_foto_${stamp()}`, 'jpg');
  writeFileSync(join(DIR.exports, name), picture);
  return exportInfo(name);
}
/** Satu frame menjadi gambar diam di media. Rekaman 360 menjadi panorama utuh, jadi masih bisa dilihat ke segala arah. */
export async function freezeFrame(id: string, t: number, stab: Clip['stabilization'], look: Partial<Pick<Clip, 'steady' | 'optics'>> = {}): Promise<string> {
  const m = readyMedia(id), w = m.is360 ? Math.min(7680, m.kind === 'insv' ? 7680 : m.width) : m.width, h = m.is360 ? w / 2 : m.height;
  if (look.steady && look.steady.mode !== 'off' && m.kind === 'video' && !m.is360 && !shakeStamp(id)) await analyzeShake(m);
  const picture = await mediaFrame(id, { t, yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0, stab, w: even(w), h: even(h), equirect: m.is360, ...look }, true);
  const file = join(DIR.uploads, freeName(DIR.uploads, `${slug(m.name.replace(/\.[^.]+$/, ''))}_beku_${t.toFixed(2).replace('.', '-')}_${stamp()}`, 'jpg'));
  writeFileSync(file, picture);
  return file;
}
export { rational };
