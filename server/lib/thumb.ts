/** Bahan dan hasil sampul video: gambar bersih, benda yang dihapus, orang yang dipisahkan, dan pilihan gambar terbaik. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import { cameraAt } from '../../shared/camera.ts';
import type { Clip, Matte, Project } from '../../shared/project.ts';
import type { Area } from '../../shared/sheet.ts';
import { isEmptySlot } from '../../shared/slot.ts';
import { drawThumb, THUMB_H, THUMB_W, thumbFonts, thumbNotes, type ThumbCtx, type ThumbDesign, type ThumbHole } from '../../shared/thumb.ts';
import { clipsAt, layoutClips, projectDuration, toSourceTime } from '../../shared/timeline.ts';
import { UserError } from './errors.ts';
import { ffmpeg } from './ffmpeg.ts';
import { useFont } from './fonts.ts';
import { Graph } from './graph.ts';
import { matteStill } from './matte.ts';
import { smoothFill } from './patch-fill.ts';
import { DIR, RENDER_VERSION, ROOT } from './paths.ts';
import { getMedia } from './store.ts';

/** Gambar dasar lebih besar daripada sampulnya supaya tetap tajam saat dipotong. */
const BW = 1920, BH = 1080, MAX_BYTES = 2_000_000;
type View = ThumbDesign['view'];
const dir = () => join(DIR.render, 'img');
export const thumbFile = (name: string) => join(dir(), name);
const nameOf = (key: unknown) => createHash('sha1').update(JSON.stringify([RENDER_VERSION, key])).digest('hex').slice(0, 20);
const save = (file: string, data: Buffer) => { writeFileSync(`${file}.tmp`, data); renameSync(`${file}.tmp`, file); };

/** Klip yang tampil pada waktu t beserta detik sumbernya. */
function shotAt(p: Project, t: number, view: View): { clip: Clip; media: ReturnType<typeof getMedia> } {
  const at = clipsAt(layoutClips(p.clips), t), on = at.mix < 0.5 && at.from ? at.from : at.to;
  if (!on) throw new UserError('Timeline masih kosong. Tambahkan klip dulu sebelum membuat sampul.');
  if (isEmptySlot(on.clip)) throw new UserError(`Bagian “${on.clip.name}” masih kosong. Isi dulu, atau pilih gambar dari bagian lain.`);
  const m = getMedia(on.clip.mediaId);
  if (m.status !== 'ready' || !existsSync(m.path)) throw new UserError(`Media "${m.name}" belum siap atau filenya tidak ada. Periksa panel Media.`, 409);
  const src = Math.max(on.clip.in, Math.min(toSourceTime(on, t), Math.max(0, (m.kind === 'image' ? Infinity : m.duration) - 1.5 / (m.fps || 30))));
  return { media: m, clip: { ...on.clip, in: src, out: src + 1, speed: 1, speedCurve: [], motionBlur: 0, camera: [{ ...cameraAt(on.clip.camera, src), ...(m.is360 ? view : null), t: 0, ease: 'smooth' }] } };
}
/** Gambar klip tanpa teks dan lapisan lain. */
async function render(p: Project, { clip, media }: ReturnType<typeof shotAt>, w: number, h: number): Promise<Buffer> {
  const g = await Graph.create(w, h, 30, 1), out = await g.clip({ canvas: { ...p.canvas, width: w, height: h }, master: p.master, groups: p.groups }, clip, media, 0, { mode: 'flat' }), chunks: Buffer[] = [];
  const { args, input } = g.jpeg(out, 2, true);
  await ffmpeg({ args, input, cwd: ROOT, onStdout: (c) => chunks.push(c) });
  if (!chunks.length) throw new UserError('Gambar pada waktu itu tidak bisa dirender. Coba geser sedikit waktunya.');
  return Buffer.concat(chunks);
}
const making = new Map<string, Promise<unknown>>();
/** Permintaan yang sama selagi masih dikerjakan menunggu hasil yang pertama. */
function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  const have = making.get(key) as Promise<T> | undefined;
  if (have) return have;
  const job = make().finally(() => making.delete(key));
  making.set(key, job);
  return job;
}
const clipKey = (s: ReturnType<typeof shotAt>, p: Project) => [{ ...s.clip, id: 0, name: 0, note: 0, transition: 0 }, s.media.path, s.media.createdAt, p.canvas.background, p.master, p.groups.find((x) => x.id === s.clip.group)];

