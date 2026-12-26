/** Grup overlay: beberapa teks, bentuk, dan gambar yang dipindahkan, diperbesar, diberi warna, dan dihapus bersama. */
import type { Overlay } from './project.ts';

export const groupOf = (list: readonly Overlay[], group: string | null | undefined) => (group ? list.filter((o) => o.group === group) : []);
export const groupSpan = (list: readonly Overlay[]) => { const start = Math.min(...list.map((o) => o.start)); return { start, duration: Math.max(...list.map((o) => o.start + o.duration)) - start }; };

const HEX = /^#[0-9a-f]{6}$/i;
/** Jalankan fn untuk tiap warna di dalam overlay, sedalam apa pun letaknya. */
function eachColor(v: unknown, fn: (hex: string) => string): unknown {
  if (typeof v === 'string') return HEX.test(v) ? fn(v.toLowerCase()) : v;
  if (Array.isArray(v)) return v.map((x) => eachColor(x, fn));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'text' || k === 'groupName' ? x : eachColor(x, fn)]));
  return v;
}
/** Warna yang benar-benar terlihat pada sebuah overlay; pengaturan yang tidak terpakai (mis. warna motif tanpa motif) dilewati. */
export function colorsOf(o: Overlay): string[] {
  const out: string[] = [], look: Partial<Record<string, unknown>> = o.type === 'text' ? { a: o.color, b: o.gradient, c: o.boxColor, d: o.outline, e: o.glow, f: o.accent, g: o.letters.loop === 'sweep' || o.letters.loop === 'karaoke' ? o.letters.color : null }
    : o.type === 'shape' ? { a: o.fill, b: o.fill && o.fillTo, c: o.stroke, d: o.motif && o.motifColor } : o.type === 'video' ? { a: o.border?.color } : {};
  eachColor(look, (c) => { if (!out.includes(c)) out.push(c); return c; });
  return out;
}
export const palette = (list: readonly Overlay[]) => { const n = new Map<string, number>(); for (const o of list) for (const c of colorsOf(o)) n.set(c, (n.get(c) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c); };
export const recolor = <T extends Overlay>(o: T, from: string, to: string): T => eachColor(o, (c) => (c === from.toLowerCase() ? to : c)) as T;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), round = (v: number) => Math.round(v * 1e5) / 1e5;
/** Letak yang diizinkan skema: boleh sedikit di luar layar. */
const spot = (v: number) => clamp(round(v), -0.5, 1.5);
/** Besar satu overlay dikali k terhadap titik px, py (pecahan layar). */
export function scaleOverlay<T extends Overlay>(o: T, k: number, px: number, py: number): T {
  const n = { ...o, x: spot(px + (o.x - px) * k), y: spot(py + (o.y - py) * k), keys: o.keys.map((q) => ({ ...q, x: spot(px + (q.x - px) * k), y: spot(py + (q.y - py) * k) })) } as T;
  if (n.type === 'text') { n.size = round(clamp(n.size * k, 0.01, 0.5)); n.maxWidth = round(clamp(n.maxWidth * k, 0.1, 1)); }
  else if (n.type === 'shape') { n.width = round(clamp(n.width * k, 0.005, 8)); n.height = round(clamp(n.height * k, 0.002, 8)); n.strokeWidth = round(clamp(n.strokeWidth * k, 0, 0.3)); n.motifSize = round(clamp(n.motifSize * k, 0.01, 1)); }
  else n.width = round(clamp(n.width * k, 0.02, 2));
  return n;
}
export const shiftOverlay = <T extends Overlay>(o: T, dx: number, dy: number): T => ({ ...o, x: spot(o.x + dx), y: spot(o.y + dy), keys: o.keys.map((k) => ({ ...k, x: spot(k.x + dx), y: spot(k.y + dy) })) });
/** Waktu baru untuk seluruh grup: jarak masuk tiap bagian tetap, dan yang selesai bersama grup tetap selesai bersama. */
export function retimeGroup(list: readonly Overlay[], start: number, duration: number): Map<string, { start: number; duration: number }> {
  const old = groupSpan(list), end = start + duration;
  // Hanya digeser: jarak dan lama tiap bagian tidak disentuh sama sekali.
  if (Math.abs(duration - old.duration) < 1e-4) return new Map(list.map((o) => [o.id, { start: round(Math.max(0, o.start + start - old.start)), duration: o.duration }]));
  return new Map(list.map((o) => {
    const from = start + Math.min(o.start - old.start, Math.max(0, duration - 0.3)), last = o.start + o.duration > old.start + old.duration - 0.06;
    return [o.id, { start: round(from), duration: round(Math.max(0.1, (last ? end : Math.min(end, from + o.duration)) - from)) }];
  }));
}
