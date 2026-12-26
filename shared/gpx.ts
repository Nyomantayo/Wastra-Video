/**
 * Membaca jejak perjalanan: GPX dari jam tangan, ponsel, atau alat GPS, dan KML yang digambar di Google My Maps.
 * Ditulis sebagai pencari tag biasa, bukan DOMParser, supaya jalan di server dan di browser dengan hasil yang sama.
 */
import type { Route, RoutePoint } from './project.ts';

export interface Fix { lat: number; lon: number; ele: number | null; /** detik unix */ t: number | null }
export interface Trail { name: string; points: Fix[]; places: { name: string; lat: number; lon: number }[] }
/** Titik yang disimpan di proyek. Lebih rapat dari ini tidak terlihat bedanya pada peta seukuran layar. */
export const ROUTE_POINTS = 1000;
export const ROUTE_PLACES = 60;

const RAD = Math.PI / 180;
/** Jarak dua titik di permukaan bumi, meter. */
export function meters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const s = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(s)));
}
/** Dipakai untuk nama, jadi yang kepanjangan tidak perlu diolah. */
const plain = (s: string) => s.slice(0, 2000).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&#(x?)([0-9a-f]+);/gi, (_, x: string, n: string) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
/**
 * Isi setiap elemen `tag` (boleh beberapa nama, dipisah |). Penutupnya dicari sekali per elemen dan hanya maju: file yang terpotong
 * atau rusak tidak membuat pencariannya mengulang sampai akhir file untuk setiap titik.
 */
function* each(xml: string, tag: string): Generator<{ tag: string; head: string; body: string }> {
  const open = new RegExp(`<(?:[\\w.-]+:)?(${tag})\\b((?:[^<>"']|"[^"]*"|'[^']*')*)>`, 'g'), lost = new Set<string>();
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    const [, name, head] = m as unknown as [string, string, string];
    if (head.endsWith('/')) { yield { tag: name, head, body: '' }; continue; }
    if (lost.has(name)) continue;
    const close = new RegExp(`</(?:[\\w.-]+:)?${name}\\s*>`, 'g');
    close.lastIndex = open.lastIndex;
    const end = close.exec(xml);
    if (!end) { lost.add(name); continue; }
    yield { tag: name, head, body: xml.slice(open.lastIndex, end.index) };
    open.lastIndex = close.lastIndex;
  }
}
const inside = (xml: string, tag: string) => { for (const x of each(xml, tag)) if (!x.head.endsWith('/')) return x.body; return undefined; };
const number = (s: string | undefined) => { const v = s === undefined ? NaN : parseFloat(s); return Number.isFinite(v) ? v : null; };
const moment = (s: string | undefined) => { const v = s ? Date.parse(s.trim()) : NaN; return Number.isFinite(v) ? v / 1000 : null; };
const onEarth = (lat: number | null, lon: number | null): lat is number => lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

