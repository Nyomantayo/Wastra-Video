/**
 * Gyro + accelerometer -> gerakan kamera tiap frame, untuk stabilisasi di preview dan ekspor.
 * Susunan hasilnya ada di shared/camera.ts (MOTION_STRIDE). Tiga hal dihitung:
 *   1. orientasi: gyro murni, dengan arah gravitasi sebagai koreksi yang sangat halus,
 *   2. ayunan posisi kamera akibat langkah kaki, dari accelerometer,
 *   3. putaran kamera selama sensor membaca satu gambar baris demi baris (rolling shutter).
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { MOTION_FILE, MOTION_STRIDE } from '../../shared/camera.ts';
import { qConj, qFromAxis, qMul, qNorm, qRotate, qSlerp, type Quat, type Vec3 } from '../../shared/math.ts';
import type { InsvInfo } from './insv.ts';
import { lensBlock, NEUTRAL_SEAM } from './params.ts';

/** Waktu (detik) sampai arah gravitasi dari accelerometer sepenuhnya mengoreksi gyro. */
const GRAVITY_TAU = 2.5;
/** Penghalusan koreksi gravitasi, detik. Tanpa ini hentakan langkah terbaca sebagai kemiringan dan gambar bergoyang pelan. */
const LEVEL_SMOOTH = 1.5;
/** Sigma penghalusan arah hadap untuk mode "follow", detik. */
const FOLLOW_SIGMA = 0.8;
/** Gerakan posisi yang lebih lambat dari ini (detik) dianggap jalan yang wajar dan tidak diredam. */
const STEP_SIGMA = 0.4;
/** Ayunan yang lebih jauh dari ini (meter) pasti bukan langkah, mis. kamera terbentur. */
const STEP_LIMIT = 0.1;
/** Frame dicatat sekian mikrodetik lebih awal dari jam gyro (terukur pada X5 dari gerakan gambarnya). */
const CLOCK_LAG = 1500;
const G = 9.81, GRID = 5000;

/** Sumbu IMU X5 -> badan kamera: x = imuZ, y = imuX, z = imuY (terukur, lihat docs/ARSITEKTUR.md). */
const toBody = (x: number, y: number, z: number): Vec3 => [z, x, y];

/** Putaran dunia terkecil yang membawa arah "atas" terukur ke (0,-1,0), dikali bobot k. */
function level(q: Quat, a: Vec3, k: number): Quat {
  const len = Math.hypot(a[0], a[1], a[2]);
  if (Math.abs(len - 1) > 0.12) return q;
  const [w, x, y, z] = q;
  // u = q * a / |a|
  const tx = 2 * (y * a[2] - z * a[1]), ty = 2 * (z * a[0] - x * a[2]), tz = 2 * (x * a[1] - y * a[0]);
  const ux = (a[0] + w * tx + y * tz - z * ty) / len;
  const uy = (a[1] + w * ty + z * tx - x * tz) / len;
  const uz = (a[2] + w * tz + x * ty - y * tx) / len;
  const angle = Math.acos(Math.max(-1, Math.min(1, -uy)));
  return angle < 1e-7 ? q : qMul(qFromAxis([uz, 0, -ux], angle * k), q);
}

/** Rata-rata bergerak tiga kali, hampir sama dengan Gauss. */
function smooth(x: Float64Array, radius: number): Float64Array {
  const n = x.length, sum = new Float64Array(n + 1);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i]! + x[i]!;
    const o = new Float64Array(n);
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - radius), b = Math.min(n, i + radius + 1); o[i] = (sum[b]! - sum[a]!) / (b - a); }
    x = o;
  }
  return x;
}

/** FFT di tempat, panjang pangkat dua. `inverse` tidak membagi n. */
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = ((inverse ? 2 : -2) * Math.PI) / len, cos = new Float64Array(half), sin = new Float64Array(half);
    for (let k = 0; k < half; k++) { cos[k] = Math.cos(step * k); sin[k] = Math.sin(step * k); }
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const a = i + k, b = a + half, xr = re[b]! * cos[k]! - im[b]! * sin[k]!, xi = re[b]! * sin[k]! + im[b]! * cos[k]!;
      re[b] = re[a]! - xr; im[b] = im[a]! - xi;
      re[a] = re[a]! + xr; im[a] = im[a]! + xi;
    }
  }
}

/** Percepatan (m/dtk2, tiap `dt` detik) -> posisi, hanya bagian yang lebih cepat dari STEP_SIGMA. */
export function sway(x: Float64Array, y: Float64Array, dt: number): void {
  let n = 1;
  while (n < x.length + 10 / dt) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x); im.set(y);
  fft(re, im, false);
  re[0] = im[0] = 0;
  for (let i = 1; i < n; i++) {
    const w = (2 * Math.PI * Math.min(i, n - i)) / (n * dt), h = 1 - Math.exp(-0.5 * (w * STEP_SIGMA) ** 2), k = -(h * h) / (w * w) / n;
    re[i] = re[i]! * k; im[i] = im[i]! * k;
  }
  fft(re, im, true);
  x.set(re.subarray(0, x.length)); y.set(im.subarray(0, y.length));
}

