/** Lapisan di atas klip: teks, gambar, video kecil, lalu teks otomatis. Teks memakai fungsi yang sama seperti ekspor. */
import { plainLayer } from '../../../shared/color.ts';
import { anchorPoint, captionAt } from '../../../shared/layers.ts';
import { DEG } from '../../../shared/math.ts';
import type { ImageOverlay, Project, TextOverlay, VideoOverlay } from '../../../shared/project.ts';
import { drawCaption, drawText, measureText, type TextContext } from '../../../shared/text.ts';
import { overlayState, type PlacedClip } from '../../../shared/timeline.ts';
import { getMedia } from '../state/app.ts';
import type { Assets } from './assets.ts';

/** turn = putaran searah jarum jam (derajat) terhadap titik tengah kotak */
export interface Box { x: number; y: number; width: number; height: number; turn: number }
export interface OverlayTools {
  assets: Assets;
  /** menggambar video kecil w x h piksel; hasilnya ada di pojok kiri bawah kanvas yang dikembalikan */
  inset: (o: VideoOverlay, w: number, h: number, t: number) => HTMLCanvasElement | null;
  /** gambar w x h piksel dengan warnanya sendiri; null = warnanya tidak diubah */
  tint: (o: ImageOverlay, image: HTMLImageElement, w: number, h: number) => HTMLCanvasElement | null;
  layout: readonly PlacedClip[];
  /** waktu timeline dari frame klip utama yang sedang tampil */
  shown: number;
  /** overlay yang sedang diedit: tampil tanpa animasi */
  editing: string | null;
}

/** Menggambar semua overlay pada waktu t; mengembalikan kotak tiap overlay yang terlihat (piksel kanvas). */
export function drawOverlays(ctx: CanvasRenderingContext2D, project: Project, t: number, tools: OverlayTools): Map<string, Box> {
  const boxes = new Map<string, Box>(), { width: W, height: H } = ctx.canvas, text = ctx as unknown as TextContext;
  ctx.clearRect(0, 0, W, H);
  for (const o of project.overlays) {
    const s = overlayState(o, t);
    if (!s.visible) continue;
    const at = anchorPoint(o, tools.layout, tools.shown, getMedia, W, H);
    if (at && !at.visible) continue;
    const still = tools.editing === o.id, { pose } = s, k = still ? pose.scale : s.scale;
    const dx = (still ? 0 : s.dx * H) + (at ? at.x - W / 2 : 0) + (pose.x - o.x) * W, dy = (still ? 0 : s.dy * H) + (at ? at.y - H / 2 : 0) + (pose.y - o.y) * H;
    ctx.save();
    ctx.globalAlpha = still ? pose.opacity : s.alpha;
    // Titik tengah semua jenis overlay tepat di o.x, o.y: diputar dan diperbesar di sana, baru digeser.
    ctx.translate(dx + o.x * W, dy + o.y * H);
    if (pose.rotation) ctx.rotate(pose.rotation * DEG);
    if (k !== 1) ctx.scale(k, k);
    ctx.translate(-o.x * W, -o.y * H);
    const plain = k === 1 && (still || s.alpha === 1);
    const box = o.type === 'text' ? (plain && !pose.rotation ? drawText(text, o, W, H) : drawTextSprite(ctx, o, W, H, Math.min(4, Math.max(1, k)))) : o.type === 'image' ? drawImage(ctx, o, W, H, tools) : drawVideo(ctx, o, W, H, t, tools);
    ctx.restore();
    // Kotak pilihan ikut membesar dari titik tengahnya, kecuali oleh animasi masuk/keluar.
    if (box) { const g = pose.scale - 1; boxes.set(o.id, { x: box.x + dx - (box.width * g) / 2, y: box.y + dy - (box.height * g) / 2, width: box.width * pose.scale, height: box.height * pose.scale, turn: pose.rotation }); }
  }
  const caption = captionAt(project.captions, t);
  if (caption) drawCaption(text, project.captions, caption.item.text, caption.word, W, H);
  return boxes;
}

