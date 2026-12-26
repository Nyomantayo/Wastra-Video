/** Titik gerak teks, gambar, dan video kecil: selama ada titik, setiap perubahan letak disimpan di posisi playhead. */
import { scaleOverlay } from '../../../shared/groups.ts';
import { clamp } from '../../../shared/math.ts';
import type { OpInput } from '../../../shared/ops.ts';
import type { Overlay, OverlayKey, ShapeOverlay } from '../../../shared/project.ts';
import { overlayPose, type Pose } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { commit, setDraft } from '../state/editor.ts';
import { KEY_SNAP } from './camera-edit.ts';

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** Detik ke berapa playhead di dalam overlay ini. */
export const localTime = (o: Overlay) => clamp(player.time - o.start, 0, o.duration);
export const poseNow = (o: Overlay): Pose => overlayPose(o, localTime(o));
export const keyHere = (o: Overlay): OverlayKey | undefined => o.keys.filter((k) => Math.abs(k.t - localTime(o)) <= KEY_SNAP).sort((a, b) => Math.abs(a.t - localTime(o)) - Math.abs(b.t - localTime(o)))[0];
const tidy = (p: Pose): Pose => ({ x: r4(clamp(p.x, -0.5, 1.5)), y: r4(clamp(p.y, -0.5, 1.5)), scale: r4(clamp(p.scale, 0.05, 8)), rotation: r4(clamp(p.rotation, -3600, 3600)), opacity: r4(clamp(p.opacity, 0, 1)) });

/** Ubah letak pada playhead. Tanpa titik gerak: berlaku sepanjang overlay (scale diabaikan, ukurannya diatur terpisah). */
export function poseOps(o: Overlay, patch: Partial<Pose>): OpInput[] {
  const next = tidy({ ...poseNow(o), ...patch });
  if (!o.keys.length) return [{ op: 'overlay.update', id: o.id, patch: { x: next.x, y: next.y, rotation: clamp(next.rotation, -360, 360), opacity: next.opacity } }];
  const near = keyHere(o), t = near?.t ?? r4(localTime(o)), before = o.keys.filter((k) => k.t < t).at(-1);
  return [{ op: 'overlay.update', id: o.id, patch: { keys: [...o.keys.filter((k) => k !== near), { ...next, t, ease: near?.ease ?? before?.ease ?? 'smooth' }].sort((a, b) => a.t - b.t) } }];
}
/** Penggeser yang mengikuti titik gerak: nilai di playhead, dan cara mengubahnya. */
export function putPose(o: Overlay, patch: Partial<Pose>, final = true) {
  player.pause();
  const ops = poseOps(o, patch);
  if (final) commit(ops); else setDraft(ops);
}
/** Geser seluruh gerakan sejauh dx,dy pecahan layar. */
export const nudge = (o: Overlay, dx: number, dy: number) => ({ x: clamp(r4(o.x + dx), -0.5, 1.5), y: clamp(r4(o.y + dy), -0.5, 1.5), ...(o.keys.length ? { keys: o.keys.map((k) => ({ ...k, x: clamp(r4(k.x + dx), -0.5, 1.5), y: clamp(r4(k.y + dy), -0.5, 1.5) })) } : {}) });
export const addPose = (o: Overlay) => commit([{ op: 'overlay.update', id: o.id, patch: { keys: [...o.keys.filter((k) => k !== keyHere(o)), { ...tidy(poseNow(o)), t: r4(localTime(o)), ease: 'smooth' as const }].sort((a, b) => a.t - b.t) } }]);
export function removePose(o: Overlay, key: OverlayKey) {
  // Titik terakhir dihapus: overlay tetap di tempatnya yang sekarang.
  if (o.keys.length === 1) stopMoving(o);
  else commit([{ op: 'overlay.update', id: o.id, patch: { keys: o.keys.filter((k) => k !== key) } }]);
}
const shapeSize = (o: ShapeOverlay, k: number) => { const { width, height, strokeWidth, motifSize } = scaleOverlay(o, k, o.x, o.y); return { width, height, strokeWidth, motifSize }; };
/** Ukuran dari titik gerak dipindah ke ukuran overlay supaya tidak ada yang berubah di layar. */
export function stopMoving(o: Overlay) {
  const p = tidy(poseNow(o)), size = o.type === 'text' ? { size: clamp(r4(o.size * p.scale), 0.01, 0.5) } : o.type === 'shape' ? shapeSize(o, p.scale) : { width: clamp(r4(o.width * p.scale), 0.05, o.type === 'video' ? 1 : 2) };
  commit([{ op: 'overlay.update', id: o.id, patch: { keys: [], x: p.x, y: p.y, rotation: clamp(p.rotation, -360, 360), opacity: p.opacity, ...size } }]);
}
