/**
 * Dari pasangan titik dua gambar ke putaran kameranya. Goyangan tangan hampir seluruhnya berupa putaran, dan putaran menggeser tepi gambar
 * lebih jauh daripada tengahnya; dengan panjang fokus yang benar, tepi dan tengah sama-sama diam. Geser-putar-skala biasa menyisakan tepi yang bergoyang.
 *
 * Satuan titik: pecahan lebar gambar dari tengah, y ke bawah. Panjang fokus `f` juga pecahan lebar gambar.
 */
import type { Matches } from './flow.ts';

/** [rx, ry, rz, s]: putaran (radian, sumbu x kanan, y bawah, z depan) dan perbesaran (logaritma). */
export type Turn = [number, number, number, number];
export interface Fit { turn: Turn; /** pasangan yang cocok, dan bagian dari semuanya */ inliers: number; share: number; /** ketidakcocokan khas, pecahan lebar */ rms: number }

/** Letak titik (x, y) sesudah kamera berputar. */
export function moved([rx, ry, rz, s]: Turn, f: number, x: number, y: number, out: Float64Array): void {
  const X = x / f, Y = y / f, a2 = rx * rx + ry * ry + rz * rz, a = Math.sqrt(a2), A = a < 1e-6 ? 1 : Math.sin(a) / a, B = a < 1e-6 ? 0.5 : (1 - Math.cos(a)) / a2;
  const cx = ry - rz * Y, cy = rz * X - rx, cz = rx * Y - ry * X;
  const vx = X + A * cx + B * (ry * cz - rz * cy), vy = Y + A * cy + B * (rz * cx - rx * cz), vz = 1 + A * cz + B * (rx * cy - ry * cx), k = (f * Math.exp(s)) / vz;
  out[0] = vx * k; out[1] = vy * k;
}

/** Selesaikan sistem simetris 4x4 (eliminasi Gauss) di tempat; false bila tidak tentu. */
function solve4(m: Float64Array, b: Float64Array): boolean {
  for (let i = 0; i < 4; i++) {
    let p = i;
    for (let r = i + 1; r < 4; r++) if (Math.abs(m[r * 4 + i]!) > Math.abs(m[p * 4 + i]!)) p = r;
    if (Math.abs(m[p * 4 + i]!) < 1e-12) return false;
    if (p !== i) { for (let c = 0; c < 4; c++) { const t = m[i * 4 + c]!; m[i * 4 + c] = m[p * 4 + c]!; m[p * 4 + c] = t; } const t = b[i]!; b[i] = b[p]!; b[p] = t; }
    for (let r = i + 1; r < 4; r++) { const k = m[r * 4 + i]! / m[i * 4 + i]!; for (let c = i; c < 4; c++) m[r * 4 + c] = m[r * 4 + c]! - k * m[i * 4 + c]!; b[r] = b[r]! - k * b[i]!; }
  }
  for (let i = 3; i >= 0; i--) { let v = b[i]!; for (let c = i + 1; c < 4; c++) v -= m[i * 4 + c]! * b[c]!; b[i] = v / m[i * 4 + i]!; }
  return true;
}

const at = new Float64Array(2), M = new Float64Array(16), V = new Float64Array(4), J = [new Float64Array(4), new Float64Array(4)] as const;
/** Satu langkah Gauss-Newton; bobot tiap titik dari `weight(jarak kuadrat)`. */
function refine(p: Points, pick: ArrayLike<number> | null, n: number, f: number, t: Turn, weight: (d2: number) => number): boolean {
  M.fill(0); V.fill(0);
  for (let k = 0; k < n; k++) {
    const i = pick ? pick[k]! : k;
    moved(t, f, p.x[i]!, p.y[i]!, at);
    const x = at[0]!, y = at[1]!, ex = p.u[i]! - x, ey = p.v[i]! - y, w = weight(ex * ex + ey * ey);
    if (w <= 0) continue;
    const [a, b] = J, xy = (x * y) / f;
    a[0] = -xy; a[1] = f + (x * x) / f; a[2] = -y; a[3] = x;
    b[0] = -f - (y * y) / f; b[1] = xy; b[2] = x; b[3] = y;
    for (let r = 0; r < 4; r++) { V[r] = V[r]! + w * (a[r]! * ex + b[r]! * ey); for (let c = 0; c < 4; c++) M[r * 4 + c] = M[r * 4 + c]! + w * (a[r]! * a[c]! + b[r]! * b[c]!); }
  }
  if (!solve4(M, V)) return false;
  // Putaran antarframe kecil, jadi vektornya boleh dijumlahkan; sisanya dibetulkan langkah berikutnya.
  for (let r = 0; r < 4; r++) t[r] = t[r]! + V[r]!;
  return t.every(Number.isFinite) && Math.hypot(t[0], t[1], t[2]) < 1;
}

