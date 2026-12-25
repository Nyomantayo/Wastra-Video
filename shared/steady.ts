/**
 * Stabilisasi rekaman biasa (HP, kamera saku): dari catatan putaran kamera antarframe ke koreksi pandangan tiap frame.
 * Catatannya dibaca sekali dari gambarnya (server/lib/shake.ts). Jalur kamera yang halus dihitung di sini saat tampil, jadi pengaturan bisa
 * digeser tanpa analisis ulang, dan preview serta ekspor memakai angka yang sama persis.
 */
import { clamp, mul, type Mat3, type Vec3 } from './math.ts';

/**
 * Isi steady.bin: STEADY_HEAD angka pembuka [versi, jumlah frame, panjang fokus, waktu baca sensor, tinggi : lebar], lalu STEADY_STRIDE angka per frame:
 *   0-2  putaran kamera sejak frame sebelumnya, radian (sumbu x kanan, y bawah, z depan)
 *   3    perbesaran sejak frame sebelumnya, logaritma
 *   4    1 = lanjutan frame sebelumnya, 0 = awal adegan baru (rekaman hasil gabungan)
 * Panjang fokus dalam pecahan lebar gambar. Waktu baca sensor (rolling shutter) dalam pecahan jarak antarframe.
 */
export const STEADY_FILE = 'steady.bin', STEADY_HEAD = 8, STEADY_STRIDE = 5, STEADY_VERSION = 1;
export type Steady = { mode: 'off' | 'smooth' | 'still'; amount: number; /** bagian lebar gambar yang dikorbankan; null = secukupnya untuk rekaman ini */ crop: number | null };
type Setting = Readonly<Steady> & { readonly crop: number };

export const steadyFrames = (d: Float32Array) => Math.min(d[1]!, Math.floor((d.length - STEADY_HEAD) / STEADY_STRIDE));
/** Data milik versi lain atau rusak dianggap belum ada. */
export const steadyValid = (d: Float32Array | null | undefined): d is Float32Array => !!d && d.length > STEADY_HEAD + STEADY_STRIDE && d[0] === STEADY_VERSION && d[2]! > 0;

/** Lebar penghalusan (detik) untuk pengatur kekuatan 0..1: dari hanya meredam getaran halus sampai jalur seperti rel. */
const seconds = (amount: number) => 0.14 * (2.4 / 0.14) ** clamp(amount, 0, 1);

// ---------- penghalus ----------
/**
 * Selesaikan (diag(a) + b * D^T D) x = x di tempat, D = selisih kedua. Matriksnya simetris dengan dua garis di bawah diagonal (LDL^T),
 * jadi waktunya sebanding dengan panjang rekaman, bukan kuadratnya.
 */
function solve(a: Float64Array, b: number, x: Float64Array, d: Float64Array, l1: Float64Array, l2: Float64Array): void {
  const n = x.length;
  for (let i = 0; i < n; i++) {
    const main = a[i]! + b * ((i >= 2 ? 1 : 0) + (i >= 1 && i < n - 1 ? 4 : 0) + (i < n - 2 ? 1 : 0)), e = i >= 2 ? b / d[i - 2]! : 0;
    const c = i >= 1 ? (-b * ((i >= 2 ? 2 : 0) + (i < n - 1 ? 2 : 0)) - (i >= 2 ? b * l1[i - 1]! : 0)) / d[i - 1]! : 0;
    l2[i] = e; l1[i] = c;
    d[i] = main - (i >= 1 ? c * c * d[i - 1]! : 0) - (i >= 2 ? e * b : 0);
    x[i] = x[i]! - (i >= 1 ? c * x[i - 1]! : 0) - (i >= 2 ? e * x[i - 2]! : 0);
  }
  for (let i = 0; i < n; i++) x[i] = x[i]! / d[i]!;
  for (let i = n - 2; i >= 0; i--) x[i] = x[i]! - l1[i + 1]! * x[i + 1]! - (i + 2 < n ? l2[i + 2]! * x[i + 2]! : 0);
}
/**
 * Jalur paling halus di dekat `path` yang selalu berada di antara `lo` dan `hi`: perubahan kecepatannya sekecil mungkin.
 * `tau` = lebar penghalusan dalam frame. Batasnya dipenuhi dengan metode titik dalam (interior point): belasan sampai puluhan putaran, dan hasilnya
 * menyentuh batas dengan mulus. Sekadar memotong jalur di batasnya justru mengembalikan getaran yang mau dihilangkan.
 */
