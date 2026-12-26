/** Template judul di editor: daftar bawaan dan buatan sendiri, memasang, dan menyimpan. */
import { create } from 'zustand';
import { groupSpan } from '../../../../shared/groups.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import type { Overlay } from '../../../../shared/project.ts';
import { builtinTemplates, placeTemplate, type Template, type TemplateCategory } from '../../../../shared/templates.ts';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { ApiError } from '../../lib/api.ts';
import { commit, selectMany, useEditor } from '../../state/editor.ts';
import { setUi, toast, toastError } from '../../state/ui.ts';
import { miniature } from './miniature.ts';

export const useTemplates = create<{ mine: Template[] | null }>(() => ({ mine: null }));
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/templates${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }).catch(() => { throw new ApiError('Server editor tidak bisa dihubungi. Pastikan aplikasinya masih berjalan.', 0); });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(data?.error ?? `Permintaan gagal (${r.status})`, r.status);
  return data as T;
}
export const loadTemplates = () => call<{ mine: Template[] }>('GET', '').then(({ mine }) => useTemplates.setState({ mine }), toastError);
export const allTemplates = (mine: readonly Template[] | null): { t: Template; own: boolean }[] => [...(mine ?? []).map((t) => ({ t, own: true })), ...builtinTemplates().map((t) => ({ t, own: false }))];

/** Pasang template di playhead; isinya langsung terpilih sebagai satu grup. */
export function addTemplate(t: Template): void {
  const p = useEditor.getState().project;
  if (!p) return;
  // Bilah kemajuan mengikuti seluruh video, jadi dipasang dari awal sampai akhir.
  const total = projectDuration(p), whole = t.items.every((o) => o.type === 'shape' && o.shape === 'progress' && o.of === 'project'), long = Math.min(t.duration, total > 0.5 ? total : 60);
  const start = whole || total <= 0.5 ? 0 : Math.max(0, Math.min(player.time, total - Math.min(long, 2))), seconds = whole ? Math.max(1, total) : total > 0.5 ? Math.min(t.duration, total - start) : t.duration;
  const items = placeTemplate(t, p.canvas, start, seconds);
  if (items.length === 1) { items[0]!.group = null; items[0]!.groupName = ''; }
  if (!commit(items.map((overlay): OpInput => ({ op: 'overlay.add', overlay })))) return;
  const main = items.find((o) => o.type === 'text') ?? items[0]!;
  selectMany(items.map((o) => ({ kind: 'overlay', id: o.id })), { kind: 'overlay', id: main.id });
  // Diputar sekali sampai semua bagiannya muncul, lalu berhenti di sana: animasinya terlihat dan isinya siap diedit.
  const settled = Math.max(...items.map((o) => o.start + Math.min(o.duration, Math.max(o.animIn === 'none' ? 0 : o.animInTime, o.type === 'text' && o.letters.in !== 'none' ? o.letters.inTime : 0)))) + 0.15;
  player.pause(); player.seek(start); player.play(Math.min(settled, start + seconds * 0.8, player.duration));
  if (main.type === 'text') setUi((u) => ({ focusText: u.focusText + 1 }));
}
export async function saveTemplate(items: readonly Overlay[], name: string, category: TemplateCategory): Promise<void> {
  const p = useEditor.getState().project!, { width, height } = p.canvas, span = groupSpan(items), S = Math.min(width, height), W = 640, H = (W * height) / width;
  const area = miniature(items, W, H, (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d')!; }).area;
  // Titik jangkar = sisi layar yang paling dekat, supaya judul pojok tetap di pojoknya pada video dengan bentuk lain.
  const near = (a: number, size: number) => { const mid = a + size / 2; return Math.abs(mid - 0.5) < 0.12 || size > 0.7 ? 0.5 : mid < 0.5 ? a : a + size; };
  const t = {
    name, category, duration: span.duration, canvas: { width, height }, anchor: { x: near(area.x, area.width), y: near(area.y, area.height) }, width: Math.max(0.05, (area.width * width) / S),
    items: items.map((o, i) => ({ ...o, id: `i${i}`, start: Math.round((o.start - span.start) * 1e4) / 1e4, group: null, groupName: '', anchor: null, lane: 0 })),
  };
  await call('POST', '', t);
  await loadTemplates();
  toast(`“${name}” tersimpan. Ada di panel Teks, bagian Template.`, { tone: 'success' });
}
export async function removeTemplate(t: Template): Promise<void> {
  try {
    await call('DELETE', `/${t.id}`);
    await loadTemplates();
    toast(`“${t.name}” dihapus dari daftar template.`, { action: { label: 'Kembalikan', run: () => void call('POST', '', t).then(loadTemplates, toastError) } });
  } catch (e) { toastError(e); }
}
