import type { Job } from '../../../../shared/project.ts';
import type { Tour, TourBrief, TourPlace } from '../../../../shared/tour.ts';
import { call } from '../../lib/api.ts';

const at = (id: string) => `/tours/${encodeURIComponent(id)}`;
export const tours = {
  list: () => call<TourBrief[]>('GET', '/tours'),
  add: (name: string) => call<Tour>('POST', '/tours', { name }),
  get: (id: string) => call<Tour>('GET', at(id)),
  save: (t: Tour) => call<Tour>('PUT', at(t.id), t),
  remove: (id: string) => call<unknown>('DELETE', at(id)),
  export: (id: string) => call<Job>('POST', `${at(id)}/export`),
};
/** `v` berganti bila sumber fotonya berganti, supaya gambar lama tidak dipakai lagi. */
export const photoUrl = (tour: string, p: Pick<TourPlace, 'id' | 'mediaId' | 't' | 'stab'>, small = false) => `/api${at(tour)}/photo/${encodeURIComponent(p.id)}?${new URLSearchParams({ v: `${p.mediaId} ${p.t} ${p.stab}`, ...(small && { w: 'kecil' }) })}`;
export const viewUrl = (tour: string, rev: number, place = 0) => `/api${at(tour)}/lihat/index.html?v=${rev}${place ? `#${place}` : ''}`;
/** Bingkai pratinjau tidak bisa memberi tahu sebabnya bila gagal, jadi halamannya diperiksa dulu di sini. */
export async function ready(tour: string): Promise<void> {
  const r = await fetch(viewUrl(tour, 0));
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Pratinjau tidak bisa dibuka.');
}
