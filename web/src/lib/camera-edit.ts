/** Aturan mengedit kamera virtual: pandangan tetap dan keyframe otomatis. */
import { cameraAt, maxFov, type CameraState } from '../../../shared/camera.ts';
import { clamp, wrapDeg } from '../../../shared/math.ts';
import type { CameraKeyframe, Clip, VideoOverlay } from '../../../shared/project.ts';
import type { OpInput } from '../../../shared/ops.ts';
import { setUi, useUi } from '../state/ui.ts';

/** Playhead sedekat ini dengan keyframe dianggap sedang mengedit keyframe itu. */
export const KEY_SNAP = 0.07;
export type CameraMode = 'static' | 'armed' | 'animated';

export const keyNear = (clip: Pick<Clip, 'camera'>, t: number) =>
  clip.camera.filter((k) => Math.abs(k.t - t) <= KEY_SNAP).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];

export function cameraMode(clip: Pick<Clip, 'id' | 'camera'>, armed = useUi.getState().armed): CameraMode {
  if (clip.camera.length >= 2) return 'animated';
  return clip.camera.length === 1 && armed[clip.id] ? 'armed' : 'static';
}

/** Sudut yang sama dengan yaw, dipilih putaran yang paling dekat dengan ref. */
export const nearestTurn = (yaw: number, ref: number) => ref + wrapDeg(yaw - ref);
const cleanYaw = (yaw: number) => Math.round(wrapDeg(yaw) * 100) / 100;
const round = (v: number, d = 100) => Math.round(v * d) / d;

export function cleanCamera(c: CameraState): CameraState {
  const lens = clamp(c.lens, 0, 1);
  return { yaw: round(clamp(c.yaw, -3600, 3600)), pitch: round(clamp(c.pitch, -90, 90)), roll: round(clamp(c.roll, -360, 360)), lens: round(lens, 1000), fov: round(clamp(c.fov, 10, maxFov(lens))) };
}

/**
 * Operasi untuk mengubah pandangan pada waktu sumber t.
 * 0-1 keyframe: satu pandangan tetap untuk seluruh klip. Setelah animasi dimulai: keyframe di t dibuat atau diperbarui.
 */
export function setCameraOps(clip: Clip, t: number, patch: Partial<CameraState>): OpInput[] {
  const now = cameraAt(clip.camera, t), mode = cameraMode(clip);
  if (mode === 'static') {
    const old = clip.camera[0], next = cleanCamera({ ...now, ...patch });
    next.yaw = cleanYaw(next.yaw);
    return [{ op: 'clip.update', id: clip.id, patch: { camera: [{ t: old?.t ?? clip.in, ease: old?.ease ?? 'smooth', ...next }] } }];
  }
  const near = keyNear(clip, t), at = near?.t ?? t;
  const next = { ...now, ...patch };
  // Keyframe baru memakai putaran terdekat dengan keyframe sebelumnya supaya kamera tidak berputar jauh tanpa diminta.
  // Keyframe yang sudah ada dibiarkan menempel pada nilainya sendiri (mis. ujung putaran 360 yang disengaja).
  const before = clip.camera.filter((k) => k.t < at - 1e-6).at(-1);
  if (patch.yaw !== undefined && !near && before) next.yaw = nearestTurn(patch.yaw, before.yaw);
  const ease = near?.ease ?? before?.ease ?? 'smooth';
  return [{ op: 'camera.set', id: clip.id, key: { t: near ? at : round(at, 1000), ease, ...cleanCamera(next) } }];
}

/** Detik media sumber yang tampil di video kecil pada waktu timeline t. */
export const pipSource = (o: VideoOverlay, t: number) => o.in + clamp(t - o.start, 0, o.duration) * o.speed;
/** Kamera video kecil: satu pandangan tetap; bila sudah dianimasikan (mis. oleh AI agent), keyframe di t yang berubah. */
export function pipCamera(o: VideoOverlay, t: number, patch: Partial<CameraState>): CameraKeyframe[] {
  const next = cleanCamera({ ...cameraAt(o.camera, t), ...patch });
  if (o.camera.length < 2) return [{ t: o.camera[0]?.t ?? o.in, ease: 'smooth', ...next, yaw: cleanYaw(next.yaw) }];
  const near = keyNear(o, t);
  return [...o.camera.filter((k) => k !== near), { t: near?.t ?? round(t, 1000), ease: near?.ease ?? 'smooth' as const, ...next }].sort((a, b) => a.t - b.t);
}

/** Tombol berlian: pasang keyframe di t dengan pandangan saat ini. */
export function addKeyOps(clip: Clip, t: number): OpInput[] {
  const key = { ...cleanCamera(cameraAt(clip.camera, t)), t: round(t, 1000), ease: 'smooth' as const };
  const mode = cameraMode(clip);
  setUi((s) => ({ armed: { ...s.armed, [clip.id]: true } }));
  if (mode === 'static') return [{ op: 'clip.update', id: clip.id, patch: { camera: [key] } }];
  return [{ op: 'camera.set', id: clip.id, key }];
}
