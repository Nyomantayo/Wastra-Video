/** Garis luar semua bentuk sebagai rangkaian titik, supaya bisa "digambar" sebagian (0..1) dengan cara yang sama di preview dan ekspor. */
import { easeOut, gradient, shadowOnly, type Pen } from './pen.ts';
import { drawMotif } from './motif.ts';
import { TOUR_ICONS } from './icons.ts';
import { QR_QUIET, qrOf, type Qr } from './qr.ts';
import type { Cutout, ShapeOverlay } from './project.ts';

export type Pt = [number, number];
export interface Line { p: Pt[]; closed: boolean }
export type ShapeName = ShapeOverlay['shape'];
export const SHAPE_LABELS: Record<ShapeName, string> = {
  rect: 'Kotak', ellipse: 'Lingkaran', line: 'Garis', arrow: 'Panah', spotlight: 'Sorotan', scribble: 'Lingkari', underline: 'Garis bawah', bubble: 'Balon ucapan', star: 'Bintang', triangle: 'Segitiga', polygon: 'Segi banyak', heart: 'Hati',
  burst: 'Ledakan', ribbon: 'Pita', frame: 'Bingkai', progress: 'Bilah kemajuan', ring: 'Cincin waktu', thumb: 'Jempol', bell: 'Lonceng', pin: 'Lokasi', check: 'Centang', cross: 'Silang', play: 'Putar', cursor: 'Kursor',
  doodle: 'Panah coretan', alert: 'Tanda seru', clock: 'Jam', tag: 'Harga', ticket: 'Tiket', parking: 'Parkir', toilet: 'Toilet', wifi: 'Wifi', camera: 'Kamera', food: 'Makanan', bed: 'Kamar', phone: 'Ponsel', info: 'Info', mosque: 'Musala', bag: 'Belanja', mountain: 'Gunung', wave: 'Air', sun: 'Matahari', leaf: 'Daun', qr: 'Kode QR', route: 'Peta rute', profile: 'Naik turun jalur',
};
export const MASK_LABELS: Record<Cutout, string> = { none: 'Utuh', circle: 'Lingkaran', heart: 'Hati', star: 'Bintang', hexagon: 'Segi enam', diamond: 'Ketupat', blob: 'Gumpalan', arch: 'Gapura' };
/** Bentuk yang hanya berupa garis; tidak punya bagian dalam. */
export const isStroke = (s: ShapeName) => s === 'line' || s === 'arrow' || s === 'scribble' || s === 'underline' || s === 'doodle';