export function smoothPath(path: Float64Array, tau: number, lo: Float64Array | null, hi: Float64Array | null): Float64Array {
  const n = path.length, out = Float64Array.from(path);
  if (n < 4 || tau < 0.3) return out;
  const b = tau ** 4, a = new Float64Array(n).fill(1), d = new Float64Array(n), l1 = new Float64Array(n), l2 = new Float64Array(n);
  solve(a, b, out, d, l1, l2);
  if (!lo || !hi || !out.some((v, i) => v > hi[i]! || v < lo[i]!)) return out;
  // Satuannya disamakan dengan setengah lebar lorong rata-rata, supaya ukuran berhentinya berlaku untuk semua sumbu.
  let unit = 0;
  for (let i = 0; i < n; i++) unit += (hi[i]! - lo[i]!) / 2 / n;
  if (unit < 1e-9) { for (let i = 0; i < n; i++) out[i] = (lo[i]! + hi[i]!) / 2; return out; }
  const x = new Float64Array(n), up = new Float64Array(n), un = new Float64Array(n), zu = new Float64Array(n), zl = new Float64Array(n), dx = new Float64Array(n), g = new Float64Array(n);
  for (let i = 0; i < n; i++) { const m = (lo[i]! + hi[i]!) / 2; x[i] = m / unit; up[i] = un[i] = Math.max(1e-6, (hi[i]! - lo[i]!) / 2 / unit); }
  /** g = (I + b D^T D) x - path */
  const slope = () => {
    for (let i = 0; i < n; i++) g[i] = x[i]! - path[i]! / unit;
    for (let i = 1; i < n - 1; i++) { const c = b * (x[i - 1]! - 2 * x[i]! + x[i + 1]!); g[i - 1] = g[i - 1]! + c; g[i] = g[i]! - 2 * c; g[i + 1] = g[i + 1]! + c; }
  };
  slope();
  let mu = 0;
  for (let i = 0; i < n; i++) mu += Math.abs(g[i]!) / n;
  mu = Math.max(1, mu);
  for (let i = 0; i < n; i++) { zu[i] = mu / up[i]!; zl[i] = mu / un[i]!; }
  for (let it = 0, ease = 0.1; it < 60; it++) {
    const aim = mu * ease;
    for (let i = 0; i < n; i++) { a[i] = 1 + zu[i]! / up[i]! + zl[i]! / un[i]!; dx[i] = -g[i]! - aim / up[i]! + aim / un[i]!; }
    solve(a, b, dx, d, l1, l2);
    // Langkah terpanjang yang belum menembus batas.
    let s = 1, t = 1;
    for (let i = 0; i < n; i++) {
      const v = dx[i]!, p = aim / up[i]! + (zu[i]! * v) / up[i]! - zu[i]!, q = aim / un[i]! - (zl[i]! * v) / un[i]! - zl[i]!;
      if (v > 0) s = Math.min(s, (0.98 * up[i]!) / v); else if (v < 0) s = Math.min(s, (-0.98 * un[i]!) / v);
      if (p < 0) t = Math.min(t, (-0.98 * zu[i]!) / p);
      if (q < 0) t = Math.min(t, (-0.98 * zl[i]!) / q);
    }
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = dx[i]!, p = aim / up[i]! + (zu[i]! * v) / up[i]! - zu[i]!, q = aim / un[i]! - (zl[i]! * v) / un[i]! - zl[i]!;
      zu[i] = zu[i]! + t * p; zl[i] = zl[i]! + t * q; x[i] = x[i]! + s * v; up[i] = up[i]! - s * v; un[i] = un[i]! + s * v;
      sum += up[i]! * zu[i]! + un[i]! * zl[i]!;
    }
    mu = sum / (2 * n);
    ease = Math.min(s, t) > 0.8 ? 0.05 : 0.3;
    slope();
    if (mu < 1e-3 && s > 0.8) break;
  }
  for (let i = 0; i < n; i++) out[i] = clamp(x[i]! * unit, lo[i]!, hi[i]!);
  return out;
}

