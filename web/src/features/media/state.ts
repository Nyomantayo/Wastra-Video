/** Keadaan panel Media: pencarian, urutan, saringan, folder yang sedang dibuka, dan jendela yang sedang tampil. */
import { create } from 'zustand';
import type { Media, Project } from '../../../../shared/project.ts';
import { usesOf } from '../../../../shared/replace.ts';
import { putMedia } from '../../state/app.ts';
import { setUi, toastError } from '../../state/ui.ts';
import { mediaApi } from './api.ts';

export type Filter = 'all' | 'video' | 'pano' | 'image' | 'audio' | 'unused' | 'favorite' | 'missing';
export type Sort = 'new' | 'name' | 'long' | 'big';
export const FILTERS: Record<Filter, string> = { all: 'Semua', favorite: 'Favorit', video: 'Video', pano: '360°', image: 'Foto', audio: 'Suara', unused: 'Belum dipakai', missing: 'File hilang' };
export const SORTS: Record<Sort, string> = { new: 'Terbaru', name: 'Nama', long: 'Paling panjang', big: 'Ukuran terbesar' };
interface PanelState { q: string; filter: Filter; sort: Sort; view: 'grid' | 'list'; folder: string | null; picked: Set<string>; last: string | null }
const KEY = 'editor360.media', saved = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PanelState>; } catch { return {}; } };
export const usePanel = create<PanelState>(() => ({ q: '', filter: 'all', sort: 'new', view: 'grid', folder: null, picked: new Set(), last: null, ...saved() }));
export function setPanel(patch: Partial<PanelState>) {
  usePanel.setState(patch);
  const { sort, view } = usePanel.getState();
  try { localStorage.setItem(KEY, JSON.stringify({ sort, view })); } catch { /* penyimpanan penuh */ }
}

export type MediaDialog = { kind: 'find'; id: string | null } | { kind: 'replace'; id: string; clipId?: string } | { kind: 'source'; id: string } | { kind: 'details'; id: string } | { kind: 'move'; ids: string[] } | { kind: 'folder' } | null;
export const useMediaDialog = create<{ now: MediaDialog }>(() => ({ now: null }));
/** Lewat `dialog` di ui.ts supaya pintasan keyboard editor diam selama jendelanya terbuka. */
export const openMediaDialog = (now: MediaDialog) => { useMediaDialog.setState({ now }); setUi({ dialog: now ? 'media' : null }); };

/** Hasil baca naskah (text-to-speech) punya tempat sendiri di panel Voice over. */
const spoken = (m: Media) => !!m.transcript;
const test: Record<Filter, (m: Media, p: Project | null) => boolean> = {
  all: (m) => m.kind !== 'audio', video: (m) => m.kind === 'video', pano: (m) => m.is360, image: (m) => m.kind === 'image' && !m.is360, audio: (m) => m.kind === 'audio' && !spoken(m),
  unused: (m, p) => m.kind !== 'audio' && !!p && !usesOf(p, m.id).total, favorite: (m) => !!m.favorite, missing: (m) => !!m.missing,
};
export const fits = (m: Media, f: Filter, p: Project | null) => test[f](m, p);
const order: Record<Sort, (a: Media, b: Media) => number> = {
  new: (a, b) => b.createdAt.localeCompare(a.createdAt), name: (a, b) => a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' }), long: (a, b) => b.duration - a.duration, big: (a, b) => b.size - a.size,
};
/** Media yang tampil. Tanpa pencarian dan saringan, yang ada di dalam folder hanya terlihat setelah foldernya dibuka. */
export function visible(media: readonly Media[], s: Pick<PanelState, 'q' | 'filter' | 'sort' | 'folder'>, p: Project | null): { items: Media[]; folders: { name: string; count: number }[] } {
  const words = s.q.toLowerCase().split(/\s+/).filter(Boolean), wide = words.length > 0 || s.filter !== 'all', shown = media.filter((m) => fits(m, s.filter, p) && words.every((w) => `${m.name} ${m.folder ?? ''} ${m.camera}`.toLowerCase().includes(w)));
  const items = shown.filter((m) => wide || (s.folder ? m.folder === s.folder : !m.folder)).sort(order[s.sort]), names = new Map<string, number>();
  if (!wide && !s.folder) for (const m of shown) if (m.folder) names.set(m.folder, (names.get(m.folder) ?? 0) + 1);
  return { items, folders: [...names].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true })) };
}

export function pick(id: string, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, shown: readonly Media[]) {
  const s = usePanel.getState(), next = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? s.picked : []);
  if (e.shiftKey && s.last) {
    const [a, b] = [shown.findIndex((m) => m.id === s.last), shown.findIndex((m) => m.id === id)].sort((x, y) => x - y) as [number, number];
    for (const m of shown.slice(Math.max(0, a), b + 1)) next.add(m.id);
  } else if (next.has(id)) next.delete(id); else next.add(id);
  setPanel({ picked: next, last: id });
}
/** Media yang terkena sebuah tindakan: semua yang dipilih bila yang diklik termasuk di dalamnya. */
export const targets = (id: string): string[] => { const { picked } = usePanel.getState(); return picked.has(id) ? [...picked] : [id]; };
export const organize = (ids: string[], o: Parameters<typeof mediaApi.organize>[1]) => mediaApi.organize(ids, o).then((list) => { list.forEach(putMedia); return list; }).catch((e) => { toastError(e); return []; });
