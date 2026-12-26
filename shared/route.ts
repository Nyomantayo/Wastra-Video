/** Letak di sepanjang rute perjalanan pada tiap saat video, dan angka yang ditampilkan dari sana. */
import type { Overlay, Project, Route } from './project.ts';
import { layoutClips, toSourceTime } from './timeline.ts';

export interface RouteNow { lat: number; lon: number; ele: number | null; /** km/jam; null bila jejaknya tidak mencatat waktu */ speed: number | null; km: number; climb: number; /** detik sejak awal jejak */ sec: number; place: string }
/** Rute yang sudah terhubung ke satu overlay: `at(detik sejak overlay tampil)`. */
export interface Live { route: Route; at: (local: number) => RouteNow; /** mengikuti jam rekaman, bukan dibagi rata */ clocked: boolean }
export type TimedMedia = (id: string) => { recordedAt?: number } | undefined;

/** Kolom ke-`by` harus naik (0 = detik, 5 = km). */
export function routeAt(r: Route, by: 0 | 5, v: number): RouteNow {
  const p = r.points;
  let a = 0, b = p.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (p[m]![by] <= v) a = m; else b = m; }
  const x = p[a]!, y = p[b]!, k = y[by] > x[by] ? Math.max(0, Math.min(1, (v - x[by]) / (y[by] - x[by]))) : 0, mix = (i: number) => (x[i] as number) + ((y[i] as number) - (x[i] as number)) * k, km = mix(5);
  return { lat: mix(1), lon: mix(2), ele: x[3] === null || y[3] === null ? null : mix(3), speed: r.start === null ? null : mix(4), km, climb: mix(6), sec: mix(0), place: r.places.findLast((q) => q.km <= km + 0.03)?.name ?? '' };
}
export const routeKm = (r: Route) => r.points.at(-1)![5];

/**
 * Detik unix pada waktu timeline t menurut jam rekaman klip yang sedang tampil. Klip tanpa catatan jam (foto, layar)
 * menahan jam klip sebelumnya; null = tidak ada klip yang punya catatan jam.
 */
export function clockOf(clips: Project['clips'], media: TimedMedia): ((t: number) => number) | null {
  const timed = layoutClips(clips).filter((p) => media(p.clip.mediaId)?.recordedAt !== undefined);
  if (!timed.length) return null;
  return (t) => { const p = timed.findLast((x) => x.start <= t) ?? timed[0]!; return media(p.clip.mediaId)!.recordedAt! + toSourceTime(p, Math.max(p.start, Math.min(p.end, t))); };
}
export function liveOf(p: Pick<Project, 'clips'> & Partial<Pick<Project, 'routes'>>, o: Overlay, media: TimedMedia): Live | null {
  const link = o.type === 'text' || o.type === 'shape' ? o.route : null, route = link && p.routes?.find((r) => r.id === link.id);
  if (!route) return null;
  const clock = link.by === 'clock' && route.start !== null ? clockOf(p.clips, media) : null, total = routeKm(route);
  return { route, clocked: !!clock, at: clock ? (local) => routeAt(route, 0, clock(o.start + local) + route.offset - route.start!) : (local) => routeAt(route, 5, total * Math.max(0, Math.min(1, local / o.duration))) };
}

// ---------- angka di dalam teks ----------
export const ROUTE_TOKENS = { kecepatan: 'Kecepatan (km/jam)', tinggi: 'Ketinggian (meter)', jarak: 'Jarak tempuh (km)', sisa: 'Sisa jarak (km)', naik: 'Total menanjak (meter)', jam: 'Jam', tempat: 'Nama tempat terakhir' } as const;
export type RouteToken = keyof typeof ROUTE_TOKENS;
const whole = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, '.'), far = (km: number) => (km < 100 ? (Math.floor(km * 10 + 1e-6) / 10).toFixed(1).replace('.', ',') : whole(km));
const two = (v: number) => String(v).padStart(2, '0');
function valuesOf(r: Route, n: RouteNow): Record<RouteToken, string> {
  const clock = r.start === null ? null : (((Math.floor((r.start + n.sec) / 60) + r.zone) % 1440) + 1440) % 1440;
  return { kecepatan: n.speed === null ? '-' : whole(n.speed), tinggi: n.ele === null ? '-' : whole(n.ele), jarak: far(n.km), sisa: far(Math.max(0, routeKm(r) - n.km)), naik: n.ele === null ? '-' : whole(n.climb), jam: clock === null ? '--:--' : `${two(Math.floor(clock / 60))}:${two(clock % 60)}`, tempat: n.place };
}
/** Dibaca dua kali sedetik: angka yang berganti tiap bingkai tidak sempat dibaca. */
export const liveValues = (l: Live, local: number) => valuesOf(l.route, l.at(Math.floor(local * 2 + 1e-6) / 2));
/** Tulisan terpanjang untuk tiap angka sepanjang rute, supaya kotaknya tidak berubah lebar. */
export function widestValues(l: Live): Record<RouteToken, string> {
  const out = valuesOf(l.route, routeAt(l.route, 0, 0)), longer = (k: RouteToken, v: string) => { if (v.length > out[k].length) out[k] = v; };
  for (const p of l.route.points) { const v = valuesOf(l.route, { lat: 0, lon: 0, ele: p[3], speed: l.route.start === null ? null : p[4], km: p[5], climb: p[6], sec: p[0], place: '' }); for (const k in v) longer(k as RouteToken, v[k as RouteToken]); }
  for (const p of l.route.places) longer('tempat', p.name);
  return out;
}

