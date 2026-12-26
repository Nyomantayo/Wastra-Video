/** Tindakan editor yang dipakai bersama oleh tombol, menu, dan pintasan keyboard. */
import { useMemo } from 'react';
import { cameraAt, type CameraState } from '../../../shared/camera.ts';
import { clamp, wrapDeg } from '../../../shared/math.ts';
import { newId, type OpInput } from '../../../shared/ops.ts';
import type { AudioItem, Clip, Media, Overlay, OverlayKey, Project } from '../../../shared/project.ts';
import { clipsAt, layoutClips, overlayPose, projectDuration, toSourceTime, toTimelineTime, type PlacedClip } from '../../../shared/timeline.ts';
import { roomFor } from '../../../shared/tracks.ts';
import { player, usePlayback } from '../engine/player.ts';
import { fillNext } from '../features/contoh/slots.ts';
import { splitOps, splitWord } from '../features/captions/edit.ts';
import { wholeGroup } from '../features/titles/groups.ts';
import { getMedia, useApp } from '../state/app.ts';
import { commit, isMulti, select, selectMany, useEditor } from '../state/editor.ts';
import { setUi, toast } from '../state/ui.ts';
import { nameMarker } from '../timeline/Markers.tsx';
import { addKeyOps, cameraMode, cleanCamera, keyNear } from './camera-edit.ts';
import { baseName } from './format.ts';
import { duplicatePicked, removePicked, splitAudioOps, splitOverlayOps, splitOverlaysOps } from './timeline-edit.ts';

export const IMAGE_SECONDS = 5;
const doc = () => useEditor.getState().project;
export const selection = () => useEditor.getState().selection;

export interface Current { placed: PlacedClip; source: number; clip: Clip; media: Media | undefined; is360: boolean }
/** Klip di bawah playhead. */
export function currentClip(t = player.time, layout: readonly PlacedClip[] = player.layout): Current | null {
  const { to: placed } = clipsAt(layout, t);
  if (!placed) return null;
  const { clip } = placed, media = getMedia(clip.mediaId);
  return { placed, clip, media, is360: !!media?.is360, source: clamp(toSourceTime(placed, t), clip.in, clip.out) };
}
/** Versi untuk komponen: ikut diperbarui saat playhead, dokumen, atau media berubah. */
export function useCurrentClip(): Current | null {
  const time = usePlayback((s) => s.time), clips = useEditor((s) => s.project?.clips), layout = useMemo(() => layoutClips(clips ?? []), [clips]);
  useApp((s) => s.media);
  return currentClip(player.playing ? time : player.time, layout);
}

export function addClip(media: Media, index?: number) {
  const p = doc();
  if (!p) return;
  if (media.status !== 'ready') { toast(`${media.name} masih disiapkan. Tunggu sebentar.`); return; }
  if (media.kind === 'audio') { addAudio(media, 'music'); return; }
  if (index === undefined && fillNext(media)) return;
  const id = newId('clip'), at = index ?? p.clips.length;
  const ok = commit([{ op: 'clip.add', index: at, clip: { id, mediaId: media.id, ...(media.kind === 'image' ? { in: 0, out: IMAGE_SECONDS } : { in: media.mark?.from ?? 0, out: Math.min(media.mark?.to ?? Infinity, media.duration) }) } }]);
  if (!ok) return;
  select({ kind: 'clip', id });
  const placed = player.layout.find((x) => x.clip.id === id);
  if (placed && !player.playing) player.seek(placed.start);
}

export function addAudio(media: Media, kind: AudioItem['kind'], start = player.time, extra: Partial<AudioItem> = {}): string | null {
  const p = doc();
  if (!p) return null;
  if (media.status !== 'ready') { toast(`${media.name} masih disiapkan. Tunggu sebentar.`); return null; }
  const id = newId('aud'), left = projectDuration(p) - start;
  // Musik yang lebih panjang dari video dipotong di akhir video; voice over tidak pernah dipotong otomatis.
  const duration = kind === 'music' && left > 1 ? Math.min(media.duration, left) : media.duration;
  const look = kind === 'music' ? { volume: 0.5, fadeIn: 0.5, fadeOut: 1.5, crossfade: true } : {};
  const ok = commit([{ op: 'audio.add', item: { id, kind, mediaId: media.id, name: baseName(media.name), start: Math.max(0, start), duration: Math.max(0.05, duration), ...look, ...extra } }]);
  if (!ok) return null;
  select({ kind: 'audio', id });
  return id;
}

