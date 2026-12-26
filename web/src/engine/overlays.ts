/** Lapisan di atas klip: teks, gambar, video kecil, lalu teks otomatis. Teks memakai fungsi yang sama seperti ekspor. */
import { animCell, animFrame } from '../../../shared/anim.ts';
import { plainLayer } from '../../../shared/color.ts';
import { anchorPoint, captionAt } from '../../../shared/layers.ts';
import { DEG } from '../../../shared/math.ts';
import { isPlain } from '../../../shared/letters.ts';
import type { Pen } from '../../../shared/pen.ts';
import type { Blend, ImageOverlay, Overlay, Project, ShapeOverlay, TextOverlay, VideoOverlay } from '../../../shared/project.ts';
import { liveOf } from '../../../shared/route.ts';
import { maskLines, trace } from '../../../shared/shapes.ts';
import { shapeSheet, textSheet, type Area, type Sheet } from '../../../shared/sheet.ts';
import { drawCaption, drawText, type TextContext } from '../../../shared/text.ts';
import { overlayState, projectDuration, type PlacedClip } from '../../../shared/timeline.ts';
import { getMedia } from '../state/app.ts';
import type { Assets } from './assets.ts';

/** turn = putaran searah jarum jam (derajat) terhadap titik tengah kotak */
export interface Box { x: number; y: number; width: number; height: number; turn: number }
/** Bagian gambar yang dipakai; gambar bergerak mengambil satu kotak dari lembarnya. */
export interface Cut { image: HTMLImageElement; x: number; y: number; width: number; height: number }
export interface OverlayTools {
  assets: Assets;
  /** menggambar video kecil w x h piksel; hasilnya ada di pojok kiri bawah kanvas yang dikembalikan */
  inset: (o: VideoOverlay, w: number, h: number, t: number) => HTMLCanvasElement | null;
  /** gambar w x h piksel dengan warnanya sendiri; null = warnanya tidak diubah */
  tint: (o: ImageOverlay, from: Cut, w: number, h: number) => HTMLCanvasElement | null;
  layout: readonly PlacedClip[];
  /** waktu timeline dari frame klip utama yang sedang tampil */
  shown: number;
  /** overlay yang sedang diedit: tampil tanpa animasi */
  editing: ReadonlySet<string>;
  /** gambar klip di bawah overlay; hanya diisi bila ada mode campuran, karena rumusnya memerlukan warna di bawahnya */
  base?: CanvasImageSource | null;
}
/** Mode campuran kanvas dengan rumus yang sama seperti compose.cl. */
const BLEND: Record<Blend, GlobalCompositeOperation> = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', add: 'lighter', soft: 'soft-light' };
export const needsBase = (list: readonly Overlay[], t: number) => list.some((o) => o.blend !== 'normal' && t >= o.start && t < o.start + o.duration);