const TAU = Math.PI * 2;
/** Jumlah ruas lengkungan supaya selisihnya dari lingkaran asli di bawah 0,1 piksel. */
const parts = (r: number, arc = TAU) => Math.max(6, Math.ceil(arc / Math.acos(1 - Math.min(0.5, 0.1 / Math.max(0.2, r))) / 2));
function arc(out: Pt[], cx: number, cy: number, rx: number, ry: number, from: number, to: number): void {
  const n = parts(Math.max(rx, ry), Math.abs(to - from));
  for (let i = 0; i <= n; i++) { const a = from + ((to - from) * i) / n; out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
}
export function roundBox(w: number, h: number, r: number): Pt[] {
  const x = w / 2, y = h / 2, k = Math.min(r, x, y);
  if (k < 0.05) return [[-x, -y], [x, -y], [x, y], [-x, y]];
  const p: Pt[] = [];
  arc(p, x - k, -y + k, k, k, -TAU / 4, 0); arc(p, x - k, y - k, k, k, 0, TAU / 4); arc(p, -x + k, y - k, k, k, TAU / 4, TAU / 2); arc(p, -x + k, -y + k, k, k, TAU / 2, TAU * 0.75);
  return p;
}
const spikes = (n: number, w: number, h: number, inner: number): Pt[] => Array.from({ length: n * 2 }, (_, i) => { const a = (i * Math.PI) / n - Math.PI / 2, r = i % 2 ? inner : 1; return [(Math.cos(a) * r * w) / 2, (Math.sin(a) * r * h) / 2]; });
/** Rentangkan titik-titik supaya pas memenuhi kotak w x h. */
function fit(p: Pt[], w: number, h: number): Pt[] {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return p.map(([x, y]) => [((x - x0) / (x1 - x0) - 0.5) * w, ((y - y0) / (y1 - y0) - 0.5) * h]);
}
const heart = (w: number, h: number): Pt[] => { const n = Math.max(48, parts(Math.max(w, h))); return fit(Array.from({ length: n }, (_, i) => { const t = (i / n) * TAU; return [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]; }), w, h); };
const blob = (w: number, h: number): Pt[] => { const n = Math.max(64, parts(Math.max(w, h))); return fit(Array.from({ length: n }, (_, i) => { const t = (i / n) * TAU, r = 1 + 0.13 * Math.sin(3 * t + 0.6) + 0.07 * Math.sin(5 * t + 2.1); return [Math.cos(t) * r, Math.sin(t) * r]; }), w, h); };

export function maskLines(m: Cutout, w: number, h: number): Pt[] {
  if (m === 'circle') { const p: Pt[] = []; arc(p, 0, 0, w / 2, h / 2, 0, TAU); return p; }
  if (m === 'heart') return heart(w, h);
  if (m === 'star') return fit(spikes(5, w, h, 0.5), w, h);
  if (m === 'hexagon') return [[-w / 4, -h / 2], [w / 4, -h / 2], [w / 2, 0], [w / 4, h / 2], [-w / 4, h / 2], [-w / 2, 0]];
  if (m === 'diamond') return [[0, -h / 2], [w / 2, 0], [0, h / 2], [-w / 2, 0]];
  if (m === 'blob') return blob(w, h);
  if (m === 'arch') { const p: Pt[] = [[-w / 2, h / 2]], r = Math.min(w / 2, h); arc(p, 0, -h / 2 + r, w / 2, r, Math.PI, TAU); p.push([w / 2, h / 2]); return p; }
  return roundBox(w, h, 0);
}

// ---------- ikon buatan sendiri, kotak 24 x 24 ----------
const ICONS: Partial<Record<ShapeName, string>> = {
  ...TOUR_ICONS,
  thumb: 'M2.6 10 L5.4 10 Q6 10 6 10.6 L6 20.4 Q6 21 5.4 21 L2.6 21 Q2 21 2 20.4 L2 10.6 Q2 10 2.6 10 Z M8 10.2 C9.8 8.6 11.4 6 11.9 3.2 C12.1 2.2 12.9 1.6 13.8 1.8 C15.4 2.1 16.2 3.6 16 5.2 C15.9 6.5 15.5 7.8 15.1 9 L20 9 C21.4 9 22.3 10.2 22 11.5 L20.2 19 C19.9 20.2 18.9 21 17.7 21 L10.5 21 C9.5 21 8.7 20.7 8 20.2 Z',
  bell: 'M12 2 C12.9 2 13.6 2.7 13.6 3.6 L13.6 4.3 C16.7 5 18.9 7.7 18.9 11 L18.9 15 L20.7 17.3 C21.1 17.9 20.7 18.6 20 18.6 L4 18.6 C3.3 18.6 2.9 17.9 3.3 17.3 L5.1 15 L5.1 11 C5.1 7.7 7.3 5 10.4 4.3 L10.4 3.6 C10.4 2.7 11.1 2 12 2 Z M9.3 19.9 L14.7 19.9 C14.5 21.4 13.4 22.3 12 22.3 C10.6 22.3 9.5 21.4 9.3 19.9 Z',
  pin: 'M12 1.6 C7.5 1.6 4.2 4.9 4.2 9.2 C4.2 14.5 10 19.6 12 22.4 C14 19.6 19.8 14.5 19.8 9.2 C19.8 4.9 16.5 1.6 12 1.6 Z M12 6.2 C13.7 6.2 15 7.5 15 9.2 C15 10.9 13.7 12.2 12 12.2 C10.3 12.2 9 10.9 9 9.2 C9 7.5 10.3 6.2 12 6.2 Z',
  check: 'M2.6 12.8 L5.6 9.8 L9.9 14.1 L18.4 5.1 L21.4 8.1 L9.9 20.1 Z',
  cross: 'M5.6 2.8 L12 9.2 L18.4 2.8 L21.2 5.6 L14.8 12 L21.2 18.4 L18.4 21.2 L12 14.8 L5.6 21.2 L2.8 18.4 L9.2 12 L2.8 5.6 Z',
  play: 'M6.4 3.4 C5.7 3 5 3.4 5 4.2 L5 19.8 C5 20.6 5.7 21 6.4 20.6 L20 12.9 C20.7 12.5 20.7 11.5 20 11.1 Z',
  cursor: 'M5 2 L5 19.4 L9.3 15.4 L12 21.8 L15 20.5 L12.3 14.3 L18.2 14 Z',
};
/** Perintah M, L, Q, C, Z mutlak saja; lengkungan dipecah menjadi ruas pendek. */
function readPath(d: string, w: number, h: number): Line[] {
  const out: Line[] = [], n = Math.max(6, Math.ceil(Math.sqrt(Math.max(w, h)) * 1.2));
  let cur: Pt[] = [];
  const px = (x: number, y: number): Pt => [(x / 24 - 0.5) * w, (y / 24 - 0.5) * h];
  for (const [, cmd, rest] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const v = (rest!.match(/-?[\d.]+/g) ?? []).map(Number), q: Pt[] = [];
    for (let i = 0; i + 1 < v.length; i += 2) q.push(px(v[i]!, v[i + 1]!));
    if (cmd === 'M') cur = [q[0]!];
    else if (cmd === 'L') cur.push(q[0]!);
    else if (cmd === 'Z') out.push({ p: cur, closed: true });
    else {
      const a = cur.at(-1)!;
      for (let i = 1; i <= n; i++) {
        const t = i / n, u = 1 - t, mix = (k: 0 | 1) => (cmd === 'Q' ? u * u * a[k] + 2 * u * t * q[0]![k] + t * t * q[1]![k] : u ** 3 * a[k] + 3 * u * u * t * q[0]![k] + 3 * u * t * t * q[1]![k] + t ** 3 * q[2]![k]);
        cur.push([mix(0), mix(1)]);
      }
    }
  }
  return out;
}

type Look = Pick<ShapeOverlay, 'shape' | 'radius' | 'points' | 'bend' | 'tail'>;
/** Garis luar bentuk selebar w dan setinggi h piksel, berpusat di 0,0. */
export function shapeLines(o: Look, w: number, h: number): Line[] {
  const box = Math.min(w, h), one = (p: Pt[], closed = true): Line[] => [{ p, closed }];
  switch (o.shape) {
    case 'ellipse': return one(maskLines('circle', w, h));
    case 'ring': { const p: Pt[] = []; arc(p, 0, 0, w / 2, h / 2, -TAU / 4, TAU * 0.75); return one(p, false); }
    case 'spotlight': return one(o.radius >= 0.5 ? maskLines('circle', w, h) : roundBox(w, h, o.radius * box));
    case 'star': return one(fit(spikes(o.points, w, h, 0.46), w, h));
    case 'burst': return one(spikes(o.points, w, h, 0.8));
    case 'triangle': return one([[0, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]);
    case 'polygon': return one(fit(Array.from({ length: o.points }, (_, i): Pt => { const a = (i * TAU) / o.points - TAU / 4; return [Math.cos(a), Math.sin(a)]; }), w, h));
    case 'heart': return one(heart(w, h));
    case 'ribbon': { const n = Math.min(w / 3, h * 0.42); return one([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2 - n, 0], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2 + n, 0]]); }
    case 'line': case 'arrow': {
      const n = o.bend ? Math.max(24, parts(w)) : 1, lift = -o.bend * w;
      return one(Array.from({ length: n + 1 }, (_, i): Pt => { const t = i / n; return [(t - 0.5) * w, 2 * t * (1 - t) * lift - lift / 2]; }), false);
    }
    case 'underline': {
      const n = Math.max(40, parts(w)), a: Pt[] = [];
      for (let i = 0; i <= n; i++) { const t = i / n; a.push([(t - 0.5) * w, h * (-0.3 - 0.2 * Math.sin(t * Math.PI) + 0.05 * Math.sin(t * 9))]); }
      for (let i = 1; i <= n; i++) { const t = i / n; a.push([(0.5 - t * 0.84) * w, h * (-0.3 + 0.8 * t ** 0.6 - 0.18 * Math.sin(t * Math.PI))]); }
      return one(a, false);
    }
    case 'doodle': {
      // Batang yang membuat satu ikal, lalu dua goresan kepala yang sedikit tidak sama panjang seperti tulisan tangan.
      const p = readPath('M0.6 19.5 C5.4 23.6 12.2 21.6 14 14.4 C15.8 7.2 10.4 3 8.2 7.4 C6 11.8 13 17.2 22.8 6.2 Z', w, h)[0]!.p, tip = p.at(-1)!, back = p[p.length - 3]!, dir = Math.atan2(tip[1] - back[1], tip[0] - back[0]), wing = (d: number, r: number): Pt => [tip[0] + Math.cos(dir + d) * r * box, tip[1] + Math.sin(dir + d) * r * box];
      return [{ p, closed: false }, { p: [wing(Math.PI - 0.62, 0.34), tip, wing(Math.PI + 0.5, 0.28)], closed: false }];
    }
    case 'scribble': {
      const n = Math.max(120, parts(Math.max(w, h)) * 2), turns = 1.9;
      return one(Array.from({ length: n + 1 }, (_, i): Pt => {
        const t = i / n, a = -2.5 + t * turns * TAU, r = 0.94 + 0.06 * Math.sin(a * 1.31 + 1) - 0.1 * (1 - t) + 0.02 * Math.sin(a * 2.7);
        return [(Math.cos(a) * r * w) / 2 + (0.03 - 0.05 * t) * w, (Math.sin(a) * r * h) / 2 + (0.04 * t - 0.03) * h];
      }), false);
    }
    case 'bubble': {
      const p = roundBox(w, h, Math.max(0.02, o.radius) * box), tx = o.tail.x * w, ty = o.tail.y * h, base = Math.min(box * 0.3, w * 0.22);
      if (Math.abs(tx) < w / 2 && Math.abs(ty) < h / 2) return one(p);
      // Ekor keluar dari sisi yang menghadap ujungnya.
      const side = Math.abs(tx / w) > Math.abs(ty / h), room = side ? h / 2 - o.radius * box - base / 2 : w / 2 - o.radius * box - base / 2, c = Math.max(-Math.max(0, room), Math.min(Math.max(0, room), (side ? ty : tx) * 0.6));
      const edge = side ? Math.sign(tx) * (w / 2) : Math.sign(ty) * (h / 2), a: Pt = side ? [edge, c - base / 2] : [c - base / 2, edge], b: Pt = side ? [edge, c + base / 2] : [c + base / 2, edge];
      const on = (q: Pt, r: Pt) => (side ? Math.abs(q[0] - edge) < 0.01 && Math.abs(r[0] - edge) < 0.01 : Math.abs(q[1] - edge) < 0.01 && Math.abs(r[1] - edge) < 0.01);
      const i = p.findIndex((q, k) => on(q, p[(k + 1) % p.length]!) && Math.hypot(q[0] - p[(k + 1) % p.length]![0], q[1] - p[(k + 1) % p.length]![1]) > base);
      if (i < 0) return one(p);
      const q = p[i]!, first = Math.hypot(q[0] - a[0], q[1] - a[1]) < Math.hypot(q[0] - b[0], q[1] - b[1]);
      return one([...p.slice(0, i + 1), ...(first ? [a, [tx, ty] as Pt, b] : [b, [tx, ty] as Pt, a]), ...p.slice(i + 1)]);
    }
    default: return ICONS[o.shape] ? readPath(ICONS[o.shape]!, w, h) : one(roundBox(w, h, o.radius * box));
  }
}

