/**
 * Gyro + accelerometer -> orientasi kamera tiap frame.
 * Hasil per frame: 5 float [qw,qx,qy,qz, headingHalus]; q memutar badan kamera -> dunia (y dunia = bawah).
 */
import { qFromAxis, qMul, qNorm, type Quat, type Vec3 } from '../../shared/math.ts';
import type { InsvInfo } from './insv.ts';

export const MOTION_STRIDE = 5;
/** Waktu (detik) sampai arah gravitasi dari accelerometer sepenuhnya mengoreksi gyro. */
const GRAVITY_TAU = 2.5;
/** Sigma penghalusan arah hadap untuk mode "follow", detik. */
const FOLLOW_SIGMA = 0.8;

/** Sumbu IMU X5 -> badan kamera: x = imuZ, y = imuX, z = imuY (terukur, lihat docs/ARSITEKTUR.md). */
const toBody = (x: number, y: number, z: number): Vec3 => [z, x, y];

export function computeMotion(info: InsvInfo, frames: number, fps: number): Float32Array | null {
  const imu = info.imu;
  if (!imu || imu.length < 70 || !info.firstFrameTs) return null;
  const n = imu.length / 7;
  const frameTs = (i: number) => info.firstFrameTs + (i * 1e6) / fps;
  if (frameTs(0) > imu[(n - 1) * 7]! || frameTs(frames - 1) < imu[0]!) return null;

  // Putaran dunia terkecil yang membawa arah "atas" terukur ke (0,-1,0), dikali bobot k.
  const level = (q: Quat, a: Vec3, k: number): Quat => {
    const len = Math.hypot(a[0], a[1], a[2]);
    if (Math.abs(len - 1) > 0.12) return q;
    const [w, x, y, z] = q;
    // u = q * a / |a|
    const tx = 2 * (y * a[2] - z * a[1]), ty = 2 * (z * a[0] - x * a[2]), tz = 2 * (x * a[1] - y * a[0]);
    const ux = (a[0] + w * tx + y * tz - z * ty) / len;
    const uy = (a[1] + w * ty + z * tx - x * tz) / len;
    const uz = (a[2] + w * tz + x * ty - y * tx) / len;
    const angle = Math.acos(Math.max(-1, Math.min(1, -uy)));
    if (angle < 1e-7) return q;
    return qMul(qFromAxis([uz, 0, -ux], angle * k), q);
  };

  // Titik awal: rata-rata accelerometer 0,3 detik pertama.
  const a0: Vec3 = [0, 0, 0];
  const lead = Math.min(300, n);
  for (let i = 0; i < lead; i++) {
    const a = toBody(imu[i * 7 + 1]!, imu[i * 7 + 2]!, imu[i * 7 + 3]!);
    a0[0] += a[0] / lead; a0[1] += a[1] / lead; a0[2] += a[2] / lead;
  }
  let q: Quat = [1, 0, 0, 0];
  for (let i = 0; i < 4; i++) q = qNorm(level(q, a0, 1));

  const out = new Float32Array(frames * MOTION_STRIDE);
  let f = 0;
  const emit = () => { out.set(q, f * MOTION_STRIDE); f++; };
  for (let i = 0; i < n && f < frames; i++) {
    const t = imu[i * 7]!;
    while (f < frames && frameTs(f) <= t) emit();
    if (i + 1 >= n) break;
    const dt = (imu[(i + 1) * 7]! - t) * 1e-6;
    if (dt <= 0 || dt > 0.1) continue;
    const w = toBody(imu[i * 7 + 4]!, imu[i * 7 + 5]!, imu[i * 7 + 6]!);
    q = qMul(q, qFromAxis(w, Math.hypot(w[0], w[1], w[2]) * dt));
    q = qNorm(level(q, toBody(imu[i * 7 + 1]!, imu[i * 7 + 2]!, imu[i * 7 + 3]!), dt / GRAVITY_TAU));
  }
  while (f < frames) emit();

  // Arah hadap (putaran terhadap sumbu vertikal), di-nol-kan pada frame pertama.
  const heading = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    const o = i * MOTION_STRIDE;
    let h = 2 * Math.atan2(out[o + 2]!, out[o]!);
    if (i > 0) h += Math.round((heading[i - 1]! - h) / (2 * Math.PI)) * 2 * Math.PI;
    heading[i] = h;
  }
  const h0 = heading[0]!, fix = qFromAxis([0, 1, 0], -h0);
  const r = Math.ceil(FOLLOW_SIGMA * 3 * fps);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / (FOLLOW_SIGMA * fps)) ** 2));
  for (let i = 0; i < frames; i++) {
    const o = i * MOTION_STRIDE;
    out.set(qNorm(qMul(fix, [out[o]!, out[o + 1]!, out[o + 2]!, out[o + 3]!])), o);
    let s = 0, ws = 0;
    for (let k = -r; k <= r; k++) {
      const j = Math.max(0, Math.min(frames - 1, i + k)), w = kernel[k + r]!;
      s += heading[j]! * w; ws += w;
    }
    out[o + 4] = s / ws - h0;
  }
  return out;
}
