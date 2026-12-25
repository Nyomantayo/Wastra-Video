/** Mengubah hasil pelacakan (ratusan titik) menjadi sedikit keyframe yang gerakannya halus. */
import { cameraAt, type CameraState } from '../../../../shared/camera.ts';
import { clipBox } from '../../../../shared/layers.ts';
import { clamp, DEG } from '../../../../shared/math.ts';
import type { CameraKeyframe, Clip, Media } from '../../../../shared/project.ts';

export interface PathPoint { t: number; yaw: number; pitch: number }
export type Feel = 'santai' | 'normal' | 'rapat';
/** smooth = lebar penghalusan (detik), slack = objek boleh bergeser sejauh ini dari tengah (bagian dari sudut pandang), gap = jarak keyframe terdekat */
const FEEL: Record<Feel, { smooth: number; slack: number; gap: number }> = {
  santai: { smooth: 1.1, slack: 0.1, gap: 1.4 },
  normal: { smooth: 0.6, slack: 0.055, gap: 0.8 },
  rapat: { smooth: 0.28, slack: 0.025, gap: 0.4 },
};
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const r2 = (v: number) => Math.round(v * 100) / 100, r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Yaw dibuat menerus supaya melewati arah belakang (180 -> -180) tidak dianggap putaran balik. */
export function unwrap(keys: readonly PathPoint[], near = 0): PathPoint[] {
  let prev = near;
  return keys.map((k) => { prev += wrap(k.yaw - prev); return { t: k.t, yaw: prev, pitch: k.pitch }; });
}

/** Penghalusan Gauss terhadap waktu; di ujung jendelanya dicerminkan supaya tidak tertarik ke tengah. */
export function smooth(keys: readonly PathPoint[], sigma: number): PathPoint[] {
  if (keys.length < 3 || sigma <= 0) return [...keys];
  const n = keys.length, first = keys[0]!, last = keys[n - 1]!;
  return keys.map((k, i) => {
    let w = 0, yaw = 0, pitch = 0;
    const add = (t: number, y: number, p: number) => { const g = Math.exp(-((t - k.t) ** 2) / (2 * sigma * sigma)); w += g; yaw += g * y; pitch += g * p; };
    for (let j = i; j >= 0 && k.t - keys[j]!.t < sigma * 3; j--) add(keys[j]!.t, keys[j]!.yaw, keys[j]!.pitch);
    for (let j = i + 1; j < n && keys[j]!.t - k.t < sigma * 3; j++) add(keys[j]!.t, keys[j]!.yaw, keys[j]!.pitch);
    for (let j = 1; j < n && 2 * first.t - keys[j]!.t > k.t - sigma * 3; j++) add(2 * first.t - keys[j]!.t, 2 * first.yaw - keys[j]!.yaw, 2 * first.pitch - keys[j]!.pitch);
    for (let j = n - 2; j >= 0 && 2 * last.t - keys[j]!.t < k.t + sigma * 3; j--) add(2 * last.t - keys[j]!.t, 2 * last.yaw - keys[j]!.yaw, 2 * last.pitch - keys[j]!.pitch);
    return { t: k.t, yaw: yaw / w, pitch: pitch / w };
  });
}

/** Sesudah dihaluskan, beberapa titik per detik sudah cukup. */
const sample = (keys: readonly PathPoint[], step: number) => {
  let next = -Infinity;
  return keys.filter((k, i) => { const take = k.t >= next || i === keys.length - 1; if (take) next = k.t + step; return take; });
};

/**
 * Keyframe kamera yang mengikuti jalur. Keyframe ditambah satu per satu di titik yang paling meleset,
 * dinilai dengan cameraAt() yang sama seperti preview dan ekspor, sampai melesetnya cukup kecil.
 * Sudut pandang, kemiringan, dan lensa memakai `view`.
 */
