/** Isian panduan YouTube. Disimpan per proyek di browser supaya tidak hilang saat jendelanya ditutup. */
import { create } from 'zustand';
import type { Project } from '../../../../shared/project.ts';
import { getMedia } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { ThumbDesign, type ThumbPreset } from '../../../../shared/thumb.ts';
import type { SavedFile } from '../common/api.ts';

export type Kind = Project['output'];
export type Width360 = 3840 | 5760 | 7680;
export interface Draft {
  step: number;
  width: Width360 | null;
  scale: 1 | 2 | null;
  about: string;
  title: string;
  /** judul yang ditulis otomatis; selama belum diubah, "Tulis ulang" boleh menggantinya */
  autoTitle: string;
  description: string;
  tags: string;
  /** rancangan sampul; null = belum pernah dibuka */
  design: ThumbDesign | null;
  thumb: SavedFile | null;
  jobId: string | null;
  /** isi proyek saat diekspor, untuk mengetahui apakah hasilnya masih yang terbaru */
  jobRev: number;
}
const EMPTY: Draft = { step: 0, width: null, scale: null, about: '', title: '', autoTitle: '', description: '', tags: '', design: null, thumb: null, jobId: null, jobRev: -1 };
const key = (id: string) => `editor360.youtube.${id}`;
const useDrafts = create<Record<string, Draft>>(() => ({}));

function load(id: string): Draft {
  const have = useDrafts.getState()[id];
  if (have) return have;
  let saved: Partial<Draft> = {};
  try { saved = JSON.parse(localStorage.getItem(key(id)) ?? '{}'); } catch { /* isian rusak: mulai baru */ }
  // Isian sampul dari versi sebelum ada rancangan lengkap.
  const old = saved as { thumbText?: string; thumbStyle?: ThumbPreset; thumbAt?: number | null; look?: ThumbDesign['view'] }, design = ThumbDesign.safeParse(saved.design ?? (old.thumbText || old.thumbAt != null ? { t: old.thumbAt ?? 0, title: old.thumbText ?? '', preset: old.thumbStyle ?? 'tebal', view: old.look ?? null } : null));
  return { ...EMPTY, ...saved, design: design.success ? design.data : null };
}
export function useDraft(): [Draft, (patch: Partial<Draft>) => void] {
  const id = useEditor((s) => s.project!.id), live = useDrafts((s) => s[id]);
  return [live ?? load(id), (patch) => setDraftOf(id, patch)];
}
export function setDraftOf(id: string, patch: Partial<Draft>) {
  const next = { ...load(id), ...patch };
  useDrafts.setState({ [id]: next });
  try { localStorage.setItem(key(id), JSON.stringify(next)); } catch { /* penyimpanan penuh */ }
}

/** Lebar panorama asli sebuah rekaman: .insv menyimpan dua lensa, masing-masing setengah lingkaran. */
const panorama = (mediaId: string) => { const m = getMedia(mediaId); return !m?.is360 ? 0 : m.kind === 'insv' ? m.width * 2 : m.width; };
export function best360(p: Pick<Project, 'clips'>): Width360 {
  const w = Math.max(0, ...p.clips.map((c) => panorama(c.mediaId)));
  return w >= 7000 ? 7680 : w >= 5000 ? 5760 : 3840;
}
export const has360 = (p: Pick<Project, 'clips'>) => p.clips.some((c) => getMedia(c.mediaId)?.is360);
/** Skala terbesar yang masih wajar: 4K untuk proyek Full HD, apa adanya untuk proyek yang sudah 4K. */
export const canDouble = (p: Pick<Project, 'canvas'>) => Math.max(p.canvas.width, p.canvas.height) <= 2560;
