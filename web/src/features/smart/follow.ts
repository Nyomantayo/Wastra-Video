/** Ikuti objek: pilih di preview, lacak di server, lalu pasang hasilnya ke kamera, sensor, atau tempelan. */
import { create } from 'zustand';
import { cameraAt } from '../../../../shared/camera.ts';
import { clamp } from '../../../../shared/math.ts';
import { newId, type OpInput } from '../../../../shared/ops.ts';
import { MAX_CENSOR, type CameraKeyframe, type Clip, type Project } from '../../../../shared/project.ts';
import { layoutClips, pointAt, projectDuration, toSourceTime, toTimelineTime } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { currentClip, type Current } from '../../lib/actions.ts';
import { cleanCamera } from '../../lib/camera-edit.ts';
import { getMedia } from '../../state/app.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { done } from '../common/done.ts';
import { setUi, toast } from '../../state/ui.ts';
import { v2, type Detected, type TrackKey, type TrackResult } from '../common/api.ts';
import { clearTask, runTask } from '../common/tasks.tsx';
import { followCamera, roomToFollow, thin, typicalSize, type Feel } from './path.ts';
import type { Spot } from './place.ts';

export type Used = 'camera' | 'censor' | 'text' | 'image';
export interface Tracked { projectId: string; clipId: string; mediaId: string; keys: TrackKey[]; /** bagian di tengah yang objeknya tidak terlihat */ gaps: [number, number][]; from: number; to: number; used: Partial<Record<Used, string>>; /** kamera klip sebelum diganti, dipakai saat gaya gerakannya diubah */ base?: CameraKeyframe[] }
interface FollowState {
  picking: boolean;
  /** mulai melacak dari playhead, bukan dari awal klip */
  fromHere: boolean;
  feel: Feel;
  /** objek yang baru ditunjuk, selama pelacakan berjalan */
  target: (Spot & { clipId: string; t: number }) | null;
  result: Tracked | null;
  suggestions: { mediaId: string; t: number; items: Detected[] } | null;
}
export const useFollow = create<FollowState>(() => ({ picking: false, fromHere: false, feel: 'normal', target: null, result: null, suggestions: null }));
const set = useFollow.setState;

export const trackable = (c: Current | null): c is Current => !!c?.media && c.media.kind !== 'image' && c.media.status === 'ready';

export function startPicking() {
  if (!trackable(currentClip())) { toast('Letakkan playhead di atas klip video dulu, lalu pilih objeknya.'); return; }
  player.pause();
  clearTask('track');
  set({ picking: true });
}
export const stopPicking = () => set({ picking: false, suggestions: null });
export const forget = () => { clearTask('track'); set({ result: null, target: null }); };

/** Orang dan wajah yang terlihat, supaya pengguna tinggal klik. Boleh gagal tanpa pesan: klik biasa tetap bisa. */
export async function suggest() {
  const c = currentClip();
  if (!trackable(c)) return;
  const mediaId = c.media!.id, t = c.source, old = useFollow.getState().suggestions;
  if (old && old.mediaId === mediaId && Math.abs(old.t - t) < 0.02) return;
  try {
    const { items } = await v2.detect(mediaId, { t, stabilization: c.clip.stabilization });
    if (useFollow.getState().picking) set({ suggestions: { mediaId, t, items } });
  } catch { /* tanpa saran */ }
}

let lastSpot: { c: Current; spot: Spot } | null = null;
export const retry = () => { if (lastSpot) void track(lastSpot.c, lastSpot.spot); };
export async function track(c: Current, spot: Spot) {
  const project = useEditor.getState().project;
  if (!project) return;
  lastSpot = { c, spot };
  const from = useFollow.getState().fromHere ? c.source : c.clip.in, to = c.clip.out;
  set({ picking: false, suggestions: null, result: null, target: { ...spot, clipId: c.clip.id, t: c.source } });
  const result = await runTask('track', 'Mengikuti objek', async (x) => {
    const job = await x.job(() => v2.track(c.media!.id, { t: c.source, ...spot, from, to, stabilization: c.clip.stabilization }), { message: 'Mengikuti objek sepanjang klip' });
    return job.result as TrackResult;
  });
  if (!result) return set({ target: null });
  const keys = [...result.keys].sort((a, b) => a.t - b.t);
  if (keys.length < 2) {
    set({ target: null });
    toast('Objeknya tidak bisa diikuti. Coba tarik kotak yang pas di sekelilingnya, di saat objek terlihat jelas.', { tone: 'error' });
    return;
  }
  set({ target: null, result: { projectId: project.id, clipId: c.clip.id, mediaId: c.media!.id, keys, gaps: (result.lostRanges ?? (result.lost ? [result.lost] : [])).filter(([a, b]) => a > keys[0]!.t - 0.05 && b < keys.at(-1)!.t + 0.05 && b - a > 0.3), from, to, used: {} } });
}