export function readTrail(xml: string): Trail {
  const points: Fix[] = [], places: Trail['places'] = [];
  if (/<(?:[\w.-]+:)?kml\b/i.test(xml)) {
    for (const { body: mark } of each(xml, 'Placemark')) {
      const name = plain(inside(mark, 'name') ?? ''), line = inside(mark, 'LineString'), dot = inside(mark, 'Point');
      for (const c of (line ? inside(line, 'coordinates') ?? '' : '').trim().split(/\s+/)) { const [lon, lat, ele] = c.split(',').map((v) => number(v)); if (onEarth(lat ?? null, lon ?? null)) points.push({ lat: lat!, lon: lon!, ele: ele || null, t: null }); }
      const when = [...mark.matchAll(/<when>([^<]*)<\/when>/g)], at = [...mark.matchAll(/<gx:coord>([^<]*)<\/gx:coord>/g)];
      at.forEach((c, i) => { const [lon, lat, ele] = c[1]!.trim().split(/\s+/).map((v) => number(v)); if (onEarth(lat ?? null, lon ?? null)) points.push({ lat: lat!, lon: lon!, ele: ele ?? null, t: moment(when[i]?.[1]) }); });
      if (dot && name) { const [lon, lat] = (inside(dot, 'coordinates') ?? '').trim().split(',').map((v) => number(v)); if (onEarth(lat ?? null, lon ?? null)) places.push({ name, lat: lat!, lon: lon! }); }
    }
    return { name: plain(inside(xml.replace(/<(?:Placemark|Folder)\b[\s\S]*$/, ''), 'name') ?? ''), points, places };
  }
  const found: Record<'trkpt' | 'rtept', Fix[]> = { trkpt: [], rtept: [] };
  for (const { tag, head, body } of each(xml, 'trkpt|rtept|wpt')) {
    const of = (k: string) => number(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)`).exec(head)?.[1]), lat = of('lat'), lon = of('lon'), name = tag === 'trkpt' ? '' : plain(inside(body, 'name') ?? '');
    if (!onEarth(lat, lon)) continue;
    if (tag !== 'wpt') found[tag as 'trkpt'].push({ lat, lon: lon!, ele: number(inside(body, 'ele')), t: moment(inside(body, 'time')) });
    if (name) places.push({ name, lat, lon: lon! });
  }
  const line = found.trkpt.length > 1 ? found.trkpt : found.rtept;
  return { name: plain(inside(inside(xml, 'trk') ?? '', 'name') ?? inside(inside(xml, 'rte') ?? '', 'name') ?? inside(inside(xml, 'metadata') ?? '', 'name') ?? ''), points: line, places };
}

/** Rata-rata nilai di sekitar tiap titik dalam jendela +-`half` menurut `at` (harus naik). */
function around(v: readonly number[], at: readonly number[], half: number): number[] {
  const out: number[] = [];
  let a = 0, b = 0, sum = 0;
  for (let i = 0; i < v.length; i++) {
    while (b < v.length && at[b]! <= at[i]! + half) sum += v[b++]!;
    while (at[a]! < at[i]! - half) sum -= v[a++]!;
    out.push(sum / (b - a));
  }
  return out;
}
export class TrailError extends Error {}
/**
 * Jejak mentah -> rute siap pakai. Jarak, laju, dan ketinggian dihitung dari semua titik, baru sesudah itu titiknya dijarangkan.
 * GPS yang diam tetap bergeser beberapa meter; tanpa penyaring, berhenti makan siang menambah ratusan meter.
 */
export function makeRoute(trail: Trail, name: string, zone = 0): Omit<Route, 'id'> {
  let p = trail.points;
  const timed = p.length > 1 && p.filter((x) => x.t !== null).length > p.length * 0.9;
  if (timed) { let last = -Infinity; p = p.filter((x) => { if (x.t === null || x.t <= last) return false; last = x.t; return true; }); }
  // Satu titik yang melompat jauh lalu kembali adalah salah baca satelit, bukan perjalanan.
  p = p.filter((x, i) => { const a = p[i - 1], b = p[i + 1]; if (!a || !b) return true; const out = meters(a, x), back = meters(x, b), direct = meters(a, b); return !(out > 60 && back > 60 && direct < Math.min(out, back) * 0.35 && (!timed || out / (x.t! - a.t!) > 25)); });
  if (p.length < 2) throw new TrailError('File ini tidak berisi jejak perjalanan. Yang diperlukan adalah jejak (track), bukan hanya titik lokasi.');
  const n = p.length, start = timed ? p[0]!.t! : null, t = p.map((x) => (timed ? x.t! - start! : 0)), at = timed ? t : p.map((_, i) => i);

  const run = new Array<number>(n).fill(0);
  if (!timed) for (let i = 1; i < n; i++) run[i] = run[i - 1]! + meters(p[i - 1]!, p[i]!);
  else {
    let from = 0;
    for (let i = 1; i < n; i++) {
      const d = meters(p[from]!, p[i]!);
      if (d < 4 && i < n - 1) continue;
      for (let k = from + 1; k <= i; k++) run[k] = run[from]! + (d * (t[k]! - t[from]!)) / (t[i]! - t[from]!);
      from = i;
    }
  }
  if (run[n - 1]! < 10) throw new TrailError('Jejak ini tidak berpindah tempat, jadi tidak ada rute yang bisa digambar.');
  const speed = t.map((x, i) => {
    if (!timed) return 0;
    let a = i, b = i;
    while (a > 0 && x - t[a]! < 4) a--;
    while (b < n - 1 && t[b]! - x < 4) b++;
    return t[b]! > t[a]! ? ((run[b]! - run[a]!) / (t[b]! - t[a]!)) * 3.6 : 0;
  });

  const high = p.filter((x) => x.ele !== null).length > n * 0.5;
  let ele: number[] | null = null;
  const climb = new Array<number>(n).fill(0);
  if (high) {
    let last = p.find((x) => x.ele !== null)!.ele!;
    ele = around(p.map((x) => (last = x.ele ?? last)), at, timed ? 12 : 1);
    // Naik turun di bawah tiga meter dianggap getaran alatnya.
    let low = ele[0]!, sum = 0;
    ele.forEach((e, i) => { if (e < low) low = e; else if (e > low + 3) { sum += e - low; low = e; } climb[i] = sum; });
  }

  // Titik dijarangkan merata menurut gabungan waktu dan jarak: belokan tetap ada, dan saat berhenti pun jamnya tetap benar.
  const span = at[n - 1]! || 1, far = run[n - 1]!, keep: number[] = [];
  if (n <= ROUTE_POINTS) for (let i = 0; i < n; i++) keep.push(i);
  else for (let i = 0, next = 0; i < n; i++) { const k = (at[i]! / span + run[i]! / far) / 2; if (k >= next || i === n - 1) { keep.push(i); next = Math.max(next, Math.floor(k * (ROUTE_POINTS - 2))/ (ROUTE_POINTS - 2)) + 1 / (ROUTE_POINTS - 2); } }
  const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
  const points = keep.map((i): RoutePoint => [round(t[i]!, 1), round(p[i]!.lat, 6), round(p[i]!.lon, 6), ele ? round(ele[i]!, 1) : null, round(speed[i]!, 1), round(run[i]! / 1000, 4), Math.round(climb[i]!)]);
  const places = trail.places.flatMap((x) => { const near = nearest(points, x); return near.away < 400 ? [{ name: x.name.slice(0, 60), km: near.km }] : []; }).sort((a, b) => a.km - b.km).slice(0, ROUTE_PLACES);
  return { name: (name || trail.name || 'Rute').slice(0, 120), start, zone, offset: 0, points, places };
}
/** Tempat di sepanjang rute yang paling dekat dengan sebuah titik. */
export function nearest(points: readonly RoutePoint[], x: { lat: number; lon: number }): { km: number; away: number } {
  const c = Math.cos(x.lat * RAD), at = (p: RoutePoint) => [(p[2] - x.lon) * c * 111320, (p[1] - x.lat) * 111320] as const;
  let best = { km: 0, away: Infinity };
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = at(points[i - 1]!), [bx, by] = at(points[i]!), dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, k = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, away = Math.hypot(ax + k * dx, ay + k * dy);
    if (away < best.away) best = { km: Math.round((points[i - 1]![5] + k * (points[i]![5] - points[i - 1]![5])) * 1000) / 1000, away };
  }
  return best;
}
/** GPX dari rute, untuk alat lain yang memerlukannya (mis. Google Street View). `from` dan `to` dalam detik unix. */
export function writeGpx(name: string, points: readonly Fix[]): string {
  const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Wastra Video" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${safe(name)}</name><trkseg>\n${points.map((p) => `<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${p.ele === null ? '' : `<ele>${p.ele.toFixed(1)}</ele>`}${p.t === null ? '' : `<time>${new Date(p.t * 1000).toISOString()}</time>`}</trkpt>`).join('\n')}\n</trkseg></trk>\n</gpx>\n`;
}