export function followCamera(keys: readonly PathPoint[], view: CameraState, feel: Feel = 'normal', maxKeys = 300): CameraKeyframe[] {
  if (!keys.length) return [];
  const f = FEEL[feel], path = sample(smooth(unwrap(keys, view.yaw), f.smooth), 0.12), slack = clamp(view.fov, 20, 160) * f.slack;
  const make = (p: PathPoint): CameraKeyframe => ({ t: r3(p.t), yaw: r2(p.yaw), pitch: r2(clamp(p.pitch, -90, 90)), roll: view.roll, fov: view.fov, lens: view.lens, ease: 'smooth' });
  const chosen = new Set([0, path.length - 1]);
  const build = () => [...chosen].sort((a, b) => a - b).map((i) => make(path[i]!));
  let out = build();
  if (out.length > 1 && Math.max(...path.map((p) => Math.hypot((p.yaw - path[0]!.yaw) * Math.cos(p.pitch * DEG), p.pitch - path[0]!.pitch))) < slack) {
    // Objek hampir diam: satu pandangan tetap lebih enak dilihat daripada gerakan kecil.
    const mid = (k: 'yaw' | 'pitch') => path.reduce((s, p) => s + p[k], 0) / path.length;
    return [make({ t: path[0]!.t, yaw: mid('yaw'), pitch: mid('pitch') })];
  }
  while (chosen.size < Math.min(maxKeys, path.length)) {
    let worst = -1, error = slack;
    path.forEach((p, i) => {
      if (chosen.has(i) || out.some((k) => Math.abs(k.t - p.t) < f.gap)) return;
      const c = cameraAt(out, p.t), e = Math.hypot((c.yaw - p.yaw) * Math.cos(p.pitch * DEG), c.pitch - p.pitch);
      if (e > error) { error = e; worst = i; }
    });
    if (worst < 0) break;
    chosen.add(worst);
    out = build();
  }
  return out;
}

/**
 * Video biasa yang bingkainya harus mengikuti objek: dibuat memenuhi layar, dan bila seluruh gambar sudah terlihat,
 * diperbesar sedikit supaya ada ruang untuk bergeser.
 */
export function roomToFollow(clip: Pick<Clip, 'scale' | 'fit'>, m: Pick<Media, 'is360' | 'width' | 'height'>, W: number, H: number): { patch: { fit?: 'cover' }; view: (v: CameraState) => CameraState } {
  if (m.is360) return { patch: {}, view: (v) => v };
  const { crop } = clipBox({ ...clip, fit: 'cover' }, m, W, H), tight = Math.min(...crop) > 0.9;
  return { patch: clip.fit === 'contain' ? { fit: 'cover' } : {}, view: (v) => ({ ...v, fov: tight ? Math.min(v.fov, 72) : Math.min(v.fov, 100) }) };
}

/** Jarak terjauh (derajat) antara kamera hasil dan jalur asli; untuk uji. */
export function followError(camera: readonly CameraKeyframe[], keys: readonly PathPoint[]): number {
  return Math.max(...keys.map((k) => { const c = cameraAt(camera, k.t); return Math.hypot(wrap(c.yaw - k.yaw) * Math.cos(k.pitch * DEG), c.pitch - k.pitch); }));
}

/** Buang titik yang sudah terwakili garis lurus (Douglas-Peucker); dipakai sensor dan tempelan yang harus menempel rapat. */
export function thin(keys: readonly PathPoint[], tolerance: number): PathPoint[] {
  const p = unwrap(keys, keys[0]?.yaw ?? 0), keep = new Uint8Array(p.length), stack: [number, number][] = [[0, p.length - 1]];
  if (p.length < 3) return p.map((k) => ({ t: r3(k.t), yaw: r2(k.yaw), pitch: r2(k.pitch) }));
  keep[0] = keep[p.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop()!, A = p[a]!, B = p[b]!;
    let far = -1, dist = tolerance;
    for (let i = a + 1; i < b; i++) {
      const u = (p[i]!.t - A.t) / Math.max(1e-9, B.t - A.t), d = Math.hypot(p[i]!.yaw - A.yaw - (B.yaw - A.yaw) * u, p[i]!.pitch - A.pitch - (B.pitch - A.pitch) * u);
      if (d > dist) { dist = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return p.filter((_, i) => keep[i]).map((k) => ({ t: r3(k.t), yaw: r2(k.yaw), pitch: r2(k.pitch) }));
}
/** Ukuran yang menutupi hampir semua titik (persentil ke-90), jadi satu lonjakan tidak membesarkan semuanya. */
export const typicalSize = (sizes: readonly number[], q = 0.9) => [...sizes].sort((a, b) => a - b)[Math.min(sizes.length - 1, Math.floor(sizes.length * q))] ?? 0;
