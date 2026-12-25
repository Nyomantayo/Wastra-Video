/** Menggeser pandangan 360 dengan pointer, seperti Google Street View. */
import { cameraAt, maxFov, projectionRadius, type CameraState } from '../../../shared/camera.ts';
import { clipBox, flatView, frameToFlat } from '../../../shared/layers.ts';
import { clamp, DEG } from '../../../shared/math.ts';
import type { Media } from '../../../shared/project.ts';
import type { Current } from '../lib/actions.ts';
import { cameraMode, keyNear, setCameraOps } from '../lib/camera-edit.ts';
import { commitDraft, setDraft, useEditor } from '../state/editor.ts';

/** Kamera setelah pointer bergeser dx,dy piksel; longSide = sisi terpanjang bingkai di layar. */
export function dragCamera(cam: CameraState, dx: number, dy: number, longSide: number): Pick<CameraState, 'yaw' | 'pitch'> {
  const degPerPixel = Math.min(0.4, projectionRadius(cam.fov, cam.lens) / (longSide / 2) / DEG);
  const c = Math.cos(cam.roll * DEG), s = Math.sin(cam.roll * DEG), x = dx * c - dy * s, y = dx * s + dy * c;
  const pitch = clamp(cam.pitch + y * degPerPixel, -90, 90);
  return { pitch, yaw: cam.yaw - (x * degPerPixel) / Math.max(0.45, Math.cos(cam.pitch * DEG)) };
}

/** Video atau foto biasa setelah pointer bergeser dx,dy piksel pada layar W x H: gambarnya ikut tertarik, tetapi tepinya tidak pernah lewat. */
export function dragFlat(c: Current & { media: Media }, cam: CameraState, dx: number, dy: number, W: number, H: number): Pick<CameraState, 'yaw' | 'pitch'> {
  const box = clipBox(c.clip, c.media, W, H), to = frameToFlat(flatView(cam, box.crop, c.media), c.media, -dx / box.width, -dy / box.height), v = flatView({ ...cam, ...to }, box.crop, c.media);
  return { yaw: v.x * 100, pitch: (-v.y / (c.media.height / c.media.width)) * 100 };
}

/** Keterangan singkat tentang apa yang sedang diubah, supaya keyframe otomatis tidak membingungkan. */
export function editNote(c: Current): string {
  // Pada video 360 hanya arah pembukanya yang dipakai, jadi itulah yang sedang diatur.
  if (c.is360 && useEditor.getState().project?.output === '360') return 'Arah awal penonton';
  if (cameraMode(c.clip) === 'static') return c.is360 ? 'Pandangan seluruh klip' : 'Seluruh klip';
  return keyNear(c.clip, c.source) ? 'Mengubah keyframe' : 'Keyframe baru';
}

const ZOOM_IDLE = 320;
let zoom: { c: Current; fov: number; timer: number } | null = null;
/** Zoom dengan roda mouse; satu rangkaian putaran roda menjadi satu langkah undo. */
export function wheelZoom(c: Current, delta: number): { fov: number; note: string } {
  if (!zoom || zoom.c.clip.id !== c.clip.id) zoom = { c, fov: cameraAt(c.clip.camera, c.source).fov, timer: 0 };
  const cam = cameraAt(zoom.c.clip.camera, zoom.c.source);
  zoom.fov = clamp(zoom.fov * Math.exp(clamp(delta, -120, 120) * 0.0011), 10, c.is360 ? maxFov(cam.lens) : 100);
  setDraft(setCameraOps(zoom.c.clip, zoom.c.source, { fov: zoom.fov }));
  clearTimeout(zoom.timer);
  zoom.timer = window.setTimeout(() => { zoom = null; commitDraft(); }, ZOOM_IDLE);
  return { fov: zoom.fov, note: editNote(zoom.c) };
}
export function finishZoom() {
  if (!zoom) return;
  clearTimeout(zoom.timer);
  zoom = null;
  commitDraft();
}
export const viewAt = (c: Current) => cameraAt(c.clip.camera, c.source);