/** Lonjong yang dihapus; tepinya dilebihkan sedikit karena orang jarang menandai sampai ke bayangannya. */
function holeMask(erase: readonly ThumbHole[], w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (const o of erase) {
    const rx = (o.w * w) / 2 + 3, ry = (o.h * h) / 2 + 3, cx = o.x * w, cy = o.y * h;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(h, cy + ry); y++) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(w, cx + rx); x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) mask[y * w + x] = 1;
  }
  return mask;
}
const fillAway = (px: Uint8Array, w: number, h: number, mask: Uint8Array) => new Promise<Uint8Array>((ok, no) => { const k = new Worker(new URL('./fill-worker.ts', import.meta.url), { workerData: { px, w, h, mask } }); k.once('message', ok); k.once('error', no); });

export interface ThumbBase { /** nama berkas di /api/thumb */ frame: string; subject: string | null; behind: string | null; box: Area | null }
/** Menyiapkan gambar dasar: ambil dari video, hapus benda, lalu pisahkan orangnya bila diminta. */
export async function thumbBase(p: Project, o: { t: number; view: View; erase: readonly ThumbHole[]; model: Matte['model'] | null }): Promise<ThumbBase> {
  const shot = shotAt(p, Math.max(0, Math.min(o.t, projectDuration(p) - 0.05)), o.view), plain = `sampul-${nameOf(clipKey(shot, p))}.jpg`;
  if (!existsSync(thumbFile(plain))) await once(plain, async () => {
    // Dirender lebih besar lalu diperkecil, supaya garis halus tidak bergerigi.
    const img = await loadImage(await render(p, shot, 2560, 1440)), c = createCanvas(BW, BH), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, BW, BH);
    save(thumbFile(plain), await c.encode('jpeg', 95));
  });
  let frame = plain;
  if (o.erase.length) {
    frame = `sampul-${nameOf([plain, o.erase])}.jpg`;
    if (!existsSync(thumbFile(frame))) await once(frame, async () => {
      const c = createCanvas(BW, BH), x = c.getContext('2d');
      x.drawImage(await loadImage(thumbFile(plain)), 0, 0);
      const d = x.getImageData(0, 0, BW, BH), mask = holeMask(o.erase, BW, BH);
      d.data.set(await fillAway(new Uint8Array(d.data), BW, BH, mask));
      x.putImageData(d, 0, 0);
      save(thumbFile(frame), await c.encode('jpeg', 95));
    });
  }
  if (!o.model) return { frame, subject: null, behind: null, box: null };
  const key = nameOf([frame, o.model, 1]), subject = `sampul-${key}.png`, behind = `sampul-${key}.jpg`, facts = `sampul-${key}.json`;
  if (!existsSync(thumbFile(facts))) await once(key, async () => {
    const mask = await loadImage(await matteStill(thumbFile(frame), o.model!, BW, BH)), c = createCanvas(BW, BH), x = c.getContext('2d');
    x.drawImage(mask, 0, 0, BW, BH);
    const m = x.getImageData(0, 0, BW, BH).data, alpha = new Uint8Array(BW * BH);
    let x0 = BW, y0 = BH, x1 = 0, y1 = 0, n = 0;
    for (let i = 0; i < alpha.length; i++) { const v = Math.max(0, Math.min(255, (m[i * 4]! - 20) * 1.19)); alpha[i] = v; if (v > 128) { const X = i % BW, Y = (i / BW) | 0; n++; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); } }
    if (n < BW * BH * 0.002) throw new UserError('Tidak ada orang atau benda yang jelas di gambar ini. Pilih gambar yang orangnya lebih dekat ke kamera.');
    x.drawImage(await loadImage(thumbFile(frame)), 0, 0);
    const d = x.getImageData(0, 0, BW, BH);
    writeFileSync(thumbFile(behind), await fillBehind(d.data, alpha));
    for (let i = 0; i < alpha.length; i++) d.data[i * 4 + 3] = alpha[i]!;
    x.putImageData(d, 0, 0);
    writeFileSync(thumbFile(subject), await c.encode('png'));
    save(thumbFile(facts), Buffer.from(JSON.stringify({ x: x0 / BW, y: y0 / BH, width: (x1 - x0 + 1) / BW, height: (y1 - y0 + 1) / BH })));
  });
  return { frame, subject, behind, box: JSON.parse(readFileSync(thumbFile(facts), 'utf8')) as Area };
}
/** Latar di belakang orang: bekasnya diisi warna sekitarnya. Dihitung seperempat ukuran karena hasilnya memang kabur. */
async function fillBehind(px: Uint8ClampedArray, alpha: Uint8Array): Promise<Buffer> {
  const w = BW / 4, h = BH / 4, small = new Float32Array(w * h * 3), hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    for (let j = -2; j < 6; j += 2) for (let i = -2; i < 6; i += 2) { const X = Math.max(0, Math.min(BW - 1, x * 4 + i)), Y = Math.max(0, Math.min(BH - 1, y * 4 + j)); if (alpha[Y * BW + X]! > 12) hole[k] = 1; }
    const q = ((y * 4 + 1) * BW + x * 4 + 1) * 4; for (let c = 0; c < 3; c++) small[k * 3 + c] = px[q + c]!;
  }
  smoothFill(small, hole, w, h);
  const s = createCanvas(w, h), sx = s.getContext('2d'), sd = sx.createImageData(w, h);
  for (let k = 0; k < w * h; k++) { for (let c = 0; c < 3; c++) sd.data[k * 4 + c] = small[k * 3 + c]!; sd.data[k * 4 + 3] = hole[k] ? 255 : 0; }
  sx.putImageData(sd, 0, 0);
  const out = createCanvas(BW, BH), x = out.getContext('2d'), whole = x.createImageData(BW, BH);
  whole.data.set(px); x.putImageData(whole, 0, 0);
  x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, BW, BH);
  return out.encode('jpeg', 92);
}