/**
 * Jalur terpendek di dalam lorong selebar `room` di sekitar jalur asli, seperti tali yang ditarik kencang: diam selama bisa,
 * dan baru bergerak bila kamera benar-benar berpindah.
 */
export function tautPath(path: Float64Array, room: Float64Array): Float64Array {
  const n = path.length, out = new Float64Array(n), lo = (i: number) => path[i]! - room[i]!, hi = (i: number) => path[i]! + room[i]!;
  // Titik mulai: nilai tetap yang bertahan paling lama.
  let a = -Infinity, b = Infinity, start = path[0]!;
  for (let i = 0; i < n; i++) { const l = Math.max(a, lo(i)), h = Math.min(b, hi(i)); if (l > h) { start = lo(i) > b ? b : a; break; } a = l; b = h; start = (a + b) / 2; }
  let i = 0, y = start;
  out[0] = clamp(y, lo(0), hi(0));
  while (i < n - 1) {
    // Kemiringan yang masih lolos semua batas dari titik (i, y); berhenti di tempat lorongnya memaksa berbelok.
    let up = Infinity, down = -Infinity, iu = i + 1, id = i + 1, j = i + 1, turn = -1, k = 0;
    for (; j < n; j++) {
      const h = (hi(j) - y) / (j - i), l = (lo(j) - y) / (j - i);
      if (l > up) { turn = iu; k = up; break; }
      if (h < down) { turn = id; k = down; break; }
      if (h <= up) { up = h; iu = j; }
      if (l >= down) { down = l; id = j; }
    }
    if (turn < 0) { k = clamp(0, down, up); turn = k === 0 ? n - 1 : k === up ? iu : id; }
    for (let t = i + 1; t <= turn; t++) out[t] = y + k * (t - i);
    y += k * (turn - i);
    i = turn;
  }
  return out;
}

// ---------- batas ----------
/** Letak titik (x, y) sesudah kamera berputar r dan membesar s; satuan pecahan lebar gambar dari tengah. */
export function turned(r: ArrayLike<number>, s: number, f: number): Mat3 {
  const [rx, ry, rz] = [r[0]!, r[1]!, r[2]!], a2 = rx * rx + ry * ry + rz * rz, a = Math.sqrt(a2), A = a < 1e-6 ? 1 : Math.sin(a) / a, B = a < 1e-6 ? 0.5 : (1 - Math.cos(a)) / a2, k = Math.exp(s);
  const R: Mat3 = [1 - B * (ry * ry + rz * rz), B * rx * ry - A * rz, B * rx * rz + A * ry, B * rx * ry + A * rz, 1 - B * (rx * rx + rz * rz), B * ry * rz - A * rx, B * rx * rz - A * ry, B * ry * rz + A * rx, 1 - B * (rx * rx + ry * ry)];
  return [R[0] * k, R[1] * k, R[2] * f * k, R[3] * k, R[4] * k, R[5] * f * k, R[6] / f, R[7] / f, R[8]];
}

/** Koreksi satu frame: `turn` = matriks titik layar tenang -> titik gambar asli, `roll` = putaran per satuan tinggi gambar selama sensor membaca. */
export interface Correction { turn: Mat3; roll: Vec3; f: number; crop: number }
/** Angka per frame: getaran sebagai putaran (3), perbesaran, putaran sensor (3), lalu ayunan lambat sebagai geseran (tegak, mendatar; radian). */
const COLS = 9;
interface Plan { n: number; f: number; rows: Float64Array }

const plans = new WeakMap<Float32Array, Map<string, Plan>>();
/** Koreksi seluruh rekaman untuk satu pengaturan. Dihitung untuk rekaman utuh, jadi memotong klip tidak mengubah gambarnya. */
function planFor(d: Float32Array, fps: number, o: Setting): Plan {
  const key = `${o.mode}|${o.mode === 'still' ? 0 : o.amount}|${o.crop}|${fps}`, known = plans.get(d) ?? new Map<string, Plan>();
  plans.set(d, known);
  let p = known.get(key);
  if (!p) {
    p = makePlan(d, fps, o);
    // Menggeser pengatur menghasilkan banyak susunan; cukup beberapa yang terakhir disimpan.
    if (known.size > 7) known.delete(known.keys().next().value!);
    known.set(key, p);
  }
  return p;
}
/** Putaran kamera selama satu gambar dibaca, per satuan tinggi gambar. */
function shutter(d: Float32Array, i: number, n: number): Vec3 {
  const o = STEADY_HEAD + i * STEADY_STRIDE, q = o + STEADY_STRIDE, back = d[o + 4]! > 0 && i > 0, next = i + 1 < n && d[q + 4]! > 0, k = d[3]! / d[4]! / Math.max(1, +back + +next);
  return [0, 1, 2].map((j) => ((back ? d[o + j]! : 0) + (next ? d[q + j]! : 0)) * k) as Vec3;
}