let sprite: CanvasRenderingContext2D | null = null;
/** Teks yang diputar, diperbesar, atau setengah tembus: dijadikan gambar dulu seperti pada ekspor, karena bayangan kanvas tidak ikut berputar. */
function drawTextSprite(ctx: CanvasRenderingContext2D, o: TextOverlay, W: number, H: number, fine: number): Area {
  sprite ??= document.createElement('canvas').getContext('2d')!;
  const text = sprite as unknown as TextContext, b = measureText(text, o, W, H), pad = Math.ceil(b.fontSize * 0.5), x = Math.floor(b.x) - pad, y = Math.floor(b.y) - pad;
  const w = Math.ceil(b.width) + pad * 2 + 1, h = Math.ceil(b.height) + pad * 2 + 1;
  sprite.canvas.width = Math.min(8192, Math.ceil(w * fine));
  sprite.canvas.height = Math.min(8192, Math.ceil(h * fine));
  sprite.scale(fine, fine);
  sprite.translate(-x, -y);
  drawText(text, o, W, H);
  ctx.drawImage(sprite.canvas, x, y, sprite.canvas.width / fine, sprite.canvas.height / fine);
  return b;
}
type Area = Omit<Box, 'turn'>;
function frame(ctx: CanvasRenderingContext2D, o: ImageOverlay | VideoOverlay, W: number, H: number, aspect: number): Area {
  const width = o.width * W, height = width / aspect, box = { x: o.x * W - width / 2, y: o.y * H - height / 2, width, height };
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, width, height, o.radius * Math.min(width, height));
  return box;
}
/** Sama dengan imageTable() di server/lib/grading.ts: tepi gelap dan ketajaman tidak berlaku untuk gambar tempelan. */
const plainImage = (o: ImageOverlay) => plainLayer({ amount: 1, grade: { ...o.grade, vignette: 0, sharpness: 0 }, color: o.tone });
function drawImage(ctx: CanvasRenderingContext2D, o: ImageOverlay, W: number, H: number, tools: OverlayTools): Area | null {
  const a = tools.assets.image(o.mediaId);
  if (!a) return null;
  const b = frame(ctx, o, W, H, a.width / a.height);
  if (o.radius > 0) ctx.clip();
  ctx.drawImage((plainImage(o) ? null : tools.tint(o, a.image, b.width, b.height)) ?? a.image, b.x, b.y, b.width, b.height);
  return b;
}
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
function drawVideo(ctx: CanvasRenderingContext2D, o: VideoOverlay, W: number, H: number, t: number, tools: OverlayTools): Area {
  const b = frame(ctx, o, W, H, o.aspect);
  // Bingkai yang lebih besar dari kanvas digambar lebih kecil dulu, lalu diperbesar.
  const k = Math.min(1, W / b.width, H / b.height), w = Math.max(2, Math.round(b.width * k)), h = Math.max(2, Math.round(b.height * k));
  const picture = tools.inset(o, w, h, t);
  ctx.save();
  if (!o.chroma) ctx.clip();
  if (picture && o.softness > 0 && !o.chroma) {
    soft ??= document.createElement('canvas').getContext('2d')!;
    soft.canvas.width = w; soft.canvas.height = h;
    soft.drawImage(picture, 0, picture.height - h, w, h, 0, 0, w, h);
    soft.globalCompositeOperation = 'destination-in';
    soft.drawImage(softMask(o.aspect, o.radius, o.softness), 0, 0, w, h);
    ctx.drawImage(soft.canvas, 0, 0, w, h, b.x, b.y, b.width, b.height);
  } else if (picture) ctx.drawImage(picture, 0, picture.height - h, w, h, b.x, b.y, b.width, b.height);
  else { ctx.fillStyle = '#1d2425'; ctx.fillRect(b.x, b.y, b.width, b.height); }
  if (o.border && o.border.width > 0 && !o.chroma) {
    // Garis tepi berada di dalam bingkai: tebalnya digandakan karena separuh luarnya terpotong clip.
    ctx.lineWidth = o.border.width * Math.min(b.width, b.height) * 2;
    ctx.strokeStyle = o.border.color;
    ctx.stroke();
  }
  ctx.restore();
  return b;
}
