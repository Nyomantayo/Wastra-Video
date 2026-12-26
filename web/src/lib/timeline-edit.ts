/** Tindakan timeline: pilihan ganda, pemotongan cepat, titik masuk/keluar, urutan lapisan, dan trek. */
import { clamp } from '../../../shared/math.ts';
import { newId, type OpInput } from '../../../shared/ops.ts';
import type { AudioItem, Clip, Overlay, Project, Track, TrackId } from '../../../shared/project.ts';
import { clipsAt, layoutClips, projectDuration, speedAt, toSourceTime, type PlacedClip } from '../../../shared/timeline.ts';
import { layersOf, overlayLanes, trackOf, type OrderTo } from '../../../shared/tracks.ts';
import { player } from '../engine/player.ts';
import { rightPart } from '../features/audio/sound.ts';
import { splitOps, splitWord } from '../features/captions/edit.ts';
import { undoable } from '../features/common/done.ts';
import { getMedia } from '../state/app.ts';
import { commit, select, selectMany, useEditor, type Picked } from '../state/editor.ts';
import { setTimeline, toast, useUi } from '../state/ui.ts';
import { placeParcel } from './clipboard.ts';
import { pack } from './parcel.ts';
import { shiftPoses } from './actions.ts';

const doc = () => useEditor.getState().project;
/** Potongan terpendek yang boleh tersisa. */
const MIN = 0.1;
const GAP = 0.02;

export function everything(p: Project): Picked[] {
  const open = (t: TrackId) => !trackOf(p, t).locked;
  return [
    ...(open('video') ? p.clips.map((c) => ({ kind: 'clip' as const, id: c.id })) : []), ...(open('overlay') ? p.overlays.map((o) => ({ kind: 'overlay' as const, id: o.id })) : []),
    ...p.audio.filter((a) => open(a.kind)).map((a) => ({ kind: 'audio' as const, id: a.id })), ...(open('caption') ? p.captions.items.map((c) => ({ kind: 'caption' as const, id: c.id })) : []),
  ];
}
export function selectAll() { const p = doc(); if (p) selectMany(everything(p), useEditor.getState().picked[0]); }

/** Operasi untuk menghapus semua yang dipilih. keep = teks dan suara di atas klipnya dibiarkan. */
export function removeOps(p: Project, picked: readonly Picked[], keep = false): OpInput[] {
  const cuts = new Set(picked.filter((x) => x.kind === 'clip').map((x) => x.id));
  return picked.flatMap((x): OpInput[] => {
    if (x.kind === 'transition') return cuts.has(x.id) ? [] : [{ op: 'clip.update', id: x.id, patch: { transition: { type: 'none' } } }];
    if (x.kind === 'clip') return [{ op: 'clip.remove', id: x.id, ...(keep ? { ripple: useUi.getState().ripple, keepAttached: true } : {}) }];
    return [{ op: `${x.kind}.remove`, id: x.id }];
  });
}
/** Hapus, lalu beri tahu bila ada item lain yang ikut hilang karena menempel pada klipnya. */
export function removePicked(keep = false) {
  const p = doc(), { picked } = useEditor.getState();
  if (!p || !picked.length || !commit(removeOps(p, picked, keep))) return;
  const after = doc()!, asked = picked.filter((x) => x.kind === 'overlay' || x.kind === 'audio').length, gone = p.overlays.length + p.audio.length - after.overlays.length - after.audio.length - asked;
  if (gone > 0) undoable(`${gone} teks atau suara di atas klip itu ikut dihapus`, { key: 'ripple', ms: 8000 });
}
/** Salinan ditaruh tepat setelah aslinya; susunan antaritemnya tetap. */
export function duplicatePicked() {
  const p = doc(), { picked } = useEditor.getState(), parcel = p && pack(p, picked, getMedia);
  if (!p || !parcel) return;
  const last = p.clips.findLastIndex((c) => picked.some((x) => x.kind === 'clip' && x.id === c.id));
  placeParcel(parcel, { time: parcel.end, ...(last >= 0 ? { index: last + 1 } : {}) });
}

