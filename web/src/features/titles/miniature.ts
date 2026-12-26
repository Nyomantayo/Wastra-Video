/**
 * Pratinjau bergerak sebuah template di kanvas kecil. Memakai penggambar dan rumus gerak yang sama dengan preview dan ekspor,
 * jadi yang terlihat di panel persis yang akan muncul di video. Hanya memakai berkas shared, sehingga bisa diuji di luar browser.
 */
import { DEG } from '../../../../shared/math.ts';
import type { Pen } from '../../../../shared/pen.ts';
import type { Blend, Overlay } from '../../../../shared/project.ts';
import { shapeSheet, textSheet, type Area, type Sheet } from '../../../../shared/sheet.ts';
import { overlayState } from '../../../../shared/timeline.ts';

type Ctx = CanvasRenderingContext2D;
export const BLEND: Record<Blend, GlobalCompositeOperation> = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', add: 'lighter', soft: 'soft-light' };
interface Part { o: Overlay; sheet: Pick<Sheet, 'x' | 'y' | 'width' | 'height' | 'box' | 'cx' | 'cy' | 'key' | 'paint'>; hole: boolean; held: { key: string | null; ctx: Ctx } }
/** Gambar untuk overlay gambar dan video kecil; null = belum ada, digambar sebagai kotak polos. */
export type Picture = (o: Overlay) => { image: CanvasImageSource; ratio: number } | null;
export interface Miniature { /** area yang dipakai isinya, pecahan layar penuh */ area: Area; draw: (ctx: Ctx, t: number, w: number, h: number) => void }

/**
 * `W` x `H` = ukuran layar penuh dalam piksel; `newCanvas` membuat kanvas bantu. Area yang digambar dipotong ke isi template
 * (lihat `area`) supaya judul kecil di pojok tetap terbaca di kotak pratinjau.
 */
export function miniature(items: readonly Overlay[], W: number, H: number, newCanvas: (w: number, h: number) => Ctx, picture: Picture = () => null): Miniature {
  const pen = newCanvas(2, 2) as unknown as Pen, total = Math.max(...items.map((o) => o.start + o.duration)), parts: Part[] = [];
  const add = (o: Overlay, sheet: Part['sheet'], hole = false) => parts.push({ o, sheet, hole, held: { key: null, ctx: newCanvas(Math.min(2048, sheet.width), Math.min(2048, sheet.height)) } });
  for (const o of items) {
    if (o.type === 'text') add(o, textSheet(pen, o, W, H));
    else if (o.type === 'shape') { if (o.shape === 'spotlight') add(o, shapeSheet(o, W, H, total, 'hole'), true); add(o, shapeSheet(o, W, H, total, o.shape === 'spotlight' ? 'edge' : 'all')); }
    else {
      const seen = picture(o), width = o.width * W, height = width / (o.type === 'video' ? o.aspect : seen?.ratio ?? 1), box = { x: o.x * W - width / 2, y: o.y * H - height / 2, width, height };
      add(o, { ...box, box, cx: o.x * W, cy: o.y * H, key: () => '', paint: (p) => {
        p.save(); p.beginPath(); p.roundRect(box.x, box.y, width, height, o.radius * Math.min(width, height));
        if (seen) { p.clip(); (p as unknown as Ctx).drawImage(seen.image, box.x, box.y, width, height); } else { p.fillStyle = 'rgb(140 152 158 / 80%)'; p.fill(); }
        p.restore();
      } });
    }
  }
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (const p of parts) {
    // Yang diputar bisa lebih lebar dari kotaknya.
    const b = p.sheet.box, r = Math.abs(Math.sin(p.o.rotation * DEG)), dx = (b.height * r) / 2, dy = (b.width * r) / 2;
    x0 = Math.min(x0, b.x - dx); y0 = Math.min(y0, b.y - dy); x1 = Math.max(x1, b.x + b.width + dx); y1 = Math.max(y1, b.y + b.height + dy);
  }
  const area: Area = x1 > x0 ? { x: Math.max(0, x0) / W, y: Math.max(0, y0) / H, width: (Math.min(W, x1) - Math.max(0, x0)) / W, height: (Math.min(H, y1) - Math.max(0, y0)) / H } : { x: 0, y: 0, width: 1, height: 1 };
  let shade: Ctx | null = null;
  return {
    area,
    draw(ctx, t, w, h) {
      ctx.save();
      for (const { o, sheet: s, hole, held } of parts) {
        const at = overlayState(o, t);
        if (!at.visible || at.alpha <= 0) continue;
        const local = t - o.start, key = s.key(local), c = held.ctx;
        if (held.key !== key) { c.clearRect(0, 0, s.width, s.height); c.save(); c.translate(-s.x, -s.y); s.paint(c as unknown as Pen, local); c.restore(); held.key = key; }
        ctx.save();
        ctx.globalAlpha = at.alpha;
        ctx.globalCompositeOperation = BLEND[o.blend];
        ctx.translate(at.dx * H + s.cx + (at.pose.x - o.x) * W, at.dy * H + s.cy + (at.pose.y - o.y) * H);
        if (at.turn + at.pose.rotation) ctx.rotate((at.turn + at.pose.rotation) * DEG);
        ctx.scale(at.scale * at.sx, at.scale * at.sy);
        ctx.translate(-s.cx, -s.cy);
        if (hole && o.type === 'shape') {
          shade ??= newCanvas(w, h);
          shade.setTransform(1, 0, 0, 1, 0, 0); shade.globalCompositeOperation = 'copy'; shade.fillStyle = o.fill ?? '#000000'; shade.fillRect(0, 0, w, h);
          shade.globalCompositeOperation = 'destination-out'; shade.setTransform(ctx.getTransform()); shade.drawImage(c.canvas, s.x, s.y);
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = at.alpha * o.fillOpacity; ctx.drawImage(shade.canvas, 0, 0);
        } else {
          if (at.blur > 0) ctx.filter = `blur(${(at.blur * H).toFixed(2)}px)`;
          if (at.from > 0 || at.to < 1) { ctx.beginPath(); ctx.rect(s.x + at.from * s.width, s.y, Math.max(0, at.to - at.from) * s.width, s.height); ctx.clip(); }
          ctx.drawImage(c.canvas, s.x, s.y);
        }
        ctx.restore();
      }
      ctx.restore();
    },
  };
}
