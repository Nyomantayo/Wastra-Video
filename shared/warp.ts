/**
 * Pembengkokan gambar biasa sebelum dipotong dan diperbesar: tegak lurus (perspektif), lensa cembung, lalu goyangan kamera.
 * Preview (WebGL), ekspor (OpenCL), dan letak jangkar memakai hitungan yang sama di sini; kernel dan shader menirunya di `bend()`.
 *
 * Arahnya dari layar ke gambar asli: titik (x, y) pada bidang rapi -> letak pikselnya di rekaman. Satuan pecahan lebar gambar dari tengah, y ke bawah.
 */
import type { Mat3, Vec3 } from './math.ts';
import type { Media, Optics } from './project.ts';
import { holdAt, steadied, type Steady } from './steady.ts';

export interface Warp {
  /** perspektif dan perbesaran supaya tidak ada tepi kosong: p -> p * size / (1 + gx x + gy y) */
  size: number; gx: number; gy: number;
  /** kelengkungan lensa, per kuadrat pecahan lebar */
  bulge: number;
  /** bidang rapi -> gambar asli (goyangan dan tepi yang dipotong), putaran selama sensor membaca, panjang fokus */
  turn: Mat3; roll: Vec3; f: number;
  /** pembesaran di tengah gambar, untuk memilih kehalusan contoh */
  zoom: number;
}
type Look = { readonly steady?: Readonly<Steady>; readonly optics?: Readonly<Optics> };
type Source = Pick<Media, 'width' | 'height'> & Partial<Pick<Media, 'id' | 'fps' | 'kind'>>;

const STILL: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1], CALM: Vec3 = [0, 0, 0];

/**
 * Data goyangan per rekaman. Server membacanya dari folder media, browser mengunduhnya; keduanya mendaftar di sini supaya
 * semua yang menghitung letak (gambar, jangkar, sensor, pelacakan) memakai koreksi yang sama tanpa perlu membawa datanya ke mana-mana.
 */
let source: (mediaId: string) => Float32Array | null = () => null;
export const provideShake = (fn: (mediaId: string) => Float32Array | null) => { source = fn; };
export const shakeOf = (mediaId: string) => source(mediaId);

/** Lensa: jarak dari tengah pada gambar lurus -> pada gambar asli (model pembagian; kebalikannya punya rumus pasti). */
const bent = (r2: number, k: number) => 2 / (1 + Math.sqrt(Math.max(1e-3, 1 + 4 * k * r2)));
const straight = (r2: number, k: number) => 1 / Math.max(0.05, 1 - k * r2);

const sizes = new Map<string, number>();
/** Perbesaran terkecil yang membuat seluruh bidang rapi jatuh di dalam gambar asli. Sisi melengkung, jadi tiap tepi dicoba di beberapa titik. */
function fill(gx: number, gy: number, bulge: number, tall: number): number {
  const key = `${gx}|${gy}|${bulge}|${tall}`, known = sizes.get(key);
  if (known !== undefined) return known;
  const fits = (s: number) => {
    for (let i = 0; i <= 8; i++) for (const [x, y] of [[i / 8 - 0.5, -0.5], [i / 8 - 0.5, 0.5], [-0.5, i / 8 - 0.5], [0.5, i / 8 - 0.5]] as const) {
      const w = 1 + gx * x + gy * y * tall, u = (s * x) / w, v = (s * y * tall) / w, r2 = u * u + v * v;
      if (1 + 4 * bulge * r2 < 0.02) return false;
      const k = bent(r2, bulge);
      if (Math.abs(u * k) > 0.5 || Math.abs(v * k) > tall / 2) return false;
    }
    return true;
  };
  let lo = 0.2, hi = 3;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
  if (sizes.size > 200) sizes.clear();
  sizes.set(key, lo);
  return lo;
}

/** Pembengkokan klip pada frame sumber yang tampil di detik `t`; undefined bila tidak ada yang diubah, dan gambar memakai jalur lama yang persis sama. */
export function warpOf(c: Look, m: Source, t: number): Warp | undefined {
  const { steady, optics } = c, tall = m.height / m.width;
  const hold = steady && steady.mode !== 'off' && m.id && m.kind !== 'image' ? holdAt(shakeOf(m.id), steady, t, m.fps ?? 30) : null;
  const plain = !optics || (!optics.barrel && !optics.tiltX && !optics.tiltY);
  if (!hold && plain) return undefined;
  const turn = hold?.turn ?? STILL, crop = turn[8] ? Math.hypot(turn[0], turn[3]) / turn[8] : 1;
  if (plain) return { size: 1, gx: 0, gy: 0, bulge: 0, turn, roll: hold!.roll, f: hold!.f, zoom: crop };
  const long = Math.max(1, tall), keep = hold ? 1 - hold.crop : 1;
  // Lengkung lensa milik gambar asli; bila tepinya dipotong stabilisasi, bidang rapinya lebih kecil sehingga lengkungnya ikut mengecil.
  const bulge = ((optics!.barrel > 0 ? 1.7 : 0.5) * optics!.barrel * keep * keep) / (long * long), gx = optics!.tiltX * 0.7, gy = (-optics!.tiltY * 0.7) / tall, size = fill(gx, gy, bulge, tall);
  return { size, gx, gy, bulge, turn, roll: hold?.roll ?? CALM, f: hold?.f ?? 1, zoom: size * crop };
}

/** Titik bidang rapi -> gambar asli. */
export function bend(w: Warp, x: number, y: number): [number, number] {
  const d = w.size / (1 + w.gx * x + w.gy * y);
  x *= d; y *= d;
  const k = bent(x * x + y * y, w.bulge);
  return steadied(w.turn, w.roll, w.f, x * k, y * k);
}
/** Kebalikan bend(). */
export function unbend(w: Warp, x: number, y: number): [number, number] {
  // Pembetulan sensor kecil: cukup beberapa putaran sampai titiknya kembali tepat.
  let u = x, v = y;
  for (let i = 0; i < 4; i++) { const [a, b] = steadied(STILL, w.roll, w.f, u, v); u += x - a; v += y - b; }
  const [X, Y, Z] = solve(w.turn, u, v), px = X / Z, py = Y / Z, k = straight(px * px + py * py, w.bulge), qx = px * k, qy = py * k, d = 1 / Math.max(0.05, w.size - w.gx * qx - w.gy * qy);
  return [qx * d, qy * d];
}
function solve(m: Mat3, x: number, y: number): Vec3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  return [(e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e), (f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f), (d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d)];
}
/** Angka untuk kernel dan shader, urutannya sama dengan `bend()` di reframe.cl. */
export const warpRow = (w: Warp): number[] => [1, w.size, w.gx, w.gy, w.bulge, ...w.roll, w.f];