interface Span { start: number; duration: number }
const inside = (x: Span, t: number, edge = MIN) => t > x.start + edge && t < x.start + x.duration - edge;
export function splitAudioOps(a: AudioItem, t: number, id: string): OpInput[] {
  const left = t - a.start;
  return [{ op: 'audio.update', id: a.id, patch: { duration: left, fadeOut: 0 } }, { op: 'audio.add', item: { ...a, id, ...rightPart(a, left, getMedia(a.mediaId)?.duration ?? 0), fadeIn: 0 } }];
}
export function splitOverlayOps(o: Overlay, t: number, id: string): OpInput[] {
  // Huruf tidak perlu muncul dua kali: animasinya hanya tersisa di awal potongan pertama dan akhir potongan kedua.
  const left = t - o.start, first = o.type === 'text' ? { letters: { ...o.letters, out: 'none' as const } } : {}, second = o.type === 'text' ? { letters: { ...o.letters, in: 'none' as const } } : {};
  return [{ op: 'overlay.update', id: o.id, patch: { duration: left, animOut: 'none', ...first } }, { op: 'overlay.add', overlay: { ...o, ...second, ...(o.type === 'video' && { in: o.in + left * o.speed }), id, start: t, duration: o.duration - left, animIn: 'none', keys: shiftPoses(o, left) } as Overlay }];
}
/** Potong beberapa overlay sekaligus. Isi grup yang terpotong terbagi menjadi dua grup, jadi tiap potongan tetap bergerak bersama. */
export function splitOverlaysOps(list: readonly Overlay[], t: number): { ops: OpInput[]; right: Picked[] } {
  const ops: OpInput[] = [], right: Picked[] = [], next = new Map<string, string>();
  for (const l of layersOf(list)) if (l.items.length > 1 && inside(l, t)) next.set(l.items[0]!.group!, newId('grp'));
  for (const o of list) {
    const group = (o.group && next.get(o.group)) || o.group;
    if (inside(o, t)) { const id = newId('ovl'); ops.push(...splitOverlayOps({ ...o, group }, t, id)); right.push({ kind: 'overlay', id }); }
    else if (o.start >= t - MIN && group !== o.group) { ops.push({ op: 'overlay.update', id: o.id, patch: { group } }); right.push({ kind: 'overlay', id: o.id }); }
  }
  return { ops, right };
}
/** Potong semua yang melintasi playhead: klip, teks, gambar, suara, dan teks otomatis. Trek terkunci dilewati. */
export function splitAll() {
  const p = doc(), t = player.time;
  if (!p) return;
  const open = (id: TrackId) => !trackOf(p, id).locked, ops: OpInput[] = [], right: Picked[] = [];
  if (open('overlay')) { const cut = splitOverlaysOps(p.overlays, t); ops.push(...cut.ops); right.push(...cut.right); }
  for (const a of p.audio) if (open(a.kind) && inside(a, t)) { const id = newId('aud'); ops.push(...splitAudioOps(a, t, id)); right.push({ kind: 'audio', id }); }
  const said = open('caption') ? p.captions.items.find((c) => t > c.start && t < c.end) : undefined, cut = said && splitOps(said, splitWord(said, { time: t }));
  if (cut) { ops.push(...cut.ops); right.push({ kind: 'caption', id: cut.id }); }
  const c = open('video') ? clipsAt(player.layout, t).to : null;
  if (c && t - c.start >= 0.06 && c.end - t >= 0.06) { const id = newId('clip'); ops.push({ op: 'clip.split', id: c.clip.id, at: t, newId: id }); right.push({ kind: 'clip', id }); }
  if (!ops.length) { toast('Tidak ada yang melintasi playhead untuk dipotong.', { key: 'split' }); return; }
  if (commit(ops)) selectMany(right);
}