/** Letak objek pada waktu sumber t; null di luar bagian yang terlacak. */
export function spotAt(r: Pick<Tracked, 'keys'>, t: number): Spot | null {
  const { keys } = r;
  if (t < keys[0]!.t - 0.15 || t > keys.at(-1)!.t + 0.15) return null;
  let i = keys.findIndex((k) => k.t >= t);
  if (i < 0) i = keys.length - 1;
  return { ...pointAt(keys, t), size: keys[i]!.size };
}

/** Klip asal, atau potongan lain dari rekaman yang sama bila klipnya sudah dihapus. */
function clipOf(r: Tracked): Clip | null {
  const p = useEditor.getState().project;
  const c = p?.clips.find((x) => x.id === r.clipId) ?? p?.clips.find((x) => x.mediaId === r.mediaId && x.in < r.to && x.out > r.from);
  if (!c) toast('Klip yang tadi dilacak sudah tidak ada. Pilih objeknya sekali lagi.', { tone: 'error' });
  return c ?? null;
}
/** mark = tanda untuk mengenali hasilnya di proyek: id sensor/tempelan, atau isi keyframe kamera */
function finish(used: Used, mark: string, text: string) {
  set((s) => ({ result: s.result && { ...s.result, used: { ...s.result.used, [used]: mark } } }));
  done(text, 7000);
}
/** Apakah hasil ini masih terpasang (belum diurungkan atau dihapus). */
export function stillUsed(r: Tracked, what: Used, p: Project): boolean {
  const mark = r.used[what];
  if (!mark) return false;
  if (what === 'camera') return p.clips.some((c) => JSON.stringify(c.camera) === mark);
  return what === 'censor' ? p.clips.some((c) => c.censors.some((s) => s.id === mark)) : p.overlays.some((o) => o.id === mark);
}
const inside = (r: Tracked, c: Clip) => {
  const keys = r.keys.filter((k) => k.t >= c.in - 0.2 && k.t <= c.out + 0.2);
  return keys.length ? keys : r.keys;
};

/** Kamera mengikuti objek dengan beberapa keyframe halus; zoom dan kemiringan tetap seperti yang sedang terlihat. */
export function cameraOps(c: Clip, keys: readonly TrackKey[], at: number, feel: Feel, keepBefore: number | null, room: ReturnType<typeof roomToFollow> = { patch: {}, view: (v) => v, camera: followCamera }): { ops: OpInput[]; camera: CameraKeyframe[] } {
  const view = room.view(cleanCamera(cameraAt(c.camera, at))), camera = room.camera(keys, view, feel);
  if (keepBefore === null) return { camera, ops: [{ op: 'clip.update', id: c.id, patch: { ...room.patch, camera } }] };
  // Melacak dari tengah klip: bagian sebelumnya tidak berubah, lalu kamera berpindah halus ke objek.
  const hold: CameraKeyframe = { ...cleanCamera(cameraAt(c.camera, keepBefore)), t: Math.max(c.in, keepBefore - 0.6), ease: 'ease' };
  const old = c.camera.filter((k) => k.t < hold.t - 0.05), shift = Math.round((hold.yaw - camera[0]!.yaw) / 360) * 360;
  const all = [...old, ...(hold.t < camera[0]!.t - 0.05 ? [hold] : []), ...camera.map((k) => ({ ...k, yaw: k.yaw + shift }))];
  return { camera: all, ops: [{ op: 'clip.update', id: c.id, patch: { ...room.patch, camera: all } }] };
}
export function applyCamera() {
  const { result: r, feel } = useFollow.getState(), c = r && clipOf(r);
  if (!r || !c) return;
  const cur = currentClip(), at = cur?.clip.id === c.id ? cur.source : clamp((r.from + r.to) / 2, c.in, c.out);
  // Mengganti Santai/Normal/Rapat selalu berangkat dari kamera semula, bukan dari hasil sebelumnya.
  const media = getMedia(c.mediaId), canvas = useEditor.getState().project?.canvas;
  const base = r.base && stillUsed(r, 'camera', useEditor.getState().project!) ? r.base : c.camera;
  const { ops, camera } = cameraOps({ ...c, camera: base }, inside(r, c), at, feel, r.from > c.in + 0.3 ? r.from : null, media && canvas ? roomToFollow(c, media, canvas.width, canvas.height) : undefined);
  if (!commit(ops)) return;
  set((s) => ({ result: s.result && { ...s.result, base } }));
  select({ kind: 'clip', id: c.id });
  finish('camera', JSON.stringify(useEditor.getState().project!.clips.find((x) => x.id === c.id)?.camera), camera.length > 1 ? `${media?.is360 ? 'Kamera' : 'Bingkai'} mengikuti objek dengan ${camera.length} keyframe halus. Putar untuk melihatnya.` : `Objeknya hampir tidak bergerak, jadi ${media?.is360 ? 'kamera' : 'bingkai'} diarahkan tetap ke sana.`);
}