export function trace(pen: Pen, lines: readonly Line[]): void {
  for (const l of lines) { l.p.forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y))); if (l.closed) pen.closePath(); }
}
const lengthOf = (p: readonly Pt[]) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]); return s; };
/** Sebagian garis, dari awal sampai pecahan k panjangnya. */
export function trim(l: Line, k: number): Line {
  if (k >= 1) return l;
  const p = l.closed ? [...l.p, l.p[0]!] : l.p, out: Pt[] = [p[0]!];
  let left = lengthOf(p) * Math.max(0, k);
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!, b = p[i]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d >= left) { const t = d ? left / d : 0; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); break; }
    out.push(b); left -= d;
  }
  return { p: out, closed: false };
}
/** Goresan kuas: tebalnya menipis di kedua ujung. */
function brush(pen: Pen, l: Line, width: number): void {
  const p = l.closed ? [...l.p, l.p[0]!] : l.p, total = lengthOf(p) || 1, left: Pt[] = [], right: Pt[] = [];
  let s = 0;
  p.forEach((q, i) => {
    const a = p[Math.max(0, i - 1)]!, b = p[Math.min(p.length - 1, i + 1)]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (i) s += Math.hypot(q[0] - p[i - 1]![0], q[1] - p[i - 1]![1]);
    const t = s / total, w = (width / 2) * (0.28 + 0.82 * Math.sin(Math.PI * Math.min(1, 0.08 + t * 0.92)) ** 0.7), nx = (-(b[1] - a[1]) / d) * w, ny = ((b[0] - a[0]) / d) * w;
    left.push([q[0] + nx, q[1] + ny]); right.push([q[0] - nx, q[1] - ny]);
  });
  pen.beginPath();
  for (let i = 1; i < left.length; i++) {
    // Ruas digambar satu per satu supaya coretan yang memotong dirinya sendiri tidak berlubang.
    pen.moveTo(...left[i - 1]!); pen.lineTo(...left[i]!); pen.lineTo(...right[i]!); pen.lineTo(...right[i - 1]!); pen.closePath();
  }
  for (const i of [0, left.length - 1]) { const r = Math.hypot(left[i]![0] - right[i]![0], left[i]![1] - right[i]![1]) / 2; pen.moveTo(p[i]![0] + r, p[i]![1]); pen.ellipse(p[i]![0], p[i]![1], r, r, 0, 0, TAU); }
  pen.fill('nonzero');
  // Celah halus antarruas ditutup garis tipis.
  pen.lineWidth = 0.6; pen.stroke();
}
function head(pen: Pen, tip: Pt, from: Pt, size: number): void {
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]), at = (d: number, r: number): Pt => [tip[0] + Math.cos(a + d) * r, tip[1] + Math.sin(a + d) * r];
  pen.beginPath();
  pen.moveTo(...at(Math.PI - 0.52, size)); pen.lineTo(...tip); pen.lineTo(...at(Math.PI + 0.52, size));
  pen.stroke();
}