/** Pangkasan klip sehingga awal (atau akhirnya) berada di waktu timeline t. */
export function trimClipPatch(c: PlacedClip, side: 'start' | 'end', t: number): Partial<Pick<Clip, 'in' | 'out'>> | null {
  const { clip } = c, at = clamp(t, c.start, c.end), source = toSourceTime(c, at);
  if (side === 'end') return source - clip.in >= MIN * speedAt(clip, clip.in) ? { out: source } : null;
  // Gambar diam tidak punya "bagian awal": cukup dipendekkan.
  if (getMedia(clip.mediaId)?.kind === 'image') return clip.out - source >= MIN ? { out: clip.out - (source - clip.in) } : null;
  return clip.out - source >= MIN * speedAt(clip, clip.out) ? { in: source } : null;
}
/** Q dan W: buang bagian klip sebelum atau setelah playhead. Berlaku untuk yang dipilih; tanpa pilihan, klip di bawah playhead. */
export function trimToPlayhead(side: 'start' | 'end') {
  const p = doc(), t = player.time, { picked } = useEditor.getState();
  if (!p) return;
  const layout = layoutClips(p.clips), ops: OpInput[] = [], under = clipsAt(layout, t).to;
  let head = t;
  for (const x of picked) {
    const o = x.kind === 'overlay' && p.overlays.find((y) => y.id === x.id), a = x.kind === 'audio' && p.audio.find((y) => y.id === x.id), it = o || a;
    if (!it || !inside(it, t, MIN)) continue;
    const d = t - it.start;
    if (side === 'end') ops.push({ op: `${x.kind as 'audio'}.update`, id: it.id, patch: { duration: d } });
    else if (a) ops.push({ op: 'audio.update', id: a.id, patch: rightPart(a, d, getMedia(a.mediaId)?.duration ?? 0) });
    else if (o) ops.push({ op: 'overlay.update', id: o.id, patch: { start: t, duration: o.duration - d, ...(o.type === 'video' ? { in: o.in + d * o.speed } : {}), ...(o.keys.length ? { keys: shiftPoses(o, d) } : {}) } });
  }
  const chosen = layout.find((c) => picked.some((x) => x.kind === 'clip' && x.id === c.clip.id) && t > c.start && t < c.end), c = chosen ?? (ops.length ? null : under);
  if (c) {
    const patch = trimClipPatch(c, side, t);
    if (patch && Math.abs(side === 'end' ? c.end - t : t - c.start) > GAP) { ops.push({ op: 'clip.update', id: c.clip.id, patch }); head = side === 'start' ? c.start + c.transition : t; }
  }
  if (!ops.length) { toast('Taruh playhead di tengah klip yang mau dipangkas.', { key: 'trim' }); return; }
  player.pause();
  if (!commit(ops)) return;
  // Setelah awalnya dibuang, playhead ikut ke sambungannya supaya hasil potongannya langsung bisa ditonton.
  player.seek(side === 'end' && c ? Math.max(0, head - 0.001) : head);
}

/** Naik atau turun satu lapisan, atau langsung ke paling atas atau bawah. */
export function moveLayer(to: OrderTo) {
  const p = doc(), { picked } = useEditor.getState(), ids = picked.filter((x) => x.kind === 'overlay').map((x) => x.id);
  if (!p || !ids.length) { toast('Pilih teks, gambar, atau video kecil dulu.', { key: 'layer' }); return; }
  // Yang paling dekat dengan tujuannya dipindah lebih dulu, supaya urutan di antara mereka tetap.
  const order = layersOf(p.overlays).filter((l) => l.items.some((o) => ids.includes(o.id))).map((l) => l.id);
  if (to === 'up' || to === 'back') order.reverse();
  const before = overlayLanes(p.overlays);
  if (commit(order.map((id): OpInput => ({ op: 'overlay.order', id, to })))) {
    const now = overlayLanes(doc()!.overlays);
    if (order.every((id) => before.get(id) === now.get(id)) && doc()!.overlays.every((o, i) => o.id === p.overlays[i]!.id)) toast(to === 'up' || to === 'front' ? 'Sudah paling atas.' : 'Sudah paling bawah.', { key: 'layer', ms: 2000 });
  }
}