function makePlan(d: Float32Array, fps: number, o: Setting): Plan {
  const n = steadyFrames(d), f = d[2]!, tall = d[4]!, rows = new Float64Array(n * COLS);
  const at = (i: number, j: number) => d[STEADY_HEAD + i * STEADY_STRIDE + j]!;
  for (let i = 0; i < n; i++) rows.set(shutter(d, i, n), i * COLS + 4);
  for (let a = 0; a < n;) {
    let b = a + 1;
    while (b < n && at(b, 4) > 0) b++;
    const paths = [0, 1, 2, 3].map((j) => { const p = new Float64Array(b - a); for (let i = a + 1; i < b; i++) p[i - a] = p[i - a - 1]! + at(i, j); return p; }) as Paths;
    const fix = correct(paths, rows, a, o, f, tall, fps);
    for (let i = a; i < b; i++) for (let j = 0; j < 6; j++) rows[i * COLS + (j < 4 ? j : j + 3)] = fix[j]![i - a]!;
    a = b;
  }
  return { n, f, rows };
}
type Paths = [Float64Array, Float64Array, Float64Array, Float64Array];
type Fixes = [...Paths, Float64Array, Float64Array];

/**
 * Koreksi satu adegan: jalur asli dikurangi jalur halus. Ruang geraknya (tepi yang dipotong) dibagi: miring dan perbesaran dulu, sisanya untuk
 * naik-turun dan kiri-kanan. Hitungannya untuk sudut gambar, yang bergeser paling jauh.
 *
 * Putaran menggeser sudut lebih jauh daripada tengah gambar, apalagi pada lensa lebar. Karena itu hanya getarannya (di atas sekitar 1 Hz) yang dibetulkan
 * sebagai putaran, supaya tepi gambar tidak bergoyang seperti agar-agar; ayunan yang lambat cukup digeser, dan ruang yang sama menahan ayunan lebih besar.
 */
