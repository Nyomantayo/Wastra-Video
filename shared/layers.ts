/** Letak lapisan di layar: bingkai klip, jangkar dunia, dan teks otomatis. Dipakai preview (browser) dan ekspor (server). */
import { anglesToScreen, cameraAt, type CameraState } from './camera.ts';
import { apply, clamp, DEG, transpose, type Mat3, type Vec3 } from './math.ts';
import type { CaptionItem, Captions, Censor, Clip, Media, Overlay } from './project.ts';
import { clipsAt, pointAt, toSourceTime, type PlacedClip } from './timeline.ts';
import { bend, unbend, warpOf, type Warp } from './warp.ts';

type Size = Pick<Media, 'is360' | 'width' | 'height'> & Partial<Pick<Media, 'id' | 'fps' | 'kind'>>;

/** Ukuran bingkai klip (piksel) dan bagian gambar sumber yang dipakai (1 = seluruhnya) pada kanvas W x H. */
export function clipBox(clip: Pick<Clip, 'scale' | 'fit'>, m: Size, W: number, H: number): { width: number; height: number; crop: [number, number] } {
  let width = W * clip.scale, height = H * clip.scale, crop: [number, number] = [1, 1];
  if (!m.is360) {
    const box = width / height, src = m.width / m.height;
    if (clip.fit === 'contain') { if (src > box) height = width / src; else width = height * src; }
    else crop = src > box ? [box / src, 1] : [1, src / box];
  }
  return { width, height, crop };
}

/**
 * Bagian gambar biasa yang tampil di bingkai; semua satuan pecahan lebar gambar, x,y = geseran pusat dari tengah (y ke bawah).
 * `warp` = goyangan, lensa, dan perspektif yang dibetulkan; jendelanya berada di gambar yang sudah rapi, jadi zoom dan geser pemakai tetap berlaku.
 */
export interface FlatView { w: number; h: number; x: number; y: number; cos: number; sin: number; warp?: Warp }
/** Zoom, geser, dan miring untuk media biasa. Jendela dijaga tetap di dalam gambar, jadi tepi kosong tidak pernah terlihat. */
export function flatView(cam: Pick<CameraState, 'yaw' | 'pitch' | 'roll' | 'fov'>, crop: readonly [number, number], m: Pick<Media, 'width' | 'height'>, warp?: Warp): FlatView {
  const tall = m.height / m.width, z = clamp(cam.fov, 5, 100) / 100, cos = Math.cos(cam.roll * DEG), sin = Math.sin(cam.roll * DEG);
  let w = crop[0] * z, h = crop[1] * tall * z, bw = w * Math.abs(cos) + h * Math.abs(sin), bh = w * Math.abs(sin) + h * Math.abs(cos);
  const k = Math.min(1, 1 / bw, tall / bh);
  w *= k; h *= k; bw *= k; bh *= k;
  const rx = Math.max(0, (1 - bw) / 2), ry = Math.max(0, (tall - bh) / 2);
  return { w, h, x: clamp(cam.yaw / 100, -rx, rx), y: clamp((-cam.pitch / 100) * tall, -ry, ry), cos, sin, ...(warp && { warp }) };
}
/** Pandangan klip biasa di detik `t` rekaman; `shown` = detik frame sumber yang benar-benar tampil (goyangan tiap frame berbeda). */
export const flatLook = (c: Pick<Clip, 'camera'> & Partial<Pick<Clip, 'steady' | 'optics'>>, crop: readonly [number, number], m: Size, t: number, shown = t): FlatView => flatView(cameraAt(c.camera, t), crop, m, warpOf(c, m, shown));
/** Titik pada gambar asli -> titik pada gambar yang sudah rapi (persen dari tengah), tempat zoom dan geser bekerja. */
export function calmPoint(c: Partial<Pick<Clip, 'steady' | 'optics'>>, m: Size, t: number, p: { yaw: number; pitch: number }): { yaw: number; pitch: number } {
  const w = warpOf(c, m, t), tall = m.height / m.width;
  if (!w) return p;
  const [x, y] = unbend(w, p.yaw / 100, (-p.pitch / 100) * tall);
  return { yaw: x * 100, pitch: (-y / tall) * 100 };
}
/** Titik pada gambar biasa (persen dari tengah) -> letak di dalam bingkai, -0.5..0.5 dari tengah bingkai. */
export function flatToFrame(v: FlatView, m: Pick<Media, 'width' | 'height'>, yaw: number, pitch: number): { x: number; y: number } {
  const raw = [yaw / 100, (-pitch / 100) * (m.height / m.width)] as const, [px, py] = v.warp ? unbend(v.warp, ...raw) : raw, dx = px - v.x, dy = py - v.y;
  return { x: (v.cos * dx + v.sin * dy) / v.w, y: (v.cos * dy - v.sin * dx) / v.h };
}
/** Kebalikan flatToFrame. */
export function frameToFlat(v: FlatView, m: Pick<Media, 'width' | 'height'>, x: number, y: number): { yaw: number; pitch: number } {
  const qx = x * v.w, qy = y * v.h, at = [v.cos * qx - v.sin * qy + v.x, v.sin * qx + v.cos * qy + v.y] as const, [px, py] = v.warp ? bend(v.warp, ...at) : at;
  return { yaw: px * 100, pitch: (-py / (m.height / m.width)) * 100 };
}