export interface Points { n: number; x: Float32Array; y: Float32Array; u: Float32Array; v: Float32Array }
/** Piksel gambar kecil w x h -> pecahan lebar dari tengah. `tall` = tinggi : lebar gambar aslinya, sebab gambar kecilnya sedikit gepeng karena pembulatan. */
export function centred(m: Matches, w: number, h: number, tall: number): Points {
  const map = (a: Float32Array, size: number, k: number) => { const o = new Float32Array(m.n); for (let i = 0; i < m.n; i++) o[i] = ((a[i]! + 0.5) / size - 0.5) * k; return o; };
  return { n: m.n, x: map(m.x, w, 1), y: map(m.y, h, tall), u: map(m.u, w, 1), v: map(m.v, h, tall) };
}

/** Acak yang selalu sama, supaya analisis yang diulang memberi hasil yang sama. */
function random(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/**
 * Putaran kamera yang paling banyak disetujui titik-titiknya (RANSAC), lalu dihaluskan. Orang atau kendaraan yang lewat dianggap pengganggu dan diabaikan.
 * `near` = jarak (pecahan lebar) yang masih dianggap cocok saat mencari.
 */
export function fitTurn(p: Points, f: number, near: number, tries = 48): Fit | null {
  if (p.n < 8) return null;
  const rnd = random(p.n * 7919 + 17), pair = new Int32Array(2), all = () => 1, limit = near * near;
  let best: Turn | null = null, score = -1;
  for (let k = 0; k < tries; k++) {
    pair[0] = Math.floor(rnd() * p.n); pair[1] = Math.floor(rnd() * p.n);
    if (Math.hypot(p.x[pair[0]!]! - p.x[pair[1]!]!, p.y[pair[0]!]! - p.y[pair[1]!]!) < 0.15) continue;
    const t: Turn = [0, 0, 0, 0];
    if (!refine(p, pair, 2, f, t, all) || !refine(p, pair, 2, f, t, all) || Math.abs(t[3]) > 0.2) continue;
    let s = 0;
    for (let i = 0; i < p.n; i++) { moved(t, f, p.x[i]!, p.y[i]!, at); const d = (p.u[i]! - at[0]!) ** 2 + (p.v[i]! - at[1]!) ** 2; if (d < limit) s += 1 - d / limit; }
    if (s > score) { score = s; best = t; }
  }
  if (!best) return null;
  const d2 = new Float64Array(p.n), measure = () => { for (let i = 0; i < p.n; i++) { moved(best!, f, p.x[i]!, p.y[i]!, at); d2[i] = (p.u[i]! - at[0]!) ** 2 + (p.v[i]! - at[1]!) ** 2; } };
  // Batasnya menyempit mengikuti ketelitian titik di rekaman ini.
  let scale = near;
  for (let it = 0; it < 6; it++) {
    measure();
    const inside = Array.from(d2).filter((d) => d < 4 * limit).sort((a, b) => a - b);
    if (inside.length < 6) return null;
    scale = Math.min(near, Math.max(near * 0.08, 2.5 * Math.sqrt(inside[inside.length >> 1]!)));
    const c = scale * scale;
    if (!refine(p, null, p.n, f, best, (d) => (d < 4 * c ? (1 - d / (4 * c)) ** 2 : 0))) return null;
  }
  measure();
  let n = 0, sum = 0;
  for (let i = 0; i < p.n; i++) if (d2[i]! < 4 * scale * scale) { n++; sum += d2[i]!; }
  return { turn: best, inliers: n, share: n / p.n, rms: Math.sqrt(sum / Math.max(1, n)) };
}

/** Jumlah ketidakcocokan yang dibatasi, untuk membandingkan panjang fokus. */
export function misfit(p: Points, f: number, t: Turn, near: number): number {
  let s = 0;
  for (let i = 0; i < p.n; i++) { moved(t, f, p.x[i]!, p.y[i]!, at); s += Math.min(1, ((p.u[i]! - at[0]!) ** 2 + (p.v[i]! - at[1]!) ** 2) / (near * near)); }
  return s;
}
