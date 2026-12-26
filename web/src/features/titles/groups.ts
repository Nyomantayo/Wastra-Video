/** Grup overlay di editor: memilih seluruh isinya sekaligus, memindah, mengubah ukuran, menyatukan, dan melepas. */
import { groupOf, scaleOverlay } from '../../../../shared/groups.ts';
import { clamp } from '../../../../shared/math.ts';
import { newId, type OpInput } from '../../../../shared/ops.ts';
import type { Overlay } from '../../../../shared/project.ts';
import { nudge } from '../../lib/overlay-keys.ts';
import { movePinned } from '../../lib/places.ts';
import { commit, select, selectMany, useEditor, type Picked } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';

const doc = () => useEditor.getState().project;
const asPicks = (list: readonly Overlay[]): Picked[] => list.map((o) => ({ kind: 'overlay', id: o.id }));
/** Isi grup yang sedang terpilih seluruhnya (tidak kurang, tidak lebih). null = yang dipilih bukan satu grup utuh. */
export function wholeGroup(overlays: readonly Overlay[], picked: readonly Picked[]): Overlay[] | null {
  if (picked.length < 2 || picked.some((x) => x.kind !== 'overlay')) return null;
  const ids = new Set(picked.map((x) => x.id)), group = overlays.find((o) => ids.has(o.id))?.group, list = groupOf(overlays, group);
  return list.length === ids.size && list.every((o) => ids.has(o.id)) ? list : null;
}
/** Semua yang ikut terpilih saat satu overlay ditekan: seluruh grupnya, atau dirinya saja. */
export const withGroup = (o: Overlay): Picked[] => { const list = groupOf(doc()?.overlays ?? [], o.group); return list.length > 1 ? asPicks(list) : [{ kind: 'overlay', id: o.id }]; };
/** Sedang mengedit satu bagian saja di dalam grup ini. */
const inside = (o: Overlay) => { const { picked, project } = useEditor.getState(), one = picked.length === 1 && picked[0]!.kind === 'overlay' ? project?.overlays.find((x) => x.id === picked[0]!.id) : null; return !!one?.group && one.group === o.group; };
/** Klik pada overlay di preview. Klik biasa memilih seluruh grup; di dalam grup yang sedang diedit per bagian, memilih bagian itu. */
export function pickOverlay(o: Overlay): void {
  const { chosen } = useEditor.getState();
  if (o.group && !inside(o)) { if (!chosen.has(o.id)) selectMany(withGroup(o), { kind: 'overlay', id: o.id }); else if (chosen.size > 1) selectMany(useEditor.getState().picked, { kind: 'overlay', id: o.id }); return; }
  if (!chosen.has(o.id) || chosen.size < 2) select({ kind: 'overlay', id: o.id });
}
/** Overlay terpilih yang bergerak bersama saat salah satunya digeser di preview. */
export function pickedOverlays(): Overlay[] { const { chosen, project } = useEditor.getState(); return project ? project.overlays.filter((o) => chosen.has(o.id)) : []; }

/** Geser beberapa overlay sejauh dx, dy pecahan layar; yang menempel di lokasi tetap menempel. */
export const shiftOps = (list: readonly Overlay[], dx: number, dy: number): OpInput[] => list.flatMap((o) => (o.anchor ? movePinned(o, dx, dy) : [{ op: 'overlay.update' as const, id: o.id, patch: nudge(o, dx, dy) }]));
/** Isi skala yang berubah untuk satu overlay, sebagai patch. */
function scalePatch(o: Overlay, k: number, px: number, py: number) {
  const n = scaleOverlay(o, k, px, py), keys = o.keys.length ? { keys: n.keys } : {}, at = o.anchor ? {} : { x: n.x, y: n.y };
  if (n.type === 'text') return { ...at, ...keys, size: n.size, maxWidth: n.maxWidth };
  if (n.type === 'shape') return { ...at, ...keys, width: n.width, height: n.height, strokeWidth: n.strokeWidth, motifSize: n.motifSize };
  return { ...at, ...keys, width: clamp(n.width, 0.05, n.type === 'video' ? 1 : 2) };
}
export const scaleOps = (list: readonly Overlay[], k: number, px: number, py: number): OpInput[] => list.map((o) => ({ op: 'overlay.update', id: o.id, patch: scalePatch(o, k, px, py) }));

export function makeGroup(): void {
  const list = pickedOverlays();
  if (list.length < 2) { toast('Pilih dua teks atau bentuk atau lebih dulu (Ctrl+klik), lalu satukan.', { key: 'group' }); return; }
  const group = newId('grp'), name = list.find((o) => o.groupName)?.groupName || 'Grup';
  if (commit([{ op: 'overlays.group', ids: list.map((o) => o.id), group, name }])) selectMany(asPicks(list), { kind: 'overlay', id: list[0]!.id });
}
export function breakGroup(): void {
  const list = pickedOverlays().filter((o) => o.group);
  if (!list.length) { toast('Yang dipilih bukan grup.', { key: 'group' }); return; }
  const groups = new Set(list.map((o) => o.group)), ids = doc()!.overlays.filter((o) => groups.has(o.group)).map((o) => o.id);
  if (commit([{ op: 'overlays.group', ids, group: null }])) toast('Grup dilepas. Tiap bagiannya sekarang berdiri sendiri.', { key: 'group', ms: 2600 });
}