type OverlayInput = Extract<OpInput, { op: 'overlay.add' }>['overlay'];
/** Menambah overlay sebagai satu langkah, di lajur yang masih kosong. `items` = satu overlay atau satu grup. */
export function addOverlayOps(p: Project, items: readonly OverlayInput[]): OpInput[] {
  const id = items[0]!.id!, lane = roomFor([...p.overlays, ...items.map((o) => ({ lane: 0, ...o }) as Overlay)], id);
  return [...items.map((overlay): OpInput => ({ op: 'overlay.add', overlay })), ...(lane === null ? [] : [{ op: 'overlay.order' as const, id, lane }])];
}
/** Tambah teks/gambar di playhead. */
export function addOverlay(overlay: OverlayInput extends infer O ? (O extends unknown ? Omit<O, 'id' | 'start' | 'duration'> & { duration?: number } : never) : never) {
  const p = doc();
  if (!p) return;
  const total = projectDuration(p), start = total > 0.5 ? Math.min(player.time, total - 0.5) : 0, id = newId('ovl');
  const duration = Math.min(overlay.duration ?? 4, total > 0.5 ? total - start : 60);
  if (!commit(addOverlayOps(p, [{ ...overlay, id, start, duration } as OverlayInput]))) return;
  select({ kind: 'overlay', id });
}
export const addImageOverlay = (media: Media) => addOverlay({ type: 'image', mediaId: media.id, width: 0.3 });
/** Video kecil di pojok. Bila rekamannya sama dengan klip yang tampil, isinya sudut sebaliknya pada detik yang sama. */
export function addVideoOverlay(media: Media) {
  if (media.status !== 'ready') { toast(`${media.name} masih disiapkan. Tunggu sebentar.`); return; }
  const c = currentClip(), same = c?.media?.id === media.id, from = same ? c.source : 0;
  const yaw = same && c.is360 ? wrapDeg(cameraAt(c.clip.camera, c.source).yaw + 180) : 0;
  addOverlay({
    type: 'video', mediaId: media.id, in: from, speed: same && !c.clip.speedCurve.length ? c.clip.speed : 1, duration: Math.min(same ? c.placed.end - player.time : 8, media.duration - from), x: 0.8, y: 0.24, width: 0.3,
    border: { color: '#ffffff', width: 0.02 }, ...(media.is360 && { camera: [{ t: from, yaw, pitch: 0, fov: 100 }] }), ...(same && { stabilization: c.clip.stabilization }),
  });
}

function clipOf(p: Project): string | null {
  const s = selection();
  if (s && s.kind !== 'overlay' && s.kind !== 'audio' && s.kind !== 'caption' && s.kind !== 'marker') return s.id;
  return null;
}

/** Potong item terpilih (atau klip di bawah playhead) tepat di playhead. */
export function splitAtPlayhead() {
  const p = doc(), s = selection(), t = player.time;
  if (!p) return;
  const group = wholeGroup(p.overlays, useEditor.getState().picked);
  if (group) {
    const { ops, right } = splitOverlaysOps(group, t);
    if (right.length && ops.length) { if (commit(ops)) selectMany(right); } else toast('Taruh playhead di tengah grup ini dulu, lalu potong.');
    return;
  }
  if (s?.kind === 'audio' || s?.kind === 'overlay') {
    const item = s.kind === 'audio' ? p.audio.find((a) => a.id === s.id) : p.overlays.find((o) => o.id === s.id);
    if (item && t > item.start + 0.1 && t < item.start + item.duration - 0.1) {
      const id = newId(s.kind === 'audio' ? 'aud' : 'ovl');
      if (commit(s.kind === 'audio' ? splitAudioOps(item as AudioItem, t, id) : splitOverlayOps(item as Overlay, t, id))) select({ kind: s.kind, id });
      return;
    }
  }
  if (s?.kind === 'caption') {
    const item = p.captions.items.find((x) => x.id === s.id), cut = item && t > item.start && t < item.end ? splitOps(item, splitWord(item, { time: t })) : null;
    if (cut) { if (commit(cut.ops)) select({ kind: 'caption', id: cut.id }); } else toast('Taruh playhead di tengah teks yang berisi lebih dari satu kata, lalu potong.');
    return;
  }
  const c = currentClip();
  if (!c) return;
  if (t - c.placed.start < 0.06 || c.placed.end - t < 0.06) { toast('Geser playhead ke tengah klip dulu, lalu potong.'); return; }
  const id = newId('clip');
  if (commit([{ op: 'clip.split', id: c.clip.id, at: t, newId: id }])) select({ kind: 'clip', id });
}

/** Titik gerak setelah awal overlay dimajukan `cut` detik. */
export function shiftPoses(o: Pick<Overlay, 'keys' | 'x' | 'y' | 'rotation' | 'opacity'>, cut: number): OverlayKey[] {
  if (!o.keys.length) return [];
  const i = o.keys.findLastIndex((k) => k.t <= cut);
  if (cut > 0 && i === o.keys.length - 1) return [{ ...overlayPose(o, cut), t: 0, ease: o.keys[i]!.ease }];
  // Dua titik sebelum potongan tetap dibawa: tanpa itu gerakannya berhenti sebentar di titik potong.
  return (cut > 0 ? o.keys.slice(Math.max(0, i - 1)) : o.keys).map((k) => ({ ...k, t: k.t - cut }));
}