export function jumpEdit(direction: -1 | 1) {
  const points = [0, ...player.layout.map((c) => c.end)], t = player.time, next = direction > 0 ? points.find((x) => x > t + GAP) : points.findLast((x) => x < t - GAP);
  if (next !== undefined) { player.pause(); player.seek(next); }
}

export function markRange(side: 'in' | 'out') {
  const p = doc(), t = Math.round(player.time * 1000) / 1000;
  if (!p?.clips.length) return;
  const total = projectDuration(p), now = p.range;
  // Titik yang satunya digeser ke ujung video bila jadi terbalik.
  const range = side === 'in' ? { from: Math.min(t, total - MIN), to: now && now.to > t + 0.05 ? now.to : total } : { from: now && now.from < t - 0.05 ? now.from : 0, to: Math.max(t, MIN) };
  const first = !now && commit([{ op: 'project.update', range }]);
  if (now) commit([{ op: 'project.update', range }]);
  if (first) toast('Bagian ini ditandai: diputar berulang, dan bisa diekspor sendiri. Tekan X untuk menghapus tandanya.', { key: 'range', ms: 6000 });
}
export function clearRange() { if (doc()?.range) commit([{ op: 'project.update', range: null }]); }
export function markClip() {
  const { picked } = useEditor.getState(), chosen = player.layout.filter((c) => picked.some((x) => x.kind === 'clip' && x.id === c.clip.id)), c = chosen.length ? chosen : [clipsAt(player.layout, player.time).to].filter((x) => x !== null);
  if (c.length) commit([{ op: 'project.update', range: { from: c[0]!.start, to: c.at(-1)!.end } }]);
}

export function setTrack(track: TrackId, patch: Partial<Track>) { commit([{ op: 'track.update', track, patch }]); }
export function toggleRipple() {
  const ripple = !useUi.getState().ripple;
  setTimeline({ ripple });
  toast(ripple ? 'Ikut bergeser nyala: teks dan suara mengikuti klipnya.' : 'Ikut bergeser mati: teks dan suara tetap di waktunya.', { key: 'ripple', ms: 3000 });
}
export function toggleSnap() { setTimeline({ snap: !useUi.getState().snap }); }

/** Pilih klip dan semua yang menempel di atasnya. */
export function selectAttached(clipId: string) {
  const p = doc(), c = p && layoutClips(p.clips).find((x) => x.clip.id === clipId);
  if (!p || !c) return;
  const on = (start: number, end: number) => (Math.min(end, c.end) - Math.max(start, c.start)) / Math.max(1e-6, end - start) > 0.5;
  selectMany([{ kind: 'clip', id: clipId }, ...p.overlays.filter((o) => on(o.start, o.start + o.duration)).map((o) => ({ kind: 'overlay' as const, id: o.id })), ...p.audio.filter((a) => on(a.start, a.start + a.duration)).map((a) => ({ kind: 'audio' as const, id: a.id })), ...p.captions.items.filter((x) => on(x.start, x.end)).map((x) => ({ kind: 'caption' as const, id: x.id }))], { kind: 'clip', id: clipId });
}
/** Semua klip atau item setelah waktu t, untuk menggeser sisa timeline sekaligus. */
export function selectAfter(t: number) {
  const p = doc();
  if (!p) return;
  const start = new Map<string, number>([...layoutClips(p.clips).map((c) => [c.clip.id, c.start] as const), ...p.overlays.map((o) => [o.id, o.start] as const), ...p.audio.map((a) => [a.id, a.start] as const), ...p.captions.items.map((c) => [c.id, c.start] as const)]);
  const list = everything(p).filter((x) => start.get(x.id)! >= t - GAP);
  if (list.length) selectMany(list, list[0]); else select(null);
}