/** Kode QR di atas kartu terang, termasuk pinggiran kosong yang wajib ada di sekelilingnya. */
function drawQr(pen: Pen, o: ShapeOverlay, side: number, shade: () => void, plain: () => void): void {
  let qr: Qr | null = null;
  try { qr = o.code ? qrOf(o.code) : null; } catch { /* isinya terlalu panjang: kartunya tetap tampil dan peringatannya ada di panel */ }
  const count = (qr?.size ?? 21) + QR_QUIET * 2, u = side / count, edge = side / 2;
  pen.fillStyle = o.motifColor;
  shade();
  // Sudut yang terlalu bulat akan memotong pinggiran kosongnya.
  pen.beginPath(); pen.roundRect(-edge, -edge, side, side, Math.min(o.radius * side, u * QR_QUIET)); pen.fill();
  plain();
  if (!qr) return;
  // Semua modul menjadi satu jalur, jadi tidak ada celah halus di antaranya.
  pen.fillStyle = o.fill ?? '#000000';
  pen.beginPath();
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
    if (!qr.dark[y * qr.size + x]) continue;
    let n = 1;
    while (x + n < qr.size && qr.dark[y * qr.size + x + n]) n++;
    pen.rect(-edge + (x + QR_QUIET) * u, -edge + (y + QR_QUIET) * u, n * u, u);
    x += n;
  }
  pen.fill('nonzero');
}

