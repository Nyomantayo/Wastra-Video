/** Kamera virtual: interpolasi keyframe, proyeksi, dan stabilisasi. Dipakai preview (browser) dan ekspor (server). */
import { apply, clamp, DEG, IDENTITY, lerp, mul, qSlerp, qToMat, rotX, rotY, rotZ, transpose, type Mat3, type Quat, type Vec3 } from './math.ts';
import type { CameraKeyframe, Clip } from './project.ts';

export interface CameraState { yaw: number; pitch: number; roll: number; fov: number; lens: number }
export const DEFAULT_CAMERA: CameraState = { yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0 };
const PROPS = ['yaw', 'pitch', 'roll', 'fov', 'lens'] as const;

/** Keadaan kamera pada waktu media t (detik). */
export const cameraAt = (keys: readonly CameraKeyframe[], t: number): CameraState => (keys.length ? valuesAt(keys, t, PROPS) : { ...DEFAULT_CAMERA });
/** Nilai keyframe pada waktu t; dipakai kamera dan gerakan overlay. Butuh minimal satu titik. */
export function valuesAt<P extends string>(keys: readonly ({ t: number; ease: CameraKeyframe['ease'] } & Record<P, number>)[], t: number, props: readonly P[]): Record<P, number> {
  const n = keys.length, pick = (k: Record<P, number>) => Object.fromEntries(props.map((p) => [p, k[p]])) as Record<P, number>;
  if (t <= keys[0]!.t) return pick(keys[0]!);
  if (t >= keys[n - 1]!.t) return pick(keys[n - 1]!);
  let i = 0;
  while (i < n - 2 && t >= keys[i + 1]!.t) i++;
  const a = keys[i]!, b = keys[i + 1]!, h = b.t - a.t;
  if (h <= 1e-9) return pick(b);
  const u = (t - a.t) / h;
  if (a.ease === 'hold') return pick(a);
  const out = {} as Record<P, number>;
  if (a.ease === 'smooth') {
    // Hermite kubik monoton (Fritsch-Carlson): mulus melewati keyframe tanpa melampaui nilainya.
    const slope = (p: P, j: number) => (keys[j + 1]![p] - keys[j]![p]) / Math.max(1e-9, keys[j + 1]!.t - keys[j]!.t);
    const tangent = (p: P, j: number) => {
      if (j === 0 || j === n - 1) return 0;
      const l = keys[j - 1]!.ease === 'smooth' ? slope(p, j - 1) : 0, r = keys[j]!.ease === 'smooth' ? slope(p, j) : 0;
      return l * r <= 0 ? 0 : (2 * l * r) / (l + r);
    };
    const u2 = u * u, u3 = u2 * u;
    for (const p of props)
      out[p] = (2 * u3 - 3 * u2 + 1) * a[p] + (u3 - 2 * u2 + u) * h * tangent(p, i) + (-2 * u3 + 3 * u2) * b[p] + (u3 - u2) * h * tangent(p, i + 1);
    return out;
  }
  const k = a.ease === 'ease' ? u * u * u * (u * (6 * u - 15) + 10) : u;
  for (const p of props) out[p] = lerp(a[p], b[p], k);
  return out;
}

/** Batas FOV yang masih bisa digambar untuk kelengkungan lensa tertentu. */
export function maxFov(lens: number): number {
  return Math.min(340, (Math.acos(-clamp(lens, 0, 1)) / DEG) * 2 * 0.94);
}
/** Jari-jari proyeksi pada setengah sisi terpanjang layar. */
export function projectionRadius(fov: number, lens: number): number {
  const h = (clamp(fov, 5, maxFov(lens)) / 2) * DEG;
  return ((1 + lens) * Math.sin(h)) / (lens + Math.cos(h));
}

/** Baris motion.bin: [qw,qx,qy,qz, headingHalus(rad)] per frame sumber. */
export const MOTION_STRIDE = 5;

/** Rotasi arah pandang -> badan kamera pada waktu media t. */
export function viewRotation(cam: Pick<CameraState, 'yaw' | 'pitch' | 'roll'>, mode: Clip['stabilization'], motion: Float32Array | null, t: number, fps: number): Mat3 {
  const local = mul(mul(rotY(cam.yaw * DEG), rotX(cam.pitch * DEG)), rotZ(cam.roll * DEG));
  if (mode === 'off' || !motion || motion.length < MOTION_STRIDE) return local;
  const n = motion.length / MOTION_STRIDE;
  const f = clamp(t * fps, 0, n - 1), i = Math.min(Math.floor(f), Math.max(0, n - 2)), k = f - i;
  const o = i * MOTION_STRIDE, p = Math.min(n - 1, i + 1) * MOTION_STRIDE;
  const q = qSlerp([motion[o]!, motion[o + 1]!, motion[o + 2]!, motion[o + 3]!] as Quat, [motion[p]!, motion[p + 1]!, motion[p + 2]!, motion[p + 3]!] as Quat, k);
  const world = mode === 'follow' ? mul(rotY(lerp(motion[o + 4]!, motion[p + 4]!, k)), local) : local;
  return mul(transpose(qToMat(q)), world);
}

/** Arah (yaw, pitch) dari titik layar ternormalisasi (-1..1 pada sisi terpanjang, y ke bawah). */
export function screenToAngles(nx: number, ny: number, cam: CameraState): { yaw: number; pitch: number } {
  const rh = projectionRadius(cam.fov, cam.lens), qx = nx * rh, qy = ny * rh, r = Math.hypot(qx, qy), rr = r / (1 + cam.lens);
  const th = Math.asin(clamp((rr * cam.lens) / Math.sqrt(1 + rr * rr), -1, 1)) + Math.atan(rr);
  const s = r > 1e-9 ? Math.sin(th) / r : 0;
  const v: Vec3 = apply(mul(mul(rotY(cam.yaw * DEG), rotX(cam.pitch * DEG)), rotZ(cam.roll * DEG)), [qx * s, qy * s, Math.cos(th)]);
  return { yaw: Math.atan2(v[0], v[2]) / DEG, pitch: -Math.asin(clamp(v[1], -1, 1)) / DEG };
}
/**
 * Kebalikan screenToAngles: arah dunia -> posisi layar ternormalisasi (-1..1 pada sisi terpanjang).
 * `visible` false bila arah itu berada di belakang kamera / di luar proyeksi.
 */
export function anglesToScreen(yaw: number, pitch: number, cam: CameraState): { x: number; y: number; visible: boolean } {
  const cp = Math.cos(pitch * DEG), world: Vec3 = [Math.sin(yaw * DEG) * cp, -Math.sin(pitch * DEG), Math.cos(yaw * DEG) * cp];
  const v = apply(transpose(mul(mul(rotY(cam.yaw * DEG), rotX(cam.pitch * DEG)), rotZ(cam.roll * DEG))), world);
  const rh = projectionRadius(cam.fov, cam.lens), den = cam.lens + v[2];
  if (den <= 0.05) return { x: Math.sign(v[0]) * 9, y: Math.sign(v[1]) * 9, visible: false };
  return { x: ((1 + cam.lens) * v[0]) / den / rh, y: ((1 + cam.lens) * v[1]) / den / rh, visible: true };
}
export { IDENTITY };
