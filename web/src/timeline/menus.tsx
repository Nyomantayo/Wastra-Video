/** Menu klik kanan timeline. Semua isinya juga bisa dibuka dari keyboard (tombol Menu atau Shift F10). */
import { ArrowLeftToLine, ArrowRightToLine, ArrowDown, ArrowUp, Blend, Bookmark, BringToFront, ClipboardPaste, Copy, CopyPlus, Eye, Group, Headphones, Layers, Link2, ListChecks, Lock, Maximize, PaintRoller, Replace, Rows3, Scissors, ScissorsLineDashed, SendToBack, SquareDashedMousePointer, Trash2, Ungroup, Unlink2, Volume2, VolumeX } from 'lucide-react';
import type { MouseEvent } from 'react';
import type { TrackId } from '../../../shared/project.ts';
import { TRACK_LABEL, trackOf } from '../../../shared/tracks.ts';
import { player } from '../engine/player.ts';
import { openMediaDialog } from '../features/media/state.ts';
import { breakGroup, makeGroup, pickedOverlays, wholeGroup } from '../features/titles/groups.ts';
import { isEmptySlot } from '../../../shared/slot.ts';
import { pickFor } from '../features/contoh/slots.ts';
import { attachSound, detachSound } from '../features/audio/sound.ts';
import { addMarker, duplicateSelection, removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { clipboard, copySelection, openPasteLook, paste } from '../lib/clipboard.ts';
import { keyText } from '../lib/keymap.ts';
import { clearRange, markClip, markRange, moveLayer, removePicked, selectAfter, selectAll, selectAttached, setTrack, splitAll, trimToPlayhead } from '../lib/timeline-edit.ts';
import { getMedia } from '../state/app.ts';
import { commit, select, selectMany, useEditor } from '../state/editor.ts';
import { setTimeline, useUi } from '../state/ui.ts';
import { openMenu, type MenuItem } from '../ui/Menu.tsx';
import { timelineView } from './view.ts';

const doc = () => useEditor.getState().project!;
const has = (kind: string) => useEditor.getState().picked.some((x) => x.kind === kind);

const copyItems = (): MenuItem[] => [
  { label: 'Salin', icon: Copy, keys: keyText('copy'), run: () => void copySelection() },
  { label: 'Pindahkan', icon: Scissors, keys: keyText('cut'), run: () => { if (copySelection(true)) removePicked(); } },
  { label: 'Tempel di playhead', icon: ClipboardPaste, keys: keyText('paste'), disabled: !clipboard(), run: paste },
  { label: 'Tempel tampilan', icon: PaintRoller, keys: keyText('pasteLook'), disabled: !clipboard(), run: openPasteLook },
  { label: 'Duplikat', icon: CopyPlus, keys: keyText('duplicate'), run: duplicateSelection },
];
/** Bisukan atau bunyikan semua klip, suara, dan video kecil yang dipilih. */
function soundItem(): MenuItem[] {
  const p = doc(), { picked } = useEditor.getState(), ids = new Set(picked.filter((x) => x.kind !== 'transition').map((x) => x.id));
  // Klip yang suaranya dipisah: yang dibisukan suara terpisahnya, bukan klipnya.
  const parted = new Set(p.audio.map((a) => a.clipId)), clips = p.clips.filter((c) => ids.has(c.id) && !parted.has(c.id) && getMedia(c.mediaId)?.hasAudio), audio = p.audio.filter((a) => ids.has(a.id) || (a.clipId !== null && ids.has(a.clipId))), pips = p.overlays.filter((o) => ids.has(o.id) && o.type === 'video' && getMedia(o.mediaId)?.hasAudio);
  const all = [...clips, ...audio, ...pips] as { volume: number }[], on = all.some((x) => x.volume > 0), volume = on ? 0 : 1;
  if (!all.length) return [];
  return [{ label: on ? 'Bisukan' : 'Bunyikan', icon: on ? VolumeX : Volume2, run: () => void commit([...clips.map((c) => ({ op: 'clip.update' as const, id: c.id, patch: { volume } })), ...audio.map((a) => ({ op: 'audio.update' as const, id: a.id, patch: { volume } })), ...pips.map((o) => ({ op: 'overlay.update' as const, id: o.id, patch: { volume } }))]) }];
}

/** Suara klip jadi balok sendiri, atau disatukan lagi. */
function partItem(): MenuItem[] {
  const p = doc(), ids = new Set(useEditor.getState().picked.map((x) => x.id)), clips = p.clips.filter((c) => ids.has(c.id)), parted = clips.filter((c) => p.audio.some((a) => a.clipId === c.id));
  const whole = clips.filter((c) => !parted.includes(c) && c.volume > 0 && !c.audioFrom && getMedia(c.mediaId)?.hasAudio);
  return [
    ...(whole.length ? [{ label: 'Pisahkan suara', icon: Unlink2, run: () => detachSound(...whole.map((c) => c.id)) }] : []),
    ...(parted.length ? [{ label: 'Satukan lagi suaranya', icon: Link2, run: () => attachSound(...parted.map((c) => c.id)) }] : []),
  ];
}

export function clipMenu(): MenuItem[] {
  const p = doc(), { picked } = useEditor.getState(), clips = picked.filter((x) => x.kind === 'clip'), one = clips.length === 1 ? clips[0]! : null, index = one ? p.clips.findIndex((c) => c.id === one.id) : -1;
  return [
    { label: 'Potong di playhead', icon: ScissorsLineDashed, keys: keyText('split'), run: splitAtPlayhead },
    { label: 'Buang sebelum playhead', icon: ArrowRightToLine, keys: keyText('trimStart'), run: () => trimToPlayhead('start') },
    { label: 'Buang setelah playhead', icon: ArrowLeftToLine, keys: keyText('trimEnd'), run: () => trimToPlayhead('end') },
    'line', ...copyItems(), 'line',
    ...soundItem(), ...partItem(),
    ...(one ? [{ label: isEmptySlot(p.clips[index]!) ? 'Pilih rekaman' : 'Ganti rekaman', icon: Replace, run: () => void pickFor(one.id) }] : []),
    ...(index > 0 ? [{ label: 'Atur transisi masuk', icon: Blend, run: () => select({ kind: 'transition', id: one!.id }) }] : []),
    ...(one ? [{ label: 'Ganti rekamannya', icon: Replace, run: () => openMediaDialog({ kind: 'replace', id: p.clips[index]!.mediaId, clipId: one.id }) }] : []),
    ...(one ? [{ label: 'Pilih beserta isinya', icon: SquareDashedMousePointer, run: () => selectAttached(one.id) }] : []),
    { label: 'Tandai bagian ini', icon: Rows3, keys: keyText('markClip'), run: markClip },
    'line',
    { label: 'Hapus, isinya tetap', icon: Trash2, keys: keyText('removeKeep'), run: () => removePicked(true) },
    { label: 'Hapus', icon: Trash2, keys: keyText('remove'), danger: true, run: removeSelection },
  ];
}
/** Satukan atau lepas grup; hanya muncul saat bisa dipakai. */
function groupItems(): MenuItem[] {
  const list = pickedOverlays(), groups = new Set(list.map((o) => o.group).filter(Boolean)), whole = wholeGroup(doc().overlays, useEditor.getState().picked);
  return [...(list.length > 1 && !whole ? [{ label: 'Satukan jadi grup', icon: Group, keys: keyText('group'), run: makeGroup }] : []), ...(groups.size ? [{ label: 'Lepas grup', icon: Ungroup, keys: keyText('ungroup'), run: breakGroup }] : [])];
}
export const groupMenu = (e: MouseEvent) => openMenu(e, itemMenu());
export function itemMenu(): MenuItem[] {
  const layers: MenuItem[] = has('overlay') ? ['line',
    { label: 'Paling atas', icon: BringToFront, run: () => moveLayer('front') }, { label: 'Naikkan', icon: ArrowUp, keys: keyText('layerUp'), run: () => moveLayer('up') },
    { label: 'Turunkan', icon: ArrowDown, keys: keyText('layerDown'), run: () => moveLayer('down') }, { label: 'Paling bawah', icon: SendToBack, run: () => moveLayer('back') }] : [];
  return [
    { label: 'Potong di playhead', icon: ScissorsLineDashed, keys: keyText('split'), run: splitAtPlayhead },
    { label: 'Buang sebelum playhead', icon: ArrowRightToLine, keys: keyText('trimStart'), run: () => trimToPlayhead('start') },
    { label: 'Buang setelah playhead', icon: ArrowLeftToLine, keys: keyText('trimEnd'), run: () => trimToPlayhead('end') },
    'line', ...copyItems(), ...soundItem(), ...groupItems(), ...layers, 'line',
    { label: 'Hapus', icon: Trash2, keys: keyText('remove'), danger: true, run: removeSelection },
  ];
}
/** Area kosong timeline. t = waktu di bawah kursor. */
export function emptyMenu(t: number): MenuItem[] {
  const p = doc(), { rows } = useUi.getState();
  return [
    { label: 'Tempel di sini', icon: ClipboardPaste, keys: keyText('paste'), disabled: !clipboard(), run: () => { player.pause(); player.seek(t); paste(); } },
    { label: 'Potong semua trek di playhead', icon: ScissorsLineDashed, keys: keyText('splitAll'), disabled: !p.clips.length, run: splitAll },
    'line',
    { label: 'Pilih semua', icon: ListChecks, keys: keyText('selectAll'), run: selectAll },
    { label: 'Pilih semua sesudah titik ini', icon: ArrowRightToLine, run: () => selectAfter(t) },
    'line',
    { label: 'Beri penanda di playhead', icon: Bookmark, keys: keyText('marker'), run: addMarker },
    ...rangeMenu(t),
    'line',
    { label: 'Tampilkan seluruh video', icon: Maximize, keys: keyText('fit'), run: () => timelineView.fit() },
    ...([['s', 'Trek pendek'], ['m', 'Trek sedang'], ['l', 'Trek tinggi']] as const).map(([size, label]): MenuItem => ({ label, on: rows === size, run: () => setTimeline({ rows: size }) })),
  ];
}
export function rangeMenu(t: number): MenuItem[] {
  const { range } = doc(), at = (side: 'in' | 'out') => () => { player.pause(); player.seek(t); markRange(side); };
  return [
    { label: 'Titik masuk di sini', keys: keyText('markIn'), run: at('in') }, { label: 'Titik keluar di sini', keys: keyText('markOut'), run: at('out') },
    ...(range ? [{ label: 'Hapus titik masuk dan keluar', keys: keyText('clearRange'), run: clearRange }] : []),
  ];
}
export function trackMenu(track: TrackId): MenuItem[] {
  const p = doc(), t = trackOf(p, track), sound = track !== 'caption', picture = track === 'overlay' || track === 'video' || track === 'caption';
  const ids = track === 'video' ? p.clips.map((c) => ({ kind: 'clip' as const, id: c.id })) : track === 'overlay' ? p.overlays.map((o) => ({ kind: 'overlay' as const, id: o.id })) : track === 'caption' ? p.captions.items.map((c) => ({ kind: 'caption' as const, id: c.id })) : p.audio.filter((a) => a.kind === track).map((a) => ({ kind: 'audio' as const, id: a.id }));
  return [
    ...(picture ? [track === 'caption' ? { label: 'Tampilkan teks otomatis', icon: Eye, on: p.captions.visible, run: () => void commit([{ op: 'captions.update', patch: { visible: !p.captions.visible } }]) } : { label: 'Tampilkan gambarnya', icon: Eye, on: !t.hidden, run: () => setTrack(track, { hidden: !t.hidden }) }] : []),
    ...(sound ? [{ label: 'Bisukan trek ini', icon: VolumeX, on: t.muted, run: () => setTrack(track, { muted: !t.muted }) }, { label: 'Dengarkan trek ini saja', icon: Headphones, on: t.solo, run: () => setTrack(track, { solo: !t.solo }) }] : []),
    { label: 'Kunci trek ini', icon: Lock, on: t.locked, run: () => setTrack(track, { locked: !t.locked }) },
    'line',
    { label: `Pilih semua di ${TRACK_LABEL[track]}`, icon: Layers, disabled: !ids.length || t.locked, run: () => selectMany(ids) },
  ];
}

/** Menu untuk yang sedang dipilih, muncul di dekat bloknya. */
export function openSelectionMenu() {
  const { project, picked } = useEditor.getState();
  if (!project) return;
  const el = document.querySelector<HTMLElement>('.timeline .clip.on, .timeline .item.on, .timeline .flag.on, .timeline .joint.on') ?? document.querySelector<HTMLElement>('.timeline .playhead i');
  if (!el) return;
  const r = el.getBoundingClientRect(), at = { clientX: Math.max(8, r.left) + 12, clientY: r.top + Math.min(24, r.height / 2), currentTarget: el, type: 'contextmenu', preventDefault() {}, stopPropagation() {} };
  openMenu(at, !picked.length ? emptyMenu(player.time) : has('clip') ? clipMenu() : has('transition') || has('marker') ? [{ label: 'Hapus', icon: Trash2, keys: keyText('remove'), danger: true, run: removeSelection }] : itemMenu());
}
/** Klik kanan pada sebuah blok: bila belum terpilih, blok itu dulu yang dipilih. */
export function blockMenu(e: MouseEvent, kind: 'clip' | 'overlay' | 'audio' | 'caption', id: string, extra: MenuItem[] = []) {
  if (!useEditor.getState().chosen.has(id)) select({ kind, id });
  openMenu(e, [...extra, ...(has('clip') ? clipMenu() : itemMenu())]);
}