/** Menggambar semua overlay pada waktu t; mengembalikan kotak tiap overlay yang terlihat (piksel kanvas). */
export function drawOverlays(ctx: CanvasRenderingContext2D, project: Project, t: number, tools: OverlayTools): Map<string, Box> {
  const boxes = new Map<string, Box>(), { width: W, height: H } = ctx.canvas, text = ctx as unknown as TextContext, total = projectDuration(project);
  ctx.clearRect(0, 0, W, H);
  if (tools.base) ctx.drawImage(tools.base, 0, 0, W, H);
  for (const o of project.overlays) {
    const s = overlayState(o, t);
    if (!s.visible) continue;
    const at = anchorPoint(o, tools.layout, tools.shown, getMedia, W, H);
    if (at && !at.visible) continue;
    const still = tools.editing.has(o.id), { pose } = s, k = still ? pose.scale : s.scale, sx = still ? 1 : s.sx, sy = still ? 1 : s.sy, turn = pose.rotation + (still ? 0 : s.turn);
    const dx = (still ? 0 : s.dx * H) + (at ? at.x - W / 2 : 0) + (pose.x - o.x) * W, dy = (still ? 0 : s.dy * H) + (at ? at.y - H / 2 : 0) + (pose.y - o.y) * H;
    ctx.save();
    ctx.globalAlpha = still ? pose.opacity : s.alpha;
    ctx.globalCompositeOperation = tools.base ? BLEND[o.blend] : 'source-over';
    // Yang diperbesar lewat titik gerak digambar sebesar ukuran terbesarnya, sama seperti ekspor.
    const fine = Math.min(4, Math.max(1, ...o.keys.map((q) => q.scale)));
    // Porosnya titik tengah gambar: o.x, o.y, kecuali teks yang menempel di tepi kiri atau kanan.
    const edge = o.type === 'text' && o.origin !== 'center' ? sheetsOf(o, W, H, fine, total, project).parts[0]!.sheet : null, px = edge ? edge.cx / fine : o.x * W, py = o.y * H;
    ctx.translate(dx + px, dy + py);
    if (turn) ctx.rotate(turn * DEG);
    if (k * sx !== 1 || k * sy !== 1) ctx.scale(k * sx, k * sy);
    ctx.translate(-px, -py);
    if (!still && s.blur > 0) ctx.filter = `blur(${(s.blur * H).toFixed(2)}px)`;
    /** animasi sapuan: hanya sebagian lebar gambarnya yang tampil */
    const wipe = (b: Area) => { if (still || (s.from <= 0 && s.to >= 1)) return; ctx.beginPath(); ctx.rect(b.x + s.from * b.width, b.y, Math.max(0, s.to - s.from) * b.width, b.height); ctx.clip(); };
    const local = still && !(o.type === 'shape' && (o.shape === 'progress' || o.shape === 'ring')) && !('route' in o && o.route) ? o.duration / 2 : t - o.start;
    const plain = o.type === 'text' && k * sx === 1 && sy === 1 && !turn && (still || (s.alpha === 1 && !s.blur && s.from <= 0 && s.to >= 1)) && isPlain(o) && o.blend === 'normal';
    const box = o.type === 'text' ? (plain ? drawText(text, o, W, H) : drawSheet(ctx, o, W, H, fine, total, local, wipe, project)) : o.type === 'shape' ? drawSheet(ctx, o, W, H, fine, total, local, wipe, project) : o.type === 'image' ? drawImage(ctx, o, W, H, t - o.start, tools, wipe) : drawVideo(ctx, o, W, H, t, tools, wipe);
    ctx.restore();
    // Kotak pilihan ikut membesar dari titik tengahnya, kecuali oleh animasi masuk/keluar.
    if (box) { const g = pose.scale - 1; boxes.set(o.id, { x: box.x + dx - (box.width * g) / 2, y: box.y + dy - (box.height * g) / 2, width: box.width * pose.scale, height: box.height * pose.scale, turn: pose.rotation }); }
  }
  const caption = captionAt(project.captions, t);
  if (caption) drawCaption(text, project.captions, caption.item.text, caption.word, W, H, caption.now, caption.below);
  return boxes;
}

// ---------- teks dan bentuk ----------
interface Held { size: string; /** rute dan klip yang dipakai saat dibuat; undefined bila overlay ini tidak mengikuti jejak */ from?: [unknown, unknown]; parts: { sheet: Sheet; key: string | null; ctx: CanvasRenderingContext2D }[] }
/** Gambar yang sudah jadi, disimpan selama overlay-nya tidak berubah; digambar ulang hanya bila keadaannya (penanda) berubah. */
const held = new WeakMap<Overlay, Held>();
let probe: Pen | null = null;
const newCanvas = () => document.createElement('canvas').getContext('2d')!;
function sheetsOf(o: TextOverlay | ShapeOverlay, W: number, H: number, fine: number, total: number, project: Project): Held {
  // Banyaknya font termuat ikut dihitung: tulisan yang sempat digambar sebelum hurufnya datang harus digambar ulang.
  const size = `${W} ${H} ${fine} ${o.type === 'text' ? document.fonts.size : o.of === 'project' ? total : 0}`;
  let h = held.get(o);
  const from: Held['from'] = o.route ? [project.routes.find((r) => r.id === o.route!.id), project.clips] : undefined;
  if (h?.size !== size || h.from?.[0] !== from?.[0] || h.from?.[1] !== from?.[1]) {
    const live = liveOf(project, o, getMedia);
    probe ??= newCanvas() as unknown as Pen;
    const w = W * fine, hh = H * fine, sheets = o.type === 'text' ? [textSheet(probe, o, w, hh, live)] : o.shape === 'spotlight' ? [shapeSheet(o, w, hh, total, 'hole'), shapeSheet(o, w, hh, total, 'edge')] : [shapeSheet(o, w, hh, total, 'all', live)];
    h = { size, from, parts: sheets.map((sheet) => ({ sheet, key: null, ctx: newCanvas() })) };
    held.set(o, h);
  }
  return h;
}
function drawSheet(ctx: CanvasRenderingContext2D, o: TextOverlay | ShapeOverlay, W: number, H: number, fine: number, total: number, local: number, wipe: (b: Area) => void, project: Project): Area {
  const h = sheetsOf(o, W, H, fine, total, project);
  h.parts.forEach((p, i) => {
    const { sheet: s, ctx: c } = p, key = s.key(local);
    if (p.key !== key) {
      if (c.canvas.width !== s.width || c.canvas.height !== s.height) { c.canvas.width = Math.min(8192, s.width); c.canvas.height = Math.min(8192, s.height); } else c.clearRect(0, 0, s.width, s.height);
      c.save(); c.translate(-s.x, -s.y); s.paint(c as unknown as Pen, local); c.restore();
      p.key = key;
    }
    const area = { x: s.x / fine, y: s.y / fine, width: s.width / fine, height: s.height / fine };
    if (o.type === 'shape' && o.shape === 'spotlight' && i === 0) { darken(ctx, o, c.canvas, area); return; }
    wipe(area);
    ctx.drawImage(c.canvas, area.x, area.y, area.width, area.height);
  });
  const b = h.parts[0]!.sheet.box;
  return { x: b.x / fine, y: b.y / fine, width: b.width / fine, height: b.height / fine };
}
let shade: CanvasRenderingContext2D | null = null;
/** Seluruh layar digelapkan lalu dilubangi, jadi tidak ada garis sambungan di tepi gambar lubangnya. */
function darken(ctx: CanvasRenderingContext2D, o: ShapeOverlay, hole: HTMLCanvasElement, a: Area): void {
  shade ??= newCanvas();
  const { width, height } = ctx.canvas, at = ctx.getTransform();
  if (shade.canvas.width !== width || shade.canvas.height !== height) { shade.canvas.width = width; shade.canvas.height = height; }
  shade.setTransform(1, 0, 0, 1, 0, 0);
  shade.globalCompositeOperation = 'copy';
  shade.fillStyle = o.fill ?? '#000000';
  shade.fillRect(0, 0, width, height);
  shade.globalCompositeOperation = 'destination-out';
  shade.setTransform(at);
  shade.drawImage(hole, a.x, a.y, a.width, a.height);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= o.fillOpacity;
  ctx.drawImage(shade.canvas, 0, 0);
  ctx.restore();
}

