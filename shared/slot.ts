/**
 * Bagian kosong pada proyek dari template: klip biasa yang memakai satu gambar pengganti, jadi timeline, teks, dan preview bekerja
 * seperti biasa. Hasil ekspor tidak pernah memuat gambar pengganti itu: bagian yang belum diisi dilewati bersama teks di atasnya.
 */
import { applyOps, type OpInput } from './ops.ts';
import type { Clip, Media, Project, TrackId } from './project.ts';
import { clipDuration, layoutClips } from './timeline.ts';

/** Id tetap gambar pengganti; berkasnya dibuat server saat pertama kali dibutuhkan. */
export const SLOT_MEDIA = 'med_kosong';
export const isEmptySlot = (c: Pick<Clip, 'mediaId'>) => c.mediaId === SLOT_MEDIA;
export const emptySlots = (p: Pick<Project, 'clips'>) => p.clips.filter(isEmptySlot);
/** Media yang boleh ditawarkan ke pemakai. */
export const shown = <T extends Pick<Media, 'id' | 'hidden'>>(list: readonly T[]) => list.filter((m) => !m.hidden && m.id !== SLOT_MEDIA);

export interface Skipped {
  project: Project;
  /** bagian kosong yang dilewati */
  skipped: Clip[];
  /** waktu pada proyek yang dilihat pemakai -> waktu pada video hasilnya */
  at: (t: number) => number;
}
/** Proyek seperti yang akan diekspor. Tanpa bagian kosong, proyeknya dikembalikan apa adanya. */
export function withoutEmpty(p: Project, media: (id: string) => Media | undefined): Skipped {
  const skipped = emptySlots(p);
  if (!skipped.length) return { project: p, skipped, at: (t) => t };
  // Trek terkunci hanya melindungi dari suntingan pemakai; di sini yang berubah hanya salinan untuk ekspor.
  const open = Object.fromEntries(Object.entries(p.tracks).map(([k, v]) => [k, { ...v, locked: false }])) as Partial<Record<TrackId, NonNullable<Project['tracks'][TrackId]>>>;
  const next = applyOps({ ...p, tracks: open }, skipped.map((c): OpInput => ({ op: 'clip.remove', id: c.id, ripple: true })), media);
  if (!next.clips.length) return { project: { ...next, overlays: [], tracks: p.tracks }, skipped, at: () => 0 };
  const from = layoutClips(p.clips), to = layoutClips(next.clips), now = new Map(to.map((x) => [x.clip.id, x])), end = to.at(-1)!.end;
  const at = (t: number) => {
    const c = from.findLast((x) => x.start <= t + 1e-9) ?? from[0]!, own = now.get(c.clip.id);
    if (own) return Math.min(end, own.start + Math.max(0, t - c.start));
    const later = from.slice(c.index).map((x) => now.get(x.clip.id)).find(Boolean);
    return later ? later.start : end;
  };
  return { project: { ...next, tracks: p.tracks }, skipped, at };
}

/** Rekaman dimasukkan ke bagian kosong menurut urutannya. `extra` = rekaman yang tidak kebagian tempat. */
export function fillSlots(p: Pick<Project, 'clips'>, media: readonly Media[], from?: string): { ops: OpInput[]; extra: Media[]; ids: string[] } {
  const empty = emptySlots(p), first = Math.max(0, from ? empty.findIndex((c) => c.id === from) : 0), free = [...empty.slice(first), ...empty.slice(0, first)], usable = media.filter((m) => m.kind !== 'audio');
  const pairs = usable.slice(0, free.length).map((m, i) => [free[i]!, m] as const);
  return { ops: pairs.map(([c, m]) => ({ op: 'clip.replace', id: c.id, mediaId: m.id, ripple: true })), extra: usable.slice(free.length), ids: pairs.map(([c]) => c.id) };
}
/** Bagian klip yang dipakai menjadi tempat kosong lagi, dengan panjang yang sama di timeline. */
export const emptied = (c: Clip, hint = c.slot?.hint ?? ''): Clip => {
  const seconds = Math.round(Math.max(0.5, clipDuration(c)) * 1000) / 1000;
  return { ...c, mediaId: SLOT_MEDIA, slot: { hint, seconds: Math.min(600, seconds) }, in: 0, out: seconds, speed: 1, speedCurve: [], camera: [], censors: [], masks: [], audioFrom: null, audioMix: [], volumeKeys: [], take: null, turnFront: false, audioCut: 0 };
};
