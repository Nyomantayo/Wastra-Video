/** Mengisi bagian kosong dari contoh proyek dengan rekaman pemakai. */
import { create } from 'zustand';
import type { Clip, Media } from '../../../../shared/project.ts';
import { emptySlots, isEmptySlot, SLOT_MEDIA } from '../../../../shared/slot.ts';
import { player } from '../../engine/player.ts';
import { getMedia, whenReady } from '../../state/app.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { toast, toastError } from '../../state/ui.ts';
import { pickMedia } from '../../state/uploads.ts';

/** Bagian yang sudah dipesan, menunggu rekamannya selesai disiapkan: id klip -> id media. */
export const useWaiting = create<{ waiting: Record<string, string> }>(() => ({ waiting: {} }));
const free = (id: string) => useWaiting.setState((s) => { const { [id]: _, ...waiting } = s.waiting; return { waiting }; });
const reserve = (id: string, media: string) => useWaiting.setState((s) => ({ waiting: { ...s.waiting, [id]: media } }));

const project = () => useEditor.getState().project;
const label = (c: Clip) => `“${c.name || 'Bagian kosong'}”`;
/** Bagian kosong berikutnya: yang sedang dipilih, lalu yang di playhead, lalu urutan pertama. */
export function nextSlot(): Clip | null {
  const p = project();
  if (!p) return null;
  const open = emptySlots(p).filter((c) => !useWaiting.getState().waiting[c.id]), chosen = useEditor.getState().selection?.id;
  return open.find((c) => c.id === chosen) ?? open.find((c) => player.layout.some((x) => x.clip.id === c.id && player.time >= x.start && player.time < x.end)) ?? open[0] ?? null;
}
export function goSlot(c: Clip) {
  const at = player.layout.find((x) => x.clip.id === c.id);
  player.pause();
  select({ kind: 'clip', id: c.id });
  if (at) player.seek(at.start + at.transition + 0.01);
}
/** Mengganti rekaman satu klip. Yang masih disiapkan ditunggu dulu, lalu masuk sendiri ke tempatnya. */
async function put(id: string, m: Media): Promise<boolean> {
  const owner = project()?.id;
  if (m.status !== 'ready') {
    reserve(id, m.id);
    try { m = await whenReady(m.id); } catch (e) { toastError(e); return false; } finally { free(id); }
  }
  // Selama menunggu, pemakai bisa saja membuka proyek lain atau menghapus bagiannya.
  if (project()?.id !== owner || !project()?.clips.some((c) => c.id === id)) return false;
  return commit([{ op: 'clip.replace', id, mediaId: m.id }]);
}
/** Isi bagian kosong mulai dari `from`, satu rekaman per bagian. Mengembalikan rekaman yang tidak kebagian tempat. */
export async function fillFrom(list: readonly Media[], from?: Clip | null): Promise<Media[]> {
  const p = project(), usable = list.filter((m) => m.kind !== 'audio' && m.status !== 'error');
  if (!p || !usable.length) return [...list];
  const open = emptySlots(p).filter((c) => !useWaiting.getState().waiting[c.id]), i = Math.max(0, from ? open.findIndex((c) => c.id === from.id) : 0), order = [...open.slice(i), ...open.slice(0, i)];
  const pairs = usable.slice(0, order.length).map((m, k) => [order[k]!, m] as const);
  for (const [c, m] of pairs) if (m.status !== 'ready') reserve(c.id, m.id);
  const done = await Promise.all(pairs.map(([c, m]) => put(c.id, m))), n = done.filter(Boolean).length;
  if (n) {
    const left = project() ? emptySlots(project()!) : [], next = left[0], first = pairs[done.indexOf(true)]![0];
    toast(n === 1 ? `Masuk ke bagian ${label(first)}.${next ? ` Berikutnya: ${label(next)}.` : ' Semua bagian sudah terisi.'}` : `${n} rekaman masuk ke bagiannya.${left.length ? ` Sisa ${left.length} bagian kosong.` : ' Semua bagian sudah terisi.'}`, { tone: 'success', key: 'slot' });
    // Yang baru masuk diperlihatkan dulu; rekaman berikutnya tetap menuju bagian kosong pertama.
    goSlot(first);
  }
  return usable.slice(order.length);
}
/** Pilih file untuk satu klip. Beberapa file sekaligus mengisi bagian-bagian kosong sesudahnya. */
export async function pickFor(id: string) {
  const list = (await pickMedia()).filter((m) => m.kind !== 'audio'), c = project()?.clips.find((x) => x.id === id);
  if (!list.length || !c) return;
  if (isEmptySlot(c)) { await fillFrom(list, c); return; }
  if (await put(id, list[0]!)) toast('Rekamannya diganti. Panjang, judul, dan warnanya tetap.', { tone: 'success' });
}
/** Klik + di panel media: bagian kosong diisi dulu sebelum menambah klip di akhir. */
export function fillNext(m: Media): boolean {
  const c = nextSlot();
  if (!c || m.kind === 'audio') return false;
  void fillFrom([m], c);
  return true;
}
/** File yang baru masuk ditawarkan untuk mengisi bagian yang masih kosong. */
export function offerFill(list: readonly Media[]) {
  const p = project(), usable = list.filter((m) => m.kind !== 'audio'), empty = p ? emptySlots(p).length : 0;
  if (!usable.length || !empty) return;
  toast(usable.length === 1 ? 'Rekaman masuk. Langsung taruh di bagian yang kosong?' : `${usable.length} rekaman masuk. Langsung isi bagian yang kosong secara berurutan?`, { key: 'slot', ms: 15000, action: { label: 'Isi', run: () => void fillFrom(usable, nextSlot()) } });
}
export const slotName = (c: Clip) => (c.mediaId === SLOT_MEDIA ? null : getMedia(c.mediaId)?.name ?? null);