// ---------- gambar dan video kecil ----------
/** Garis luar bingkai: sudut membulat, atau bentuk pilihan (lingkaran, hati, bintang, ...). */
function frame(ctx: CanvasRenderingContext2D, o: ImageOverlay | VideoOverlay, W: number, H: number, aspect: number): Area {
  const width = o.width * W, height = width / aspect, box = { x: o.x * W - width / 2, y: o.y * H - height / 2, width, height };
  outline(ctx, o, box);
  return box;
}
function outline(ctx: CanvasRenderingContext2D, o: ImageOverlay | VideoOverlay, b: Area): void {
  ctx.beginPath();
  if (o.mask === 'none' || (o.type === 'video' && keyed(o))) { ctx.roundRect(b.x, b.y, b.width, b.height, o.radius * Math.min(b.width, b.height)); return; }
  ctx.save();
  ctx.translate(b.x + b.width / 2, b.y + b.height / 2);
  trace(ctx as unknown as Pen, [{ p: maskLines(o.mask, b.width, b.height), closed: true }]);
  ctx.restore();
}
function mirror(ctx: CanvasRenderingContext2D, o: ImageOverlay | VideoOverlay, b: Area): void {
  if (!o.flipX && !o.flipY) return;
  ctx.translate(o.flipX ? 2 * b.x + b.width : 0, o.flipY ? 2 * b.y + b.height : 0);
  ctx.scale(o.flipX ? -1 : 1, o.flipY ? -1 : 1);
}
/** Sama dengan imageTable() di server/lib/grading.ts: tepi gelap dan ketajaman tidak berlaku untuk gambar tempelan. */
const plainImage = (o: ImageOverlay) => plainLayer({ amount: 1, grade: { ...o.grade, vignette: 0, sharpness: 0 }, color: o.tone });
function pictureAt(o: ImageOverlay, local: number, assets: Assets): Cut | null {
  const anim = getMedia(o.mediaId)?.anim;
  if (!anim) { const a = assets.image(o.mediaId); return a && { image: a.image, x: 0, y: 0, width: a.width, height: a.height }; }
  const at = animCell(anim, animFrame(anim, local, o)), image = assets.sheet(o.mediaId, at.sheet, anim.sheets);
  return image && { image, x: at.x, y: at.y, width: anim.width, height: anim.height };
}
function drawImage(ctx: CanvasRenderingContext2D, o: ImageOverlay, W: number, H: number, local: number, tools: OverlayTools, wipe: (b: Area) => void): Area | null {
  const a = pictureAt(o, local, tools.assets);
  if (!a) return null;
  const width = o.width * W, height = width / (a.width / a.height), box = { x: o.x * W - width / 2, y: o.y * H - height / 2, width, height };
  wipe(box);
  frame(ctx, o, W, H, a.width / a.height);
  if (o.radius > 0 || o.mask !== 'none') ctx.clip();
  mirror(ctx, o, box);
  const tinted = plainImage(o) ? null : tools.tint(o, a, box.width, box.height);
  if (tinted) ctx.drawImage(tinted, box.x, box.y, box.width, box.height);
  else ctx.drawImage(a.image, a.x, a.y, a.width, a.height, box.x, box.y, box.width, box.height);
  return box;
}
/** Latarnya sudah hilang: bentuk, garis tepi, dan tepi lembut bingkainya tidak berlaku lagi, sama seperti di ekspor. */
const keyed = (o: VideoOverlay) => !!(o.chroma || o.matte);
const masks = new Map<string, HTMLCanvasElement>();
let soft: CanvasRenderingContext2D | null = null;
/** Topeng tepi lembut, dengan rumus yang sama seperti compose_video di server/kernel/compose.cl. */
function softMask(aspect: number, radius: number, softness: number): HTMLCanvasElement {
  const key = `${aspect.toFixed(3)} ${radius.toFixed(3)} ${softness.toFixed(3)}`, had = masks.get(key);
  if (had) return had;
  const w = Math.round(aspect >= 1 ? 256 : 256 * aspect), h = Math.round(aspect >= 1 ? 256 / aspect : 256), c = document.createElement('canvas'), m = Math.min(w, h), r = radius * m, s = (softness * m) / 2;
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!, img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ex = Math.abs(x + 0.5 - w / 2) - w / 2 + r, ey = Math.abs(y + 0.5 - h / 2) - h / 2 + r;
    const d = Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) + Math.min(Math.max(ex, ey), 0) - r, v = Math.min(1, Math.max(0, -d / s));
    img.data[(y * w + x) * 4 + 3] = Math.round(255 * v * v * (3 - 2 * v));
  }
  ctx.putImageData(img, 0, 0);
  if (masks.size > 40) masks.clear();
  masks.set(key, c);
  return c;
}
let whole: CanvasRenderingContext2D | null = null;
function drawVideo(ctx: CanvasRenderingContext2D, o: VideoOverlay, W: number, H: number, t: number, tools: OverlayTools, wipe: (b: Area) => void): Area {
  const width = o.width * W, height = width / o.aspect, b: Area = { x: o.x * W - width / 2, y: o.y * H - height / 2, width, height }, blended = ctx.globalCompositeOperation !== 'source-over' || ctx.filter !== 'none';
  // Bingkai yang lebih besar dari kanvas digambar lebih kecil dulu, lalu diperbesar.
  const k = Math.min(1, W / b.width, H / b.height), w = Math.max(2, Math.round(b.width * k)), h = Math.max(2, Math.round(b.height * k));
  const picture = tools.inset(o, w, h, t);
  ctx.save();
  wipe(b);
  // Dengan mode campuran atau buram, gambar dan garis tepinya disatukan dulu supaya hanya dicampur sekali.
  let to = ctx, at = b;
  if (blended) { whole ??= newCanvas(); whole.canvas.width = w; whole.canvas.height = h; to = whole; at = { x: 0, y: 0, width: w, height: h }; }
  outline(to, o, at);
  if (!keyed(o)) to.clip();
  to.save();
  mirror(to, o, at);
  if (picture && o.softness > 0 && !keyed(o) && o.mask === 'none') {
    soft ??= document.createElement('canvas').getContext('2d')!;
    soft.canvas.width = w; soft.canvas.height = h;
    soft.drawImage(picture, 0, picture.height - h, w, h, 0, 0, w, h);
    soft.globalCompositeOperation = 'destination-in';
    soft.drawImage(softMask(o.aspect, o.radius, o.softness), 0, 0, w, h);
    to.drawImage(soft.canvas, 0, 0, w, h, at.x, at.y, at.width, at.height);
  } else if (picture) to.drawImage(picture, 0, picture.height - h, w, h, at.x, at.y, at.width, at.height);
  else { to.fillStyle = '#1d2425'; to.fillRect(at.x, at.y, at.width, at.height); }
  to.restore();
  if (o.border && o.border.width > 0 && !keyed(o)) {
    // Garis tepi berada di dalam bingkai: tebalnya digandakan karena separuh luarnya terpotong clip.
    outline(to, o, at);
    to.lineJoin = 'round';
    to.lineWidth = o.border.width * Math.min(at.width, at.height) * 2;
    to.strokeStyle = o.border.color;
    to.stroke();
  }
  if (blended) ctx.drawImage(to.canvas, b.x, b.y, b.width, b.height);
  ctx.restore();
  return b;
}