// ---------- menyamakan jam ----------
/**
 * Banyak kamera menulis jam setempat seolah-olah jam UTC, jadi rekamannya meleset sebanyak zona waktu. Dicari geseran jam bulat
 * (atau setengah jam) yang membuat paling banyak rekaman jatuh di dalam jejak; 0 menang bila sama baiknya.
 */
export function guessOffset(r: Pick<Route, 'start' | 'points' | 'zone'>, spans: readonly Span[]): { offset: number; covered: number } {
  if (r.start === null) return { offset: 0, covered: 0 };
  const a = r.start, b = a + r.points.at(-1)![0], total = spans.reduce((s, x) => s + Math.max(0.1, x.to - x.from), 0);
  const cover = (d: number) => spans.reduce((s, x) => s + Math.max(0, Math.min(b, x.to + d) - Math.max(a, x.from + d)), 0) / (total || 1);
  // Zona waktu komputer ini dicoba lebih dulu daripada geseran lain yang kebetulan sama baiknya.
  const tries = [0, -r.zone * 60, r.zone * 60];
  for (let h = 0.5; h <= 14; h += 0.5) tries.push(-h * 3600, h * 3600);
  let best = { offset: 0, covered: cover(0) };
  for (const d of tries) { const c = cover(d); if (c > best.covered + 0.02) best = { offset: d || 0, covered: c }; }
  return best;
}
export type Span = { from: number; to: number };
/** Rentang jam nyata tiap klip di timeline. */
export const spansOf = (clips: Project['clips'], media: TimedMedia): Span[] => clips.flatMap((c) => { const at = media(c.mediaId)?.recordedAt; return at === undefined ? [] : [{ from: at + c.in, to: at + c.out }]; });
/** Bagian rekaman yang jamnya ada di dalam jejak, 0..1; null = tidak ada jam yang bisa dicocokkan. */
export function coverOf(r: Route, spans: readonly Span[]): number | null {
  if (r.start === null || !spans.length) return null;
  const b = r.start + r.points.at(-1)![0], total = spans.reduce((s, x) => s + x.to - x.from, 0);
  return total > 0 ? spans.reduce((s, x) => s + Math.max(0, Math.min(b, x.to + r.offset) - Math.max(r.start!, x.from + r.offset)), 0) / total : null;
}

// ---------- pemasangan ----------
export const ROUTE_PARTS = { map: 'Peta rute', profile: 'Naik turun jalur', kecepatan: 'Kecepatan', tinggi: 'Ketinggian', jarak: 'Jarak tempuh', naik: 'Total menanjak', jam: 'Jam', tempat: 'Nama tempat' } as const;
export type RoutePart = keyof typeof ROUTE_PARTS;
const LINES: Partial<Record<RoutePart, string>> = { kecepatan: '{kecepatan} km/jam', tinggi: '{tinggi} m di atas laut', jarak: '{jarak} km ditempuh', naik: '{naik} m menanjak', jam: 'Pukul {jam}', tempat: '{tempat}' };
/** Overlay siap pasang di pojok kiri bawah (video tegak: kiri atas, karena bagian bawahnya tertutup tombol aplikasi). */
export function routeOverlays(canvas: { width: number; height: number }, link: { id: string; by: 'clock' | 'even' }, parts: readonly RoutePart[], at: { start: number; duration: number; group: string }) {
  const { width: W, height: H } = canvas, S = Math.min(W, H), tall = H > W, edge = 0.06, step = 0.078, look = { route: link, start: at.start, duration: at.duration, group: at.group, groupName: 'Rute', animIn: 'fade', animOut: 'fade' } as const, out = [];
  const map = parts.includes('map'), profile = parts.includes('profile'), mw = 0.4, mh = 0.4, ph = 0.2, wide = 0.62, gap = 0.03;
  // Semua ukuran dalam pecahan sisi terpendek, dihitung dari pojoknya.
  const lines = parts.filter((p) => LINES[p]), total = Math.max(map ? mh : 0, lines.length * step) + (profile ? ph + gap : 0), top = tall ? 0.24 * (H / S) : H / S - edge - total, x = (v: number) => (v * S) / W, y = (v: number) => (v * S) / H;
  const card = { type: 'shape', fill: '#14201f', fillOpacity: 0.72, motifColor: '#ffffff', stroke: '#f2b632', strokeWidth: 0.009, radius: 0.08 } as const;
  if (map) out.push({ ...look, ...card, animIn: 'draw' as const, shape: 'route' as const, width: mw, height: mh, x: x(edge + mw / 2), y: y(top + mh / 2) });
  if (profile) out.push({ ...look, ...card, animIn: 'draw' as const, shape: 'profile' as const, width: wide, height: ph, x: x(edge + wide / 2), y: y(top + total - ph / 2) });
  const base = profile ? total - ph - gap : total;
  // Kotaknya sewarna kartu peta: angka putih saja hilang di atas langit yang terang.
  lines.forEach((p, i) => out.push({ ...look, type: 'text' as const, text: LINES[p]!, origin: 'left' as const, align: 'left' as const, size: 0.044, boxColor: card.fill, boxOpacity: card.fillOpacity, boxPadY: 0.18, x: x(edge + (map ? mw + 0.03 : 0)), y: y(top + base - (lines.length - i - 0.5) * step) }));
  return out;
}
