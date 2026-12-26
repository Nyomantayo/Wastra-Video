/** Menempelkan yang digeser di preview ke tengah layar, tepi aman, dan overlay lain yang sedang terlihat. */
import type { Box } from '../../engine/overlays.ts';
import { player } from '../../engine/player.ts';

export interface Frame { x0: number; y0: number; x1: number; y1: number }
/** Jarak tepi aman dari pinggir layar: judul di dalamnya tidak terpotong di layar mana pun. */
export const SAFE = 0.05;
/** Kotak gabungan beberapa overlay di layar, pecahan lebar dan tinggi. */
export function frameOf(ids: ReadonlySet<string>, boxes: ReadonlyMap<string, Box> = player.boxes): Frame | null {
  const c = player.size;
  let f: Frame | null = null;
  for (const [id, b] of boxes) if (ids.has(id)) {
    const r = Math.abs(Math.sin((b.turn * Math.PI) / 180)), q = Math.abs(Math.cos((b.turn * Math.PI) / 180)), w = b.width * q + b.height * r, h = b.width * r + b.height * q, cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const n = { x0: (cx - w / 2) / c.width, y0: (cy - h / 2) / c.height, x1: (cx + w / 2) / c.width, y1: (cy + h / 2) / c.height };
    f = f ? { x0: Math.min(f.x0, n.x0), y0: Math.min(f.y0, n.y0), x1: Math.max(f.x1, n.x1), y1: Math.max(f.y1, n.y1) } : n;
  }
  return f;
}
/** Titik-titik tempat menempel selama satu kali geser. */
export function snapTargets(moving: ReadonlySet<string>): { v: number[]; h: number[] } {
  const v = [0.5, SAFE, 1 - SAFE], h = [0.5, SAFE, 1 - SAFE];
  for (const id of player.boxes.keys()) if (!moving.has(id)) {
    const f = frameOf(new Set([id]))!;
    if (f.x1 - f.x0 < 0.97) v.push(f.x0, (f.x0 + f.x1) / 2, f.x1);
    if (f.y1 - f.y0 < 0.97) h.push(f.y0, (f.y0 + f.y1) / 2, f.y1);
  }
  return { v, h };
}
/** Geseran yang sudah ditempelkan, dan garis bantu yang perlu ditampilkan. reach = jarak tempel, pecahan layar. */
export function snapMove(f: Frame, dx: number, dy: number, to: { v: number[]; h: number[] }, reach: { x: number; y: number }): { dx: number; dy: number; v: number | null; h: number | null } {
  const best = (edges: number[], targets: number[], d: number, near: number) => {
    let by = 0, line: number | null = null, off = near;
    for (const e of edges) for (const t of targets) { const gap = t - (e + d); if (Math.abs(gap) < off - 1e-9) { off = Math.abs(gap); by = gap; line = t; } }
    return { d: d + by, line };
  };
  const x = best([(f.x0 + f.x1) / 2, f.x0, f.x1], to.v, dx, reach.x), y = best([(f.y0 + f.y1) / 2, f.y0, f.y1], to.h, dy, reach.y);
  return { dx: x.d, dy: y.d, v: x.line, h: y.line };
}