export function applyCensor(shape: 'circle' | 'box' = 'circle') {
  const { result: r } = useFollow.getState(), c = r && clipOf(r);
  if (!r || !c) return;
  if (c.censors.length >= MAX_CENSOR) { toast(`Satu klip hanya bisa memuat ${MAX_CENSOR} sensor. Hapus salah satu dulu di panel kanan.`, { tone: 'error' }); return; }
  const keys = inside(r, c), size = Math.round(clamp(typicalSize(keys.map((k) => k.size)) * 1.2, 0.5, 120) * 10) / 10;
  const whole = keys[0]!.t <= c.in + 0.2 && keys.at(-1)!.t >= c.out - 0.2;
  const censor = { id: newId('sen'), name: 'Objek yang diikuti', shape, size, from: whole ? null : keys[0]!.t, to: whole ? null : keys.at(-1)!.t, keys: thin(keys, 0.25).slice(0, 5000) };
  if (!commit([{ op: 'clip.update', id: c.id, patch: { censors: [...c.censors, censor] } }])) return;
  select({ kind: 'clip', id: c.id });
  finish('censor', censor.id, 'Sensor mengikuti objek. Ukurannya bisa diubah di panel kanan.');
}

/** Teks atau gambar menempel di atas objek selama objek terlacak. */
export function applySticker(what: { type: 'text' } | { type: 'image'; mediaId: string }) {
  const { result: r } = useFollow.getState(), c = r && clipOf(r), p = useEditor.getState().project;
  if (!r || !c || !p) return;
  const placed = layoutClips(p.clips).find((x) => x.clip.id === c.id)!, keys = inside(r, c);
  const start = clamp(toTimelineTime(placed, Math.max(c.in, keys[0]!.t)), placed.start, placed.end), end = clamp(toTimelineTime(placed, Math.min(c.out, keys.at(-1)!.t)), start, Math.min(placed.end, projectDuration(p)));
  if (end - start < 0.2) { toast('Bagian yang terlacak terlalu pendek untuk ditempeli.', { tone: 'error' }); return; }
  // Letakkan di atas objek: setengah tinggi objek (kira-kira) ditambah jarak sedikit.
  const { width: W, height: H } = p.canvas, m = getMedia(c.mediaId)!, size = typicalSize(keys.map((k) => k.size), 0.5);
  const radius = m.is360 ? ((size / 2 / cameraAt(c.camera, toSourceTime(placed, player.time)).fov) * Math.max(W, H)) / H : (size / 200) * (W / H), y = 0.5 - clamp(radius * 1.3 + 0.05, 0.08, 0.32);
  const id = newId('ovl'), base = { id, start, duration: end - start, x: 0.5, y, anchor: { clipId: c.id, keys: thin(keys, 0.25).slice(0, 5000) } };
  const ok = commit([{ op: 'overlay.add', overlay: what.type === 'text' ? { ...base, type: 'text', text: 'Tulis di sini', font: 'Poppins', size: 0.05, boxColor: '#101314', boxOpacity: 0.7, shadow: false } : { ...base, type: 'image', mediaId: what.mediaId, width: 0.16 } }]);
  if (!ok) return;
  if (player.time < start || player.time >= end) player.seek(start + Math.min(0.6, (end - start) / 2));
  select({ kind: 'overlay', id });
  if (what.type === 'text') setUi((u) => ({ focusText: u.focusText + 1 }));
  finish(what.type, id, what.type === 'text' ? 'Teks menempel pada objek. Ketik isinya di panel kanan.' : 'Gambar menempel pada objek. Geser di preview untuk mengatur jaraknya.');
}
