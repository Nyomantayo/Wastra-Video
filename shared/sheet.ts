/**
 * Lembar gambar satu overlay: area piksel yang ditempatinya, penanda keadaan, dan cara menggambarnya pada satu waktu.
 * Preview menyimpannya di kanvas, ekspor mengirimnya ke FFmpeg; penanda yang sama berarti gambarnya tidak perlu dibuat ulang.
 */
import { drawRich, isPlain, layoutText, restValues, textKey, textPad } from './letters.ts';
import type { Pen } from './pen.ts';
import type { ShapeOverlay, TextOverlay } from './project.ts';
import { drawRoute, planOf } from './route-map.ts';
import { liveValues, widestValues, type Live } from './route.ts';
import { drawHole, drawShape, isStroke, shapeBox, shapeLines, shapePad, spotSoft } from './shapes.ts';
import { drawText, measureText } from './text.ts';
import { drawnAt } from './timeline.ts';

export interface Area { x: number; y: number; width: number; height: number }
export interface Sheet extends Area {
  /** kotak pilihan di preview, piksel layar */
  box: Area;
  /** poros putaran dan pembesaran, piksel layar */
  cx: number;
  cy: number;
  key: (local: number) => string;
  /** menggambar dengan koordinat layar; pemanggil yang menggeser ke pojok area */
  paint: (pen: Pen, local: number) => void;
}
/** Gambar yang dikirim ke GPU sebagai nv12 harus berukuran genap. */
const even = (v: number) => Math.max(2, Math.ceil(v / 2) * 2);
/** Area bulat yang setangkup terhadap titik tengah overlay, supaya putaran dan pembesaran berporos di sana. */
function around(cx: number, cy: number, hw: number, hh: number): Area {
  const x = Math.floor(cx - hw), y = Math.floor(cy - hh);
  return { x, y, width: even(2 * hw + 1), height: even(2 * hh + 1) };
}

/** `live` = jejak perjalanan yang diikuti overlay ini, bila ada. */
export function textSheet(pen: Pen, o: TextOverlay, W: number, H: number, live?: Live | null): Sheet {
  if (isPlain(o)) {
    const b = measureText(pen, o, W, H), pad = Math.ceil(b.fontSize * 0.5);
    return { x: Math.floor(b.x - pad), y: Math.floor(b.y - pad), width: even(b.width + pad * 2), height: even(b.height + pad * 2), box: b, cx: o.x * W, cy: o.y * H, key: () => '', paint: (p) => { drawText(p, o, W, H); } };
  }
  const b = layoutText(pen, o, W, H, live ? { ...restValues(o), ...widestValues(live) } : undefined), pad = textPad(o, b.fontSize), now = (local: number) => (live ? liveValues(live, local) : undefined);
  // Teks yang menempel di tepi kiri atau kanan: porosnya tetap tengah kotaknya.
  const cx = o.curve ? o.x * W : b.x + b.width / 2, cy = o.y * H;
  return { ...around(cx, cy, b.width / 2 + pad, b.height / 2 + pad), box: b, cx, cy, key: (local) => textKey(o, b.orders, local, now(local)), paint: (p, local) => { drawRich(p, o, W, H, local, b, now(local)); } };
}
/** `total` = lama seluruh video (bilah kemajuan mengikuti video). Sorotan memakai dua lembar: lubangnya dan garis tepinya. */
export function shapeSheet(o: ShapeOverlay, W: number, H: number, total: number, part: 'all' | 'hole' | 'edge' = 'all', live?: Live | null): Sheet {
  const S = Math.min(W, H), cx = o.x * W, cy = o.y * H, size = shapeBox(o, S), pad = shapePad(o, S), box: Area = { x: cx - size.width / 2, y: cy - size.height / 2, ...size };
  // Ekor balon dan coretan bisa keluar dari kotak ukurannya.
  let hw = size.width / 2, hh = size.height / 2;
  if (o.shape === 'bubble' || isStroke(o.shape)) for (const l of shapeLines(o, o.width * S, o.height * S)) for (const [x, y] of l.p) { hw = Math.max(hw, Math.abs(x)); hh = Math.max(hh, Math.abs(y)); }
  if (part === 'hole') { hw += spotSoft(o, S) * 3; hh += spotSoft(o, S) * 3; }
  if (o.shape === 'route' || o.shape === 'profile') {
    const route = live?.route ?? null, plan = route && planOf(o, route, o.width * S, o.height * S), spot = (local: number) => (plan ? plan.at(live!.at(local)).map((v) => Math.round(v * 4) / 4).join(' ') : '');
    return {
      ...around(cx, cy, hw + pad, hh + pad), box, cx, cy, key: (local) => `${drawnAt(o, local).toFixed(4)} ${spot(local)}`,
      paint: (p, local) => { p.save(); p.translate(cx, cy); drawRoute(p, o, S, route, plan, live?.at(local) ?? null, drawnAt(o, local)); p.restore(); },
    };
  }
  const moves = o.shape === 'progress' || o.shape === 'ring', at = (local: number) => Math.max(0, Math.min(1, o.of === 'project' ? (o.start + local) / Math.max(0.01, total) : local / o.duration));
  // Kemajuan dibulatkan ke seperempat piksel: bilah pada video panjang bergerak pelan, jadi banyak bingkai yang sama.
  const fine = Math.max(1, 4 * (o.shape === 'ring' ? Math.PI * o.width * S : o.width * S)), step = (local: number) => (moves ? Math.round(at(local) * fine) / fine : 0);
  return {
    ...around(cx, cy, hw + pad, hh + pad), box, cx, cy,
    key: (local) => (part === 'hole' ? '' : `${drawnAt(o, local).toFixed(4)} ${step(local).toFixed(5)}`),
    paint: (p, local) => { p.save(); p.translate(cx, cy); if (part === 'hole') drawHole(p, o, S); else drawShape(p, o, S, { drawn: drawnAt(o, local), progress: step(local) }); p.restore(); },
  };
}