const pic = (image: Image | Canvas) => ({ image, width: image.width, height: image.height });
export async function composeThumb(p: Project, d: ThumbDesign): Promise<{ jpg: Buffer; /** yang membuat sampulnya sulit dibaca */ notes: string[] }> {
  const b = await thumbBase(p, { t: d.t, view: d.view, erase: d.erase, model: d.subject?.model ?? null }), open = async (f: string | null) => (f ? pic(await loadImage(thumbFile(f))) : null);
  for (const f of thumbFonts(d)) useFont(f);
  const canvas = createCanvas(THUMB_W, THUMB_H), ctx = canvas.getContext('2d'), fresh = (w: number, h: number) => createCanvas(w, h).getContext('2d') as unknown as ThumbCtx;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  const words = drawThumb(ctx as unknown as ThumbCtx, d, { frame: (await open(b.frame))!, subject: await open(b.subject), behind: await open(b.behind), box: b.box }, fresh);
  let quality = 93, jpg = await canvas.encode('jpeg', quality);
  while (jpg.length > MAX_BYTES && quality > 40) jpg = await canvas.encode('jpeg', (quality -= 8));
  return { jpg, notes: thumbNotes(d, words) };
}

// ---------- pilihan gambar ----------
export interface ThumbPick { t: number; score: number; file: string }
/** Nilai sebuah gambar kecil: tajam, berwarna, terangnya cukup, dan tidak gelap atau putih semua. */
export function pictureScore(px: Uint8ClampedArray | Uint8Array, w: number, h: number): { score: number; tone: number[] } {
  const y = new Float32Array(w * h), tone = new Array<number>(24).fill(0);
  let sum = 0, square = 0, color = 0, dark = 0, white = 0;
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4]!, g = px[i * 4 + 1]!, b = px[i * 4 + 2]!, l = 0.299 * r + 0.587 * g + 0.114 * b, c = Math.max(r, g, b) - Math.min(r, g, b);
    y[i] = l; sum += l; square += l * l; color += c; if (l < 24) dark++; if (l > 246) white++;
    tone[Math.min(7, l >> 5)]! += 1; tone[8 + Math.min(7, r >> 5)]! += 1; tone[16 + Math.min(7, b >> 5)]! += 1;
  }
  const n = w * h, mean = sum / n, spread = Math.sqrt(Math.max(0, square / n - mean * mean));
  let edge = 0;
  for (let v = 1; v < h - 1; v++) for (let u = 1; u < w - 1; u++) { const i = v * w + u, d = 4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - w]! - y[i + w]!; edge += Math.min(60, Math.abs(d)); }
  const sharp = Math.min(1, edge / n / 14), light = Math.max(0, 1 - Math.abs(mean - 122) / 110), lost = (dark + white) / n;
  return { score: 0.4 * sharp + 0.25 * Math.min(1, color / n / 70) + 0.2 * Math.min(1, spread / 62) + 0.15 * light - 0.8 * Math.max(0, lost - 0.25), tone: tone.map((v) => v / n) };
}
/** Beberapa gambar terbaik dari seluruh video, saling berbeda. */
export async function thumbPicks(p: Project, want = 6): Promise<ThumbPick[]> {
  const full = projectDuration(p), placed = layoutClips(p.clips).filter((c) => !isEmptySlot(c.clip) && c.end - c.start > 0.3), total = placed.reduce((s, c) => s + c.end - c.start, 0);
  if (!placed.length) throw new UserError('Belum ada rekaman di timeline untuk dipilih.');
  // Tiap klip mendapat jatah menurut panjangnya, paling sedikit satu, tanpa bagian transisinya.
  const times = placed.flatMap((c) => { const n = Math.max(1, Math.round((14 * (c.end - c.start)) / total)), a = c.start + c.transition; return Array.from({ length: n }, (_, i) => a + ((i + 0.5) / n) * (c.end - a)); }), step = Math.max(1, times.length / 16), at = times.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)).filter((t) => t < full);
  const seen: (ThumbPick & { tone: number[] })[] = [];
  let next = 0;
  const work = async () => {
    while (next < at.length) {
      const t = at[next++]!;
      try {
        const shot = shotAt(p, t, null), file = `sampul-kecil-${nameOf(clipKey(shot, p))}.jpg`;
        if (!existsSync(thumbFile(file))) save(thumbFile(file), await render(p, shot, 384, 216));
        const c = createCanvas(384, 216), x = c.getContext('2d'); x.drawImage(await loadImage(thumbFile(file)), 0, 0);
        seen.push({ t: Math.round(t * 100) / 100, file, ...pictureScore(x.getImageData(0, 0, 384, 216).data, 384, 216) });
      } catch (e) { if (!(e instanceof UserError)) throw e; }
    }
  };
  await Promise.all([work(), work()]);
  const out: typeof seen = [], unlike = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0);
  for (const least of [0.55, 0.25, 0]) for (const s of seen.sort((a, b) => b.score - a.score)) if (out.length < want && !out.includes(s) && out.every((o) => unlike(o.tone, s.tone) > least)) out.push(s);
  return out.map(({ t, score, file }) => ({ t, score: Math.round(score * 1000) / 1000, file }));
}