/** Arah jangkar pada waktu timeline t; null bila rekaman yang ditempeli sedang tidak tampil. */
export function anchorAt(o: Pick<Overlay, 'anchor'>, layout: readonly PlacedClip[], t: number): { clip: Clip; src: number; yaw: number; pitch: number } | null {
  const on = clipsAt(layout, t).to, home = layout.find((p) => p.clip.id === o.anchor?.clipId);
  if (!o.anchor || !on || !home || on.clip.mediaId !== home.clip.mediaId) return null;
  const src = toSourceTime(on, t);
  return { clip: on.clip, src, ...pointAt(o.anchor.keys, src) };
}

export interface MediaSize { (id: string): Size | undefined }
/**
 * Titik jangkar overlay pada waktu timeline t, dalam piksel kanvas. null = tidak punya jangkar.
 * Jangkar berlaku untuk semua potongan rekaman yang sama, jadi memotong klip tidak melepasnya.
 */
export function anchorPoint(o: Pick<Overlay, 'anchor'>, layout: readonly PlacedClip[], t: number, media: MediaSize, W: number, H: number): { x: number; y: number; visible: boolean } | null {
  if (!o.anchor) return null;
  const hidden = { x: 0, y: 0, visible: false }, at = anchorAt(o, layout, t), m = at && media(at.clip.mediaId);
  if (!at || !m) return hidden;
  const c = at.clip, src = at.src, box = clipBox(c, m, W, H);
  const cx = W * (0.5 + c.x), cy = H * (0.5 + c.y);
  if (!m.is360) { const p = flatToFrame(flatLook(c, box.crop, m, src), m, at.yaw, at.pitch); return { x: cx + p.x * box.width, y: cy + p.y * box.height, visible: Math.abs(p.x) < 0.75 && Math.abs(p.y) < 0.75 }; }
  const s = anglesToScreen(at.yaw, at.pitch, cameraAt(c.camera, src)), half = Math.max(box.width, box.height) / 2;
  return { x: cx + s.x * half, y: cy + s.y * half, visible: s.visible };
}

// ---------- sensor ----------
/** Banyaknya area yang bisa digambar kernel/shader sekaligus (dua kali MAX_CENSOR, untuk video kecil yang mewarisi beberapa klip). */
export const CENSOR_SLOTS = 16;
/** Video kecil ikut memakai semua sensor klip dari rekaman yang sama, supaya wajah yang ditutup tidak bocor lewat sana. */
export function censorsFor(clips: readonly Pick<Clip, 'mediaId' | 'censors'>[], mediaId: string): Censor[] {
  const all = new Map<string, Censor>();
  for (const c of clips) if (c.mediaId === mediaId) for (const x of c.censors) all.set(JSON.stringify(x), x);
  return [...all.values()];
}
/** Area sensor siap kirim ke kernel: arah tengah, arah kanan, jari-jari, bentuk. */
export function censorBlock(list: readonly Censor[], t: number, view: Mat3 | null, tall = 1): number[] {
  const out: number[] = [];
  for (const c of list) {
    if (out.length >= CENSOR_SLOTS * 8) break;
    if ((c.from !== null && t < c.from) || (c.to !== null && t > c.to)) continue;
    const { yaw, pitch } = pointAt(c.keys, t), box = c.shape === 'box' ? 1 : 0;
    if (!view) {
      // Video biasa: titik pada bidang gambar z = 1, satuan pecahan lebar gambar. yaw/pitch = persen (tinggi memakai persen tinggi).
      out.push(yaw / 100, (-pitch / 100) * tall, 1, 1, 0, 0, c.size / 200, box);
      continue;
    }
    const cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), inv = transpose(view);
    out.push(...apply(inv, [sy * cp, -Math.sin(pitch * DEG), cy * cp] as Vec3), ...apply(inv, [cy, 0, -sy] as Vec3), Math.tan((c.size / 2) * DEG), box);
  }
  return out;
}


// ---------- teks otomatis ----------
export const captionWords = (text: string) => text.split(/\s+/).filter(Boolean);
/** Waktu mulai tiap kata: dari pengenal suara bila ada, selain itu dibagi menurut panjang kata. */
export function wordTimes(c: CaptionItem): number[] {
  const w = captionWords(c.text);
  if (c.wordStarts?.length === w.length) return c.wordStarts;
  const total = w.reduce((s, x) => s + x.length + 1.5, 0);
  let sum = 0;
  return w.map((x) => { const t = c.start + ((c.end - c.start) * sum) / total; sum += x.length + 1.5; return t; });
}
/** Tulisan yang benar-benar tampil: aslinya, terjemahannya, atau keduanya. Yang belum diterjemahkan memakai tulisan aslinya. */
export function captionShown(c: Pick<Captions, 'show'>, item: CaptionItem): { item: CaptionItem; below: string } {
  const tr = c.show === 'main' ? '' : item.translation?.trim() ?? '';
  if (!tr) return { item, below: '' };
  // Waktu tiap kata hanya diketahui untuk bahasa aslinya; pada terjemahan dibagi rata menurut panjang kata.
  return c.show === 'both' ? { item, below: tr } : { item: { ...item, text: tr, wordStarts: undefined }, below: '' };
}
/** Teks yang tampil pada waktu t beserta nomor kata yang sedang diucapkan. */
export function captionAt(c: Captions, t: number): { item: CaptionItem; word: number; below: string; now: { t: number; times: number[]; end: number } } | null {
  if (!c.visible) return null;
  const said = c.items.findLast((x) => t >= x.start && t < x.end);
  if (!said) return null;
  const { item, below } = captionShown(c, said), times = wordTimes(item);
  return { item, below, word: Math.max(0, times.findLastIndex((x) => x <= t)), now: { t, times, end: item.end } };
}