function correct(p: Paths, rows: Float64Array, from: number, o: Setting, f: number, tall: number, fps: number): Fixes {
  const n = p[0].length, c = clamp(o.crop, 0, 0.6), a = (1 - c) / 2, b = a * tall, B = (a * b) / f, X = (a * a) / f, Y = (b * b) / f;
  const mx = new Float64Array(n), my = new Float64Array(n), room = new Float64Array(n), lo = new Float64Array(n), hi = new Float64Array(n), tau = seconds(o.amount) * fps;
  // Sedikit ruang disisakan untuk bagian yang tidak linear dan untuk pembetulan rolling shutter.
  for (let i = 0; i < n; i++) {
    const s = [4, 5, 6].map((j) => Math.abs(rows[(from + i) * COLS + j]!) * b);
    mx[i] = Math.max(0, 0.98 * (c / 2) - s[1]! * (f + X) - s[0]! * B - s[2]! * b); my[i] = Math.max(0, 0.98 * ((c * tall) / 2) - s[0]! * (f + Y) - s[1]! * B - s[2]! * a);
  }
  const run = (path: Float64Array, share: (i: number) => number) => {
    for (let i = 0; i < n; i++) { room[i] = share(i); lo[i] = path[i]! - room[i]!; hi[i] = path[i]! + room[i]!; }
    if (o.mode !== 'still') return less(path, smoothPath(path, tau, lo, hi));
    // Tali kencang patah di tikungan; dihaluskan lagi di sisa lorongnya supaya mulai dan berhentinya lembut.
    return less(path, smoothPath(tautPath(path, Float64Array.from(room, (r) => r * 0.8)), 0.4 * fps, lo, hi));
  };
  const less = (path: Float64Array, flat: Float64Array) => { const e = new Float64Array(n); for (let i = 0; i < n; i++) e[i] = path[i]! - flat[i]!; return e; };
  // Sentakan keras tidak boleh menghabiskan ruang: selebihnya ikut digeser saja, dan buram geraknya menutupi tepi yang kurang pas.
  const quick = (e: Float64Array, m: Float64Array, extra: number) => { const h = less(e, smoothPath(e, 0.15 * fps, null, null)); for (let i = 0; i < n; i++) { const most = (0.3 * m[i]!) / (extra + B); h[i] = clamp(h[i]!, -most, most); } return h; };
  const dz = run(p[2], (i) => 0.4 * Math.min(my[i]! / a, mx[i]! / b)), ds = run(p[3], (i) => 0.15 * Math.min(mx[i]! / a, my[i]! / b));
  for (let i = 0; i < n; i++) { mx[i] = Math.max(0, mx[i]! - Math.abs(dz[i]!) * b - Math.abs(ds[i]!) * a); my[i] = Math.max(0, my[i]! - Math.abs(dz[i]!) * a - Math.abs(ds[i]!) * b); }
  // Banyaknya getaran baru diketahui sesudah jalurnya ada: diperkirakan tanpa batas dulu, lalu dihitung ulang sekali.
  let dx = less(p[0], smoothPath(p[0], tau, null, null)), dy = less(p[1], smoothPath(p[1], tau, null, null)), hx = quick(dx, my, Y), hy = quick(dy, mx, X);
  for (let k = 0; k < 2; k++) {
    dx = run(p[0], (i) => Math.max(0.3 * my[i]!, my[i]! - Y * Math.abs(hx[i]!) - B * Math.abs(hy[i]!)) / f);
    dy = run(p[1], (i) => Math.max(0.3 * mx[i]!, mx[i]! - X * Math.abs(hy[i]!) - B * Math.abs(hx[i]!)) / f);
    hx = quick(dx, my, Y); hy = quick(dy, mx, X);
  }
  return [hx, hy, dz, ds, less(dx, hx), less(dy, hy)];
}

const IDLE: Vec3 = [0, 0, 0];
/** Koreksi untuk frame yang tampil pada detik `t` rekaman; null bila stabilisasi mati atau goyangannya belum dibaca. */
export function holdAt(d: Float32Array | null | undefined, steady: Readonly<Steady>, t: number, fps: number): Correction | null {
  if (steady.mode === 'off' || !steadyValid(d)) return null;
  const o: Setting = { ...steady, crop: steady.crop ?? autoCrop(d, fps, steady) };
  const p = planFor(d, fps, o), i = clamp(Math.round(t * fps), 0, p.n - 1) * COLS, r = p.rows, keep = 1 - clamp(o.crop, 0, 0.6), size: Mat3 = [keep, 0, 0, 0, keep, 0, 0, 0, 1];
  const roll = [r[i + 4]!, r[i + 5]!, r[i + 6]!] as Vec3, tall = d[4]!;
  // Hitungan ruang di atas mendekati; di sini dipastikan tidak ada sudut kosong dengan menggesernya kembali secukupnya, dan paling akhir mengecilkan koreksinya.
  for (let k = 1; k > 0.02; k *= 0.9) {
    const spun = mul(turned([r[i]! * k, r[i + 1]! * k, r[i + 2]! * k], r[i + 3]! * k, p.f), size);
    let sx = p.f * r[i + 8]! * k, sy = -p.f * r[i + 7]! * k;
    for (let again = 0; again < 4; again++) {
      const turn: Mat3 = mul([1, 0, sx, 0, 1, sy, 0, 0, 1], spun), over = outside(turn, roll, p.f, tall);
      if (!over) return { turn, roll, f: p.f, crop: o.crop };
      sx -= over[0]; sy -= over[1];
    }
  }
  return { turn: size, roll: IDLE, f: p.f, crop: o.crop };
}
/** Titik sesudah koreksi dan pembetulan rolling shutter: letaknya di gambar asli. */
export function steadied(turn: Mat3, roll: Vec3, f: number, x: number, y: number): [number, number] {
  const z = turn[6] * x + turn[7] * y + turn[8], X = (turn[0] * x + turn[1] * y + turn[2]) / z, Y = (turn[3] * x + turn[4] * y + turn[5]) / z;
  const a = roll[0] * Y, b = roll[1] * Y, c = roll[2] * Y, u = X / f, v = Y / f, w = 1 + a * v - b * u;
  return [(f * (u + b - c * v)) / w, (f * (v + c * u - a)) / w];
}
/** Seberapa jauh sudut gambar keluar dari rekaman (mendatar, tegak); null bila semuanya di dalam. */
function outside(turn: Mat3, roll: Vec3, f: number, tall: number): [number, number] | null {
  let l = 0, r = 0, t = 0, b = 0;
  for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
    const [u, v] = steadied(turn, roll, f, x, y * tall);
    l = Math.min(l, u + 0.5); r = Math.max(r, u - 0.5); t = Math.min(t, v + tall / 2); b = Math.max(b, v - tall / 2);
  }
  if (l > -1e-7 && r < 1e-7 && t > -1e-7 && b < 1e-7) return null;
  return [(l + r) * 1.001, (t + b) * 1.001];
}