export interface ShapeNow { /** bagian yang sudah digambar 0..1 */ drawn: number; /** kemajuan untuk bilah dan cincin 0..1 */ progress: number }
/** Bagian di luar bentuk yang ikut tergambar (tebal garis, bayangan), piksel. */
export const shapePad = (o: ShapeOverlay, S: number) => Math.ceil(o.strokeWidth * S * (o.shape === 'arrow' ? 3.2 : 1) + (o.shadow ? 0.05 * S : 0) + 2);
export const spotSoft = (o: ShapeOverlay, S: number) => (o.soft * Math.min(o.width, o.height) * S) / 6;
/** Kotak bentuk dalam piksel (sebelum bayangan dan tebal garis); garis diberi tinggi seperlunya supaya bisa dipilih. */
export function shapeBox(o: ShapeOverlay, S: number): { width: number; height: number } {
  const w = o.width * S;
  return o.shape === 'line' || o.shape === 'arrow' ? { width: w, height: Math.max(Math.abs(o.bend) * w * 0.5, o.strokeWidth * S * (o.shape === 'arrow' ? 5 : 1)) } : { width: w, height: o.height * S };
}
/** Lubang sorotan: putih = terang seperti aslinya. Bagian luarnya digelapkan pemanggil (kernel compose_spot, atau kanvas di preview). */
export function drawHole(pen: Pen, o: ShapeOverlay, S: number): void {
  const blur = spotSoft(o, S), draw = () => { pen.beginPath(); trace(pen, shapeLines(o, o.width * S, o.height * S)); pen.fill(); };
  pen.save();
  pen.fillStyle = '#ffffff';
  // Buramnya memakai bayangan, bukan filter kanvas, karena hasilnya sama di semua browser dan di server.
  if (blur > 0.3) shadowOnly(pen, '#ffffff', blur * 2, 0, 0, draw); else draw();
  pen.restore();
}
/** Gambar bentuk berpusat di 0,0. S = sisi terpendek layar, piksel. */
export function drawShape(pen: Pen, o: ShapeOverlay, S: number, now: ShapeNow): void {
  const w = o.width * S, h = o.height * S, sw = o.strokeWidth * S, k = now.drawn, alpha = pen.globalAlpha;
  const paint = o.fill && (o.fillTo ? gradient(pen, o.fill, o.fillTo, o.fillAngle, -w / 2, -h / 2, w, h) : o.fill), motif = (x: number, y: number, size: number) => { if (o.motif && o.motifOpacity > 0) { pen.globalAlpha = alpha * o.motifOpacity; drawMotif(pen, o.motif, -x / 2, -y / 2, x / 2, y / 2, size, o.motifColor); } };
  pen.save();
  pen.lineJoin = 'round'; pen.lineCap = 'round';
  const shade = () => { if (o.shadow) { pen.shadowColor = 'rgba(0,0,0,0.45)'; pen.shadowBlur = 0.03 * S; pen.shadowOffsetY = 0.008 * S; } }, plain = () => { pen.shadowColor = 'transparent'; pen.shadowBlur = 0; pen.shadowOffsetY = 0; };
  const dash = () => pen.setLineDash(o.dash > 0 ? [Math.max(0.01, (o.dash - 1) * sw), (o.dash + 1) * sw] : []);

  if (o.shape === 'spotlight') {
    // Kegelapan di sekelilingnya digambar terpisah (drawHole); di sini hanya garis tepinya.
    if (o.stroke && sw > 0) { pen.strokeStyle = o.stroke; pen.lineWidth = sw; dash(); pen.beginPath(); trace(pen, k < 1 ? shapeLines(o, w, h).map((l) => trim(l, k)) : shapeLines(o, w, h)); pen.stroke(); }
    pen.restore();
    return;
  }
  if (o.shape === 'progress') {
    const r = o.radius * Math.min(w, h), v = Math.max(0, Math.min(1, now.progress));
    shade();
    // Alasnya memakai warna garis, isinya warna isi.
    pen.save(); pen.beginPath(); pen.roundRect(-w / 2, -h / 2, w, h, r);
    if (o.stroke) { pen.globalAlpha = alpha * 0.45; pen.fillStyle = o.stroke; pen.fill(); }
    plain(); pen.clip();
    pen.globalAlpha = alpha * o.fillOpacity;
    pen.beginPath(); pen.roundRect(-w / 2, -h / 2, w * v, h, Math.min(r, (w * v) / 2));
    if (paint) { pen.fillStyle = paint; pen.fill(); }
    pen.clip(); motif(w, h, o.motifSize * S);
    pen.restore(); pen.restore();
    return;
  }
  if (o.shape === 'qr') { pen.globalAlpha = alpha * Math.min(1, k); drawQr(pen, o, Math.min(w, h), shade, plain); pen.restore(); return; }
  const lines = shapeLines(o, w, h);
  if (o.shape === 'frame') {
    const band = o.motif ? Math.min(o.motifSize * S, Math.min(w, h) / 2) : 0, r = o.radius * Math.min(w, h), ring = (inset: number): Line => ({ p: roundBox(w - inset * 2, h - inset * 2, Math.max(0, r - inset)), closed: true });
    if (band) {
      pen.save(); pen.globalAlpha = alpha * easeOut(k); pen.beginPath(); trace(pen, [ring(0), ring(band)]);
      if (paint) { pen.save(); pen.globalAlpha *= o.fillOpacity; pen.fillStyle = paint; shade(); pen.fill('evenodd'); pen.restore(); }
      pen.clip('evenodd'); frameMotif(pen, o, w, h, band); pen.restore();
    }
    if (o.stroke && sw > 0) {
      pen.strokeStyle = o.stroke; dash();
      for (const [inset, width] of band ? [[0, sw], [band, sw]] : [[0, sw], [sw * 2.4, sw * 0.4]]) { pen.lineWidth = width!; pen.beginPath(); trace(pen, [trim(ring(inset!), k)]); pen.stroke(); }
    }
    pen.restore();
    return;
  }
  const strokeOnly = isStroke(o.shape), ring = o.shape === 'ring', line = strokeOnly ? (o.stroke ?? o.fill ?? '#ffffff') : ring ? o.fill ?? '#ffffff' : o.stroke;
  if (ring && o.stroke) { pen.globalAlpha = alpha * 0.4; pen.strokeStyle = o.stroke; pen.lineWidth = sw; pen.beginPath(); trace(pen, lines); pen.stroke(); pen.globalAlpha = alpha; }
  if (!strokeOnly && !ring) {
    // Saat "digambar", garis luarnya berjalan dulu, lalu isinya muncul.
    pen.save();
    pen.globalAlpha = alpha * Math.max(0, Math.min(1, (k - 0.45) / 0.55));
    pen.beginPath(); trace(pen, lines);
    if (paint) { pen.save(); pen.globalAlpha *= o.fillOpacity; pen.fillStyle = paint; shade(); pen.fill('evenodd'); pen.restore(); }
    if (o.motif) { pen.clip('evenodd'); const a = pen.globalAlpha; pen.globalAlpha = a * o.motifOpacity; drawMotif(pen, o.motif, -w / 2, -h / 2, w / 2, h / 2, o.motifSize * S, o.motifColor); }
    pen.restore();
  }
  const drawing = !strokeOnly && !ring && k < 1 && !line, ink = line ?? (drawing ? o.fill ?? o.motifColor : null), width = sw > 0 ? sw : drawing ? 0.006 * S : 0;
  const part = ring ? Math.min(k, now.progress) : k;
  if (ink && width > 0 && part > 0.0005) {
    // Kepala panah coretan baru digores sesudah batangnya selesai.
    const cut = part >= 1 ? lines : o.shape === 'doodle' ? [trim(lines[0]!, part / 0.82), ...(part > 0.82 ? [trim(lines[1]!, (part - 0.82) / 0.18)] : [])] : lines.map((l) => trim(l, part));
    pen.strokeStyle = ink; pen.fillStyle = ink; pen.lineWidth = width;
    if (drawing) pen.globalAlpha = alpha * (1 - Math.max(0, (k - 0.6) / 0.4));
    if (strokeOnly || ring || !paint) shade();
    if (o.brush && strokeOnly && !o.dash) for (const l of cut) brush(pen, l, width);
    else { dash(); pen.beginPath(); trace(pen, cut); pen.stroke(); }
    pen.setLineDash([]); pen.lineWidth = width;
    if (o.shape === 'arrow' && o.heads !== 'none') {
      const p = cut[0]!.p, size = Math.min(w * 0.4, sw * 3.6) * Math.min(1, part * 4), back = (q: readonly Pt[]) => q.find((x) => Math.hypot(x[0] - q[0]![0], x[1] - q[0]![1]) > size * 0.5) ?? q.at(-1)!;
      const r = [...p].reverse();
      head(pen, r[0]!, back(r), size);
      if (o.heads === 'both') head(pen, p[0]!, back(p), size);
    }
  }
  pen.restore();
}
/** Motif di sepanjang keempat sisi; jumlah ulangannya dibulatkan supaya pas di pojok. */
function frameMotif(pen: Pen, o: ShapeOverlay, w: number, h: number, band: number): void {
  pen.globalAlpha *= o.motifOpacity;
  for (const side of [0, 1, 2, 3]) {
    const long = side % 2 ? h : w, across = (side % 2 ? w : h) / 2 - band / 2;
    pen.save();
    pen.rotate((side * Math.PI) / 2);
    pen.translate(0, -across);
    pen.beginPath(); pen.rect(-long / 2 + (side % 2 ? band : 0), -band / 2, long - (side % 2 ? band * 2 : 0), band); pen.clip();
    drawMotif(pen, o.motif!, -long / 2, -band / 2, long / 2, band / 2, band, o.motifColor);
    pen.restore();
  }
}
