/** Hubungan titik di layar preview dengan arah pada rekaman (derajat pada 360, persen dari tengah pada video biasa). */
import { anglesToScreen, screenToAngles, type CameraState } from '../../../../shared/camera.ts';
import { clipBox, flatLook, flatToFrame, frameToFlat, type FlatView } from '../../../../shared/layers.ts';
import { clamp, DEG } from '../../../../shared/math.ts';
import type { Current } from '../../lib/actions.ts';
import { viewAt } from '../../preview/look.ts';

export interface Spot { yaw: number; pitch: number; size: number }
interface Frame { cx: number; cy: number; half: number; w: number; h: number; cam: CameraState | null; flat: FlatView }

/** Bingkai klip pada area W x H piksel. */
function frameOf(c: Current, W: number, H: number): Frame {
  const m = c.media!, box = clipBox(c.clip, m, W, H);
  return { cx: W * (0.5 + c.clip.x), cy: H * (0.5 + c.clip.y), half: Math.max(box.width, box.height) / 2, w: box.width, h: box.height, cam: m.is360 ? viewAt(c) : null, flat: flatLook(c.clip, box.crop, m, c.source) };
}
export function toSpot(c: Current, x: number, y: number, W: number, H: number): { yaw: number; pitch: number } {
  const f = frameOf(c, W, H);
  if (f.cam) return screenToAngles((x - f.cx) / f.half, (y - f.cy) / f.half, f.cam);
  const at = frameToFlat(f.flat, c.media!, (x - f.cx) / f.w, (y - f.cy) / f.h);
  return { yaw: clamp(at.yaw, -50, 50), pitch: clamp(at.pitch, -50, 50) };
}
/** Sudut antara dua arah, derajat. */
function between(a: { yaw: number; pitch: number }, b: { yaw: number; pitch: number }): number {
  const d = Math.sin(a.pitch * DEG) * Math.sin(b.pitch * DEG) + Math.cos(a.pitch * DEG) * Math.cos(b.pitch * DEG) * Math.cos((a.yaw - b.yaw) * DEG);
  return Math.acos(clamp(d, -1, 1)) / DEG;
}
/** Kotak yang ditarik pengguna -> pusat dan lebar objek. */
export function boxToSpot(c: Current, x0: number, y0: number, x1: number, y1: number, W: number, H: number): Spot {
  const y = (y0 + y1) / 2, mid = toSpot(c, (x0 + x1) / 2, y, W, H), a = toSpot(c, Math.min(x0, x1), y, W, H), b = toSpot(c, Math.max(x0, x1), y, W, H);
  return { ...mid, size: c.is360 ? clamp(between(a, b), 1, 120) : clamp(b.yaw - a.yaw, 1, 100) };
}
/** Lebar wajar untuk satu klik tanpa kotak. */
export const clickSize = (c: Current) => (c.is360 ? clamp(viewAt(c).fov * 0.11, 3, 25) : 14);

/** Posisi dan jari-jari sebuah objek di layar; null bila sedang di luar pandangan. */
export function toScreen(c: Current, s: Spot, W: number, H: number): { x: number; y: number; r: number } | null {
  const f = frameOf(c, W, H);
  if (!f.cam) { const p = flatToFrame(f.flat, c.media!, s.yaw, s.pitch); return { x: f.cx + p.x * f.w, y: f.cy + p.y * f.h, r: Math.max(8, ((s.size / 100) * f.w) / f.flat.w / 2) }; }
  const p = anglesToScreen(s.yaw, s.pitch, f.cam);
  if (!p.visible || Math.abs(p.x) > 3 || Math.abs(p.y) > 3) return null;
  const side = anglesToScreen(s.yaw + s.size / 2 / Math.max(0.2, Math.cos(s.pitch * DEG)), s.pitch, f.cam);
  return { x: f.cx + p.x * f.half, y: f.cy + p.y * f.half, r: Math.max(8, side.visible ? Math.hypot(side.x - p.x, side.y - p.y) * f.half : 20) };
}