const crops = new WeakMap<Float32Array, Map<string, number>>();
/**
 * Tepi yang perlu dipotong: sekecil mungkin selama hasilnya hampir sehalus potongan terbesar yang masih pantas.
 * Satu angka untuk seluruh rekaman, jadi perbesarannya tetap (gambar tidak "bernapas") dan sama di semua potongan rekaman itu.
 */
export function autoCrop(d: Float32Array, fps: number, o: Pick<Steady, 'mode' | 'amount'>): number {
  const key = `${o.mode}|${o.mode === 'still' ? 0 : o.amount}|${fps}`, known = crops.get(d) ?? new Map<string, number>(), old = known.get(key);
  if (old !== undefined) return old;
  crops.set(d, known);
  const c = findCrop(excerpt(d, Math.round(fps * 40)), fps, o, o.mode === 'still' ? 0.2 : 0.15);
  if (known.size > 60) known.clear();
  known.set(key, c);
  return c;
}
/** Rekaman panjang diwakili empat cuplikan, supaya menggeser pengatur tetap terasa langsung. */
function excerpt(d: Float32Array, long: number): Float32Array {
  const n = steadyFrames(d), parts = 4;
  if (n <= long * parts) return d;
  const out = new Float32Array(STEADY_HEAD + long * parts * STEADY_STRIDE);
  out.set(d.subarray(0, STEADY_HEAD)); out[1] = long * parts;
  for (let k = 0; k < parts; k++) {
    const from = STEADY_HEAD + Math.round(((n - long) * (k + 0.5)) / parts) * STEADY_STRIDE, to = STEADY_HEAD + k * long * STEADY_STRIDE;
    out.set(d.subarray(from, from + long * STEADY_STRIDE), to);
    out[to + 4] = 0;
  }
  return out;
}
function findCrop(d: Float32Array, fps: number, o: Pick<Steady, 'mode' | 'amount'>, most: number): number {
  const n = steadyFrames(d), f = d[2]!;
  /** Sisa goyangan: perubahan kecepatan gambar antarframe (RMS), pecahan lebar gambar. */
  const rest = (crop: number | null) => {
    const r = crop === null ? null : makePlan(d, fps, { ...o, crop }).rows;
    let sum = 0, count = 0;
    for (let i = 1; i + 1 < n; i++) {
      const q = STEADY_HEAD + i * STEADY_STRIDE, p = q + STEADY_STRIDE;
      if (!d[q + 4]! || !d[p + 4]!) continue;
      for (let j = 0; j < 3; j++) { const at = (k: number) => r![k * COLS + j]! + (j < 2 ? r![k * COLS + 7 + j]! : 0), v = d[p + j]! - d[q + j]! - (r ? at(i + 1) - 2 * at(i) + at(i - 1) : 0); sum += v * v; }
      count++;
    }
    return Math.sqrt(sum / Math.max(1, count)) * f;
  };
  const goal = Math.max(1.25 * rest(most), 0.1 * rest(null), 1.5e-4);
  for (const c of [0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.15]) if (c < most && rest(c) <= goal) return c;
  return most;
}