/** Letak baris (pecahan tinggi gambar dari tengah) per radian dari poros lensa. */
function rowScale(info: InsvInfo): number {
  const l = lensBlock(info, 0, NEUTRAL_SEAM), th = 1.2, r = Math.sin(th) / (Math.cos(th) + l[0]!), r2 = r * r;
  return (r * (1 + r2 * (l[5]! + r2 * (l[6]! + r2 * l[7]!))) * l[2]!) / th;
}

export function computeMotion(info: InsvInfo, frames: number, fps: number): Float32Array | null {
  const imu = info.imu;
  if (!imu || imu.length < 70 || !info.firstFrameTs) return null;
  const n = imu.length / 7, shots = info.shots && info.shots.length >= frames * 2 ? info.shots : null;
  /** saat baris tengah gambar terpapar, mikrodetik: catatan waktunya menunjuk akhir pencahayaan */
  const frameTs = (i: number) => (shots ? shots[i * 2]! + CLOCK_LAG - shots[i * 2 + 1]! * 5e5 : info.firstFrameTs + (i * 1e6) / fps);
  if (frameTs(0) > imu[(n - 1) * 7]! || frameTs(frames - 1) < imu[0]!) return null;

  // Titik awal: rata-rata accelerometer 0,3 detik pertama.
  const a0: Vec3 = [0, 0, 0], lead = Math.min(300, n);
  for (let i = 0; i < lead; i++) {
    const a = toBody(imu[i * 7 + 1]!, imu[i * 7 + 2]!, imu[i * 7 + 3]!);
    a0[0] += a[0] / lead; a0[1] += a[1] / lead; a0[2] += a[2] / lead;
  }
  let q: Quat = [1, 0, 0, 0];
  for (let i = 0; i < 4; i++) q = qNorm(level(q, a0, 1));

  // ---- orientasi: gyro murni, dan koreksinya (gabungan gravitasi x kebalikan gyro) pada kisi 10 ms ----
  const every = Math.max(1, Math.round((n - 1) / Math.max(1, (imu[(n - 1) * 7]! - imu[0]!) / 1e4))), marks = Math.ceil(n / every);
  const gyro = new Float64Array(n * 4), fix = [0, 1, 2, 3].map(() => new Float64Array(marks));
  let g = q, last: Quat = [1, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    gyro.set(g, i * 4);
    if (i % every === 0) {
      const c = qMul(q, qConj(g)), s = c[0] * last[0] + c[1] * last[1] + c[2] * last[2] + c[3] * last[3] < 0 ? -1 : 1;
      last = [c[0] * s, c[1] * s, c[2] * s, c[3] * s];
      for (let j = 0; j < 4; j++) fix[j]![i / every] = last[j]!;
    }
    const dt = i + 1 < n ? (imu[(i + 1) * 7]! - imu[i * 7]!) * 1e-6 : 0;
    if (dt <= 0 || dt > 0.1) continue;
    const w = toBody(imu[i * 7 + 4]!, imu[i * 7 + 5]!, imu[i * 7 + 6]!), turn = qFromAxis(w, Math.hypot(w[0], w[1], w[2]) * dt);
    g = qNorm(qMul(g, turn));
    q = qNorm(level(qMul(q, turn), toBody(imu[i * 7 + 1]!, imu[i * 7 + 2]!, imu[i * 7 + 3]!), dt / GRAVITY_TAU));
  }
  const calm = fix.map((x) => smooth(x, Math.round(LEVEL_SMOOTH * 100)));
  /** orientasi pada sampel IMU ke-i (boleh pecahan) */
  const attitude = (x: number): Quat => {
    const i = Math.max(0, Math.min(n - 2, Math.floor(x))), c = Math.min(marks - 1, x / every), a = Math.max(0, Math.min(marks - 2, Math.floor(c))), k = c - a;
    const pick = (j: number): Quat => [gyro[j * 4]!, gyro[j * 4 + 1]!, gyro[j * 4 + 2]!, gyro[j * 4 + 3]!], e = calm.map((v) => (marks < 2 ? v[0]! : v[a]! * (1 - k) + v[a + 1]! * k)) as Quat;
    return qNorm(qMul(qNorm(e), qSlerp(pick(i), pick(i + 1), Math.max(0, Math.min(1, x - i)))));
  };
  const sampleAt = (t: number): number => {
    let a = 0, b = n - 1;
    if (t <= imu[0]!) return 0;
    if (t >= imu[b * 7]!) return b;
    while (b - a > 1) { const m = (a + b) >> 1; if (imu[m * 7]! <= t) a = m; else b = m; }
    return a + (t - imu[a * 7]!) / Math.max(1, imu[b * 7]! - imu[a * 7]!);
  };

  // ---- ayunan langkah: percepatan di sumbu dunia pada kisi 5 ms, dijumlah dua kali ----
  const start = imu[0]!, cells = Math.max(2, Math.ceil((imu[(n - 1) * 7]! - start) / GRID) + 1), acc = [0, 1, 2].map(() => new Float64Array(cells)), hits = new Uint16Array(cells);
  for (let i = 0; i < n; i++) {
    const c = Math.round((imu[i * 7]! - start) / GRID);
    if (c < 0 || c >= cells) continue;
    const a = qRotate(attitude(i), toBody(imu[i * 7 + 1]!, imu[i * 7 + 2]!, imu[i * 7 + 3]!));
    acc[0]![c]! += a[0]; acc[1]![c]! += a[1] + 1; acc[2]![c]! += a[2]; hits[c]!++;
  }
  for (const a of acc) for (let c = 0; c < cells; c++) a[c] = hits[c] ? (a[c]! / hits[c]!) * G : 0;
  const spare = new Float64Array(cells);
  sway(acc[0]!, acc[1]!, GRID / 1e6);
  sway(acc[2]!, spare, GRID / 1e6);
  const swayAt = (t: number): Vec3 => {
    const c = Math.max(0, Math.min(cells - 1.001, (t - start) / GRID)), i = Math.floor(c), k = c - i;
    const p = acc.map((a) => a[i]! * (1 - k) + a[i + 1]! * k), far = Math.hypot(p[0]!, p[1]!, p[2]!), s = far > STEP_LIMIT ? STEP_LIMIT / far : 1;
    return [p[0]! * s, p[1]! * s, p[2]! * s];
  };

  // ---- per frame ----
  const out = new Float32Array(frames * MOTION_STRIDE), half = info.rollingShutterMs > 0 && info.rollingShutterMs < 100 ? info.rollingShutterMs * 500 : 0, rows = rowScale(info);
  const vector = (r: Quat): Vec3 => { const v = Math.hypot(r[1], r[2], r[3]), k = v < 1e-9 ? 2 : (2 * Math.atan2(v, r[0])) / v; return [r[1] * k, r[2] * k, r[3] * k]; };
  const heading = new Float64Array(frames), world: Quat[] = new Array(frames);
  for (let i = 0; i < frames; i++) {
    const t = frameTs(i), o = i * MOTION_STRIDE, mid = attitude(sampleAt(t));
    world[i] = mid;
    out.set(swayAt(t), o + 5);
    if (half) {
      const turned = (d: number) => { const r = qMul(qConj(mid), attitude(sampleAt(t + d))); return vector(r[0] < 0 ? [-r[0], -r[1], -r[2], -r[3]] : r); }, a = turned(-half), b = turned(half);
      for (let j = 0; j < 3; j++) { out[o + 8 + j] = (b[j]! - a[j]!) * rows; out[o + 11 + j] = 2 * (a[j]! + b[j]!) * rows * rows; }
    }
    // Arah hadap: putaran terhadap sumbu vertikal.
    let h = 2 * Math.atan2(mid[2], mid[0]);
    if (i > 0) h += Math.round((heading[i - 1]! - h) / (2 * Math.PI)) * 2 * Math.PI;
    heading[i] = h;
  }
  // Arah hadap di-nol-kan pada frame pertama.
  const h0 = heading[0]!, zero = qFromAxis([0, 1, 0], -h0), r = Math.ceil(FOLLOW_SIGMA * 3 * fps);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / (FOLLOW_SIGMA * fps)) ** 2));
  for (let i = 0; i < frames; i++) {
    const o = i * MOTION_STRIDE;
    out.set(qNorm(qMul(zero, world[i]!)), o);
    out.set(qRotate(zero, [out[o + 5]!, out[o + 6]!, out[o + 7]!]), o + 5);
    let s = 0, ws = 0;
    for (let k = -r; k <= r; k++) {
      const j = Math.max(0, Math.min(frames - 1, i + k)), w = kernel[k + r]!;
      s += heading[j]! * w; ws += w;
    }
    out[o + 4] = s / ws - h0;
  }
  return out;
}

export function writeMotion(folder: string, motion: Float32Array): void {
  const file = `${folder}/${MOTION_FILE}`;
  writeFileSync(`${file}.part`, new Uint8Array(motion.buffer, motion.byteOffset, motion.byteLength));
  renameSync(`${file}.part`, file);
}
/** Data gerakan versi pertama (motion.bin, 5 angka per frame) ke susunan sekarang, tanpa ayunan dan rolling shutter. */
export function upgradeMotion(folder: string): Float32Array | null {
  const file = `${folder}/motion.bin`;
  if (!existsSync(file)) return null;
  const b = readFileSync(file), old = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), n = Math.floor(old.length / 5), out = new Float32Array(n * MOTION_STRIDE);
  for (let i = 0; i < n; i++) out.set(old.subarray(i * 5, i * 5 + 5), i * MOTION_STRIDE);
  return out;
}
