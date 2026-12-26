/** Menggeser di timeline: gulir otomatis di tepi, Esc membatalkan, dan klik dengan Ctrl atau Shift untuk memilih banyak. */
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Project, TrackId } from '../../../shared/project.ts';
import { select, selectMany, setDraft, togglePick, useEditor, type Picked } from '../state/editor.ts';
import { toast } from '../state/ui.ts';
import { clearHints, HEAD } from './layout.ts';

/** dx dan dy sudah termasuk guliran timeline selama menggeser. Dibatalkan dengan Esc: draft dibuang dan end(false). */
export function dragTimeline(e: ReactPointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, end: (moved: boolean) => void) {
  const el = e.currentTarget as HTMLElement, box = el.closest<HTMLElement>('.tl-scroll'), x = e.clientX, y = e.clientY, left = box?.scrollLeft ?? 0, top = box?.scrollTop ?? 0;
  let moved = false, last: PointerEvent | null = null, raf = 0;
  el.setPointerCapture(e.pointerId);
  const run = () => { if (last) move(last.clientX - x + (box?.scrollLeft ?? 0) - left, last.clientY - y + (box?.scrollTop ?? 0) - top, last); };
  const roll = () => {
    raf = 0;
    if (!box || !last || !moved) return;
    const r = box.getBoundingClientRect(), near = (d: number) => Math.max(0, 1 - Math.max(0, d) / 36) * 14;
    const sx = near(r.right - last.clientX) - near(last.clientX - r.left - HEAD), before = box.scrollLeft;
    if (!sx) return;
    box.scrollLeft += sx;
    if (box.scrollLeft !== before) run();
    raf = requestAnimationFrame(roll);
  };
  // Didengar di window: pegangannya bisa hilang di tengah geseran (klip yang dipangkas jadi sangat sempit), dan geserannya tetap harus selesai.
  const mine = (m: PointerEvent) => m.pointerId === e.pointerId;
  const onMove = (m: PointerEvent) => {
    if (!mine(m)) return;
    if (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 3) return;
    moved = true;
    last = m;
    run();
    if (!raf) raf = requestAnimationFrame(roll);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onEnd, true);
    window.removeEventListener('pointercancel', onAbort, true);
    window.removeEventListener('keydown', onKey, true);
  };
  const onEnd = (m: PointerEvent) => { if (mine(m)) { stop(); end(moved); } };
  const onCancel = () => { stop(); setDraft(null); clearHints(); end(false); };
  const onAbort = (m: PointerEvent) => { if (mine(m)) onCancel(); };
  const onKey = (k: KeyboardEvent) => { if (k.key === 'Escape' && moved) { k.preventDefault(); k.stopPropagation(); onCancel(); } };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onAbort, true);
  window.addEventListener('keydown', onKey, true);
}

/** Item di trek yang terkunci tetap bisa dipilih. Kalau dicoba digeser, sebabnya disebutkan. */
export function refuseDrag(e: ReactPointerEvent) {
  const x = e.clientX, y = e.clientY;
  const move = (m: PointerEvent) => { if (Math.hypot(m.clientX - x, m.clientY - y) < 6) return; stop(); toast('Trek ini terkunci, jadi isinya tidak bisa digeser. Buka kuncinya lewat gambar gembok di kiri timeline.', { key: 'terkunci' }); };
  const stop = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', stop, true); window.removeEventListener('pointercancel', stop, true); };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', stop, true);
  window.addEventListener('pointercancel', stop, true);
}

/** Semua item sejenis di antara item utama dan yang diklik, seperti Shift+klik di daftar file. */
function between(p: Project, a: Picked, b: Picked): Picked[] {
  const list: { id: string; start: number }[] = b.kind === 'clip' ? p.clips.map((c, i) => ({ id: c.id, start: i })) : b.kind === 'overlay' ? p.overlays : b.kind === 'caption' ? p.captions.items : b.kind === 'audio' ? p.audio.filter((x) => x.kind === p.audio.find((y) => y.id === b.id)?.kind) : [];
  const from = list.find((x) => x.id === a.id), to = list.find((x) => x.id === b.id);
  if (a.kind !== b.kind || !from || !to) return [b];
  const [lo, hi] = from.start <= to.start ? [from.start, to.start] : [to.start, from.start];
  return list.filter((x) => x.start >= lo && x.start <= hi).map((x) => ({ kind: b.kind, id: x.id }));
}
/** Penekanan pada sebuah blok. false = hanya mengubah pilihan, jangan mulai menggeser. */
export function press(e: ReactPointerEvent, x: Picked): boolean {
  const { picked, chosen, project } = useEditor.getState();
  if (e.ctrlKey || e.metaKey) { togglePick(x); return false; }
  if (e.shiftKey && picked.length && project) { selectMany([...picked, ...between(project, picked.at(-1)!, x)], x); return false; }
  if (!chosen.has(x.id)) select(x);
  return true;
}
/** Klik biasa pada salah satu dari banyak yang terpilih menyisakan item itu saja. */
export function settlePress(x: Picked) { if (useEditor.getState().picked.length > 1) select(x); }

/** Item terpilih yang digeser bersama sebuah item (klip punya aturannya sendiri). null = item ini sendirian. */
export function companions(id: string): Set<string> | null {
  const { picked, chosen, project } = useEditor.getState();
  if (!project || !chosen.has(id)) return null;
  const locked = (k: TrackId) => !!project.tracks[k]?.locked, kinds = new Map(project.audio.map((a) => [a.id, a.kind]));
  const ids = picked.filter((x) => (x.kind === 'overlay' && !locked('overlay')) || (x.kind === 'caption' && !locked('caption')) || x.kind === 'marker' || (x.kind === 'audio' && !locked(kinds.get(x.id)!))).map((x) => x.id);
  return ids.length > 1 ? new Set(ids) : null;
}
/** Tepi-tepi rombongan untuk magnet; cukup ujung-ujungnya bila isinya sangat banyak. */
export function groupEdges(p: Project, ids: ReadonlySet<string>): { edges: number[]; first: number } {
  const spans = [...p.overlays.filter((o) => ids.has(o.id)).map((o) => [o.start, o.start + o.duration]), ...p.audio.filter((a) => ids.has(a.id)).map((a) => [a.start, a.start + a.duration]), ...p.captions.items.filter((c) => ids.has(c.id)).map((c) => [c.start, c.end]), ...p.markers.filter((m) => ids.has(m.id)).map((m) => [m.t, m.t])] as [number, number][];
  const first = Math.min(...spans.map((s) => s[0]));
  return { first, edges: spans.length > 40 ? [first, Math.max(...spans.map((s) => s[1]))] : spans.flat() };
}