export function removeSelection() {
  const s = selection();
  if (!s) return;
  if (s.kind === 'clip' || isMulti()) removePicked();
  else if (s.kind === 'overlay') commit([{ op: 'overlay.remove', id: s.id }]);
  else if (s.kind === 'audio') commit([{ op: 'audio.remove', id: s.id }]);
  else if (s.kind === 'caption') commit([{ op: 'caption.remove', id: s.id }]);
  else if (s.kind === 'marker') commit([{ op: 'marker.remove', id: s.id }]);
  else if (s.kind === 'censor') {
    const c = doc()?.clips.find((x) => x.id === s.id);
    if (c) commit([{ op: 'clip.update', id: c.id, patch: { censors: c.censors.filter((x) => x.id !== s.censor) } }]);
    select({ kind: 'clip', id: s.id });
  } else if (s.kind === 'key') { commit([{ op: 'camera.remove', id: s.id, t: s.t }]); select({ kind: 'clip', id: s.id }); }
  else { commit([{ op: 'clip.update', id: s.id, patch: { transition: { type: 'none' } } }]); select({ kind: 'clip', id: s.id }); }
}

export function duplicateSelection() {
  const p = doc(), s = selection();
  if (!p || !s) return;
  if (isMulti()) { duplicatePicked(); return; }
  if (s.kind === 'overlay' || s.kind === 'audio') {
    const list: { id: string; start: number; duration: number }[] = s.kind === 'overlay' ? p.overlays : p.audio;
    const item = list.find((x) => x.id === s.id);
    if (!item) return;
    const id = newId(s.kind === 'overlay' ? 'ovl' : 'aud'), copy = { ...item, id, start: item.start + item.duration };
    if (commit([s.kind === 'overlay' ? { op: 'overlay.add', overlay: copy as OverlayInput } : { op: 'audio.add', item: copy as AudioItem }])) select({ kind: s.kind, id });
    return;
  }
  const id = newId('clip'), from = clipOf(p);
  if (from && commit([{ op: 'clip.duplicate', id: from, newId: id }])) select({ kind: 'clip', id });
}

/** Tandai posisi playhead; bila sudah ada penanda di sana, penanda itu yang dipilih. */
export function addMarker() {
  const p = doc(), t = Math.round(player.time * 1000) / 1000;
  if (!p) return;
  const here = p.markers.find((m) => m.kind !== 'beat' && Math.abs(m.t - t) < 0.05), id = here?.id ?? newId('mrk');
  nameMarker(id);
  if (here || commit([{ op: 'marker.add', marker: { id, t, kind: 'note' } }])) select({ kind: 'marker', id });
}

/** Tombol berlian: pasang keyframe di playhead, atau hapus bila sudah ada di sana. */
export function toggleKey() {
  const c = currentClip();
  if (!c?.media) return;
  player.pause();
  const mode = cameraMode(c.clip), existing = mode === 'static' ? undefined : keyNear(c.clip, c.source);
  if (existing) {
    commit([{ op: 'camera.remove', id: c.clip.id, t: existing.t }]);
    toast('Keyframe dihapus', { key: 'keyframe', ms: 2500 });
    return;
  }
  if (!commit(addKeyOps(c.clip, c.source))) return;
  select({ kind: 'clip', id: c.clip.id });
  if (mode === 'static') toast('Keyframe pertama terpasang. Pindahkan playhead ke waktu lain, lalu ' + (c.is360 ? 'geser video' : 'zoom atau geser gambarnya') + ': keyframe berikutnya dibuat otomatis.', { ms: 9000, key: 'keyframe' });
}

/** Pindah ke keyframe sebelum/sesudah playhead pada klip yang tampil. */
export function jumpKey(direction: -1 | 1) {
  const c = currentClip();
  if (!c) return;
  const times = c.clip.camera.map((k) => toTimelineTime(c.placed, k.t)).filter((t) => t >= c.placed.start - 0.01 && t <= c.placed.end + 0.01);
  const next = direction > 0 ? times.find((t) => t > player.time + 0.02) : times.findLast((t) => t < player.time - 0.02);
  if (next !== undefined) { player.pause(); player.seek(Math.min(next, c.placed.end - 0.001)); }
}

/** Hentikan animasi: seluruh klip memakai satu pandangan tetap. */
export function stopAnimation(clip: Clip, view: CameraState) {
  setUi((s) => { const { [clip.id]: _, ...armed } = s.armed; return { armed }; });
  commit([{ op: 'clip.update', id: clip.id, patch: { camera: [{ ...cleanCamera(view), t: clip.in, ease: 'smooth' }] } }]);
}
