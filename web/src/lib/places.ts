/** Benda yang menempel pada arah tertentu di rekaman: sensor dan overlay berjangkar. */
import { anchorPoint } from '../../../shared/layers.ts';
import { clamp, wrapDeg } from '../../../shared/math.ts';
import { newId, type OpInput } from '../../../shared/ops.ts';
import { MAX_CENSOR, type Censor, type Clip, type ImageOverlay, type Overlay } from '../../../shared/project.ts';
import { pointAt } from '../../../shared/timeline.ts';
import { nudge, poseNow } from './overlay-keys.ts';
import { player } from '../engine/player.ts';
import { toScreen, toSpot } from '../features/smart/place.ts';
import { viewAt } from '../preview/look.ts';
import { getMedia } from '../state/app.ts';
import { commit, select, useEditor } from '../state/editor.ts';
import { toast } from '../state/ui.ts';
import { currentClip, type Current } from './actions.ts';

interface Point { t: number; yaw: number; pitch: number }
const r2 = (v: number) => Math.round(v * 100) / 100;
const canvas = () => { const { width, height } = useEditor.getState().project!.canvas; return [width, height] as const; };

/** Geser seluruh jalur supaya pada waktu t tepat berada di titik `to`. */
export function shiftKeys(keys: readonly Point[], t: number, to: { yaw: number; pitch: number }, is360: boolean): Point[] {
  const now = pointAt(keys, t), limit = is360 ? 90 : 50, dy = is360 ? wrapDeg(to.yaw - now.yaw) : to.yaw - now.yaw, dp = to.pitch - now.pitch;
  return keys.map((k) => ({ t: k.t, yaw: r2(k.yaw + dy), pitch: r2(clamp(k.pitch + dp, -limit, limit)) }));
}

// ---------- sensor ----------
export function addCensor(c: Current) {
  if (c.clip.censors.length >= MAX_CENSOR) { toast(`Paling banyak ${MAX_CENSOR} sensor dalam satu klip.`); return; }
  const [W, H] = canvas(), id = newId('cen'), at = toSpot(c, W * (0.5 + c.clip.x), H * (0.5 + c.clip.y), W, H);
  const censor: Censor = { id, name: '', shape: 'circle', size: c.is360 ? r2(clamp(viewAt(c).fov * 0.16, 4, 30)) : 16, from: null, to: null, keys: [{ t: r2(c.source), yaw: r2(at.yaw), pitch: r2(at.pitch) }] };
  player.pause();
  if (commit([{ op: 'clip.update', id: c.clip.id, patch: { censors: [...c.clip.censors, censor] } }])) select({ kind: 'censor', id: c.clip.id, censor: id });
}
export const censorOps = (clip: Pick<Clip, 'id' | 'censors'>, id: string, patch: Partial<Omit<Censor, 'id'>>): OpInput[] =>
  [{ op: 'clip.update', id: clip.id, patch: { censors: clip.censors.map((c) => (c.id === id ? { ...c, ...patch } : c)) } }];
export const activeAt = (c: Censor, t: number) => (c.from === null || t >= c.from - 1e-3) && (c.to === null || t <= c.to + 1e-3);
/** Sensor di titik x,y pada layar berukuran W x H piksel. */
export const censorHit = (c: Current, x: number, y: number, W: number, H: number) => c.clip.censors.find((k) => {
  const at = activeAt(k, c.source) && c.media ? toScreen(c, { ...pointAt(k.keys, c.source), size: k.size }, W, H) : null;
  return at && Math.max(Math.abs(at.x - x), Math.abs(at.y - y)) < at.r;
});

// ---------- jangkar ----------
/** Tempelkan overlay ke tempat yang sekarang ada di belakangnya. */
export function pinOverlay(o: Overlay) {
  const c = currentClip();
  if (!c?.media) return;
  const [W, H] = canvas(), now = poseNow(o), at = toSpot(c, now.x * W, now.y * H, W, H);
  player.pause();
  if (commit([{ op: 'overlay.update', id: o.id, patch: { ...nudge(o, 0.5 - now.x, 0.5 - now.y), ...(o.keys.length ? {} : { x: 0.5, y: 0.5 }), anchor: { clipId: c.clip.id, keys: [{ t: r2(c.source), yaw: r2(at.yaw), pitch: r2(at.pitch) }] } } }])) toast('Menempel di lokasi itu. Putar video untuk melihatnya ikut bergerak.', { key: 'pin' });
}
/** Apakah overlay ini menutup bagian tepat di bawah kamera (tangan, tongsis, tripod)? */
export const coversBottom = (o: Overlay) => o.anchor?.keys.length === 1 && o.anchor.keys[0]!.pitch <= -89.5;
/** Klip 360 pertama dari tiap rekaman. Overlay berjangkar tampil di semua klip dari rekaman yang sama, jadi satu gambar per rekaman sudah cukup. */
const firstOfEach = () => player.layout.filter((p, i, all) => getMedia(p.clip.mediaId)?.is360 && all.findIndex((x) => x.clip.mediaId === p.clip.mediaId) === i);
export const canCoverBottom = () => firstOfEach().length > 0;
/** Letakkan gambar tepat di bawah kamera, sepanjang video. */
export function coverBottom(o: ImageOverlay) {
  const end = player.duration, ops = firstOfEach().map(({ clip }, i): OpInput => {
    const patch = { start: 0, duration: end, x: 0.5, y: 0.5, rotation: 0, width: Math.max(o.width, 0.6), radius: 0.5, animIn: 'none' as const, animOut: 'none' as const, keys: [], anchor: { clipId: clip.id, keys: [{ t: r2(clip.in), yaw: r2(clip.camera[0]?.yaw ?? 0), pitch: -90 }] } };
    return i ? { op: 'overlay.add', overlay: { ...o, ...patch, id: newId('ovl') } } : { op: 'overlay.update', id: o.id, patch };
  });
  if (ops.length && commit(ops)) toast('Gambar menutup bagian bawah sepanjang video. Kelihatan saat kamera diarahkan ke bawah.');
}
/** Lepas dari lokasi; overlay tetap di tempatnya yang sekarang di layar. */
export function unpinOverlay(o: Overlay) {
  const [W, H] = canvas(), at = anchorPoint(o, player.layout, player.time, getMedia, W, H), now = poseNow(o);
  const to = at?.visible ? { x: clamp(now.x + at.x / W - 0.5, 0, 1), y: clamp(now.y + at.y / H - 0.5, 0, 1) } : { x: 0.5, y: 0.5 }, place = nudge(o, to.x - now.x, to.y - now.y);
  commit([{ op: 'overlay.update', id: o.id, patch: { ...place, anchor: null } }]);
}
/** Menggeser overlay berjangkar: titik tunggal ikut pindah di dunia, jalur pelacakan cukup digeser di layar. */
export function movePinned(o: Overlay, dx: number, dy: number): OpInput[] {
  const c = currentClip(), [W, H] = canvas(), at = anchorPoint(o, player.layout, player.time, getMedia, W, H);
  if (!o.anchor || !c?.media || !at) return [];
  if (o.anchor.keys.length > 1) return [{ op: 'overlay.update', id: o.id, patch: nudge(o, dx, dy) }];
  const to = toSpot(c, at.x + dx * W, at.y + dy * H, W, H);
  return [{ op: 'overlay.update', id: o.id, patch: { anchor: { ...o.anchor, keys: [{ t: o.anchor.keys[0]!.t, yaw: r2(to.yaw), pitch: r2(to.pitch) }] } } }];
}
