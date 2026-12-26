/** Tur virtual: beberapa foto 360 yang dihubungkan titik. Disimpan sebagai data aplikasi, terpisah dari proyek video. */
import { z } from 'zod';
import { newId } from './ops.ts';
import { wrapDeg } from './math.ts';

const num = (lo: number, hi: number) => z.number().min(lo).max(hi), Id = z.string().regex(/^[\w-]{1,64}$/);
export const TOUR_PLACES = 40, TOUR_SPOTS = 24;
export const TourLook = z.object({ yaw: num(-180, 180), pitch: num(-90, 90), fov: num(35, 110) });
export const TourSpot = z.object({
  id: Id, kind: z.enum(['go', 'info']), yaw: num(-180, 180), pitch: num(-90, 90),
  to: Id.nullable().default(null).describe('go: tempat tujuan'),
  label: z.string().max(60).default('').describe('kosong = nama tempat tujuan'),
  text: z.string().max(800).default(''),
  image: Id.nullable().default(null).describe('info: media gambar biasa'),
});
export type TourSpot = z.infer<typeof TourSpot>;
export const TourPlace = z.object({
  id: Id, mediaId: Id, t: z.number().min(0).default(0).describe('detik rekaman; 0 untuk foto'), stab: z.enum(['lock', 'follow', 'off']).default('lock'),
  name: z.string().max(80), text: z.string().max(800).default(''),
  look: TourLook.default({ yaw: 0, pitch: 0, fov: 90 }).describe('arah pandang awal'),
  spots: z.array(TourSpot).max(TOUR_SPOTS).default([]),
});
export type TourPlace = z.infer<typeof TourPlace>;
export const Tour = z.object({
  id: Id, name: z.string().min(1).max(100), text: z.string().max(800).default('').describe('kalimat pembuka'),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).default('#f2b632'),
  lang: z.enum(['id', 'en']).default('id').describe('bahasa tombol di halaman hasil'),
  sharp: z.boolean().default(false).describe('sertakan foto sampai 8K untuk layar besar'),
  /** tempat pertama selalu yang teratas */
  places: z.array(TourPlace).max(TOUR_PLACES).default([]),
  rev: z.number().int().min(0).default(0), createdAt: z.string(), updatedAt: z.string(),
});
export type Tour = z.infer<typeof Tour>;
export interface TourBrief { id: string; name: string; places: number; updatedAt: string; cover: { place: string; rev: number } | null }

/** Membuang titik yang menunjuk ke tempat yang sudah dihapus. */
export function removePlace(t: Tour, id: string): Tour {
  return { ...t, places: t.places.filter((p) => p.id !== id).map((p) => ({ ...p, spots: p.spots.filter((s) => s.to !== id) })) };
}
/** Titik ke tempat lain, sekaligus titik kembali dari sana bila belum ada. Letak titik kembali hanya dugaan: di belakang arah awalnya. */
export function linkPlaces(t: Tour, from: string, to: string, at: { yaw: number; pitch: number }, back: boolean, id = newId('titik')): Tour {
  return { ...t, places: t.places.map((p) => {
    if (p.id === from) return { ...p, spots: [...p.spots, TourSpot.parse({ id, kind: 'go', to, ...at })] };
    return p.id === to && back && p.spots.length < TOUR_SPOTS && !p.spots.some((s) => s.to === from) ? { ...p, spots: [...p.spots, TourSpot.parse({ id: newId('titik'), kind: 'go', to: from, yaw: wrapDeg(p.look.yaw + 180), pitch: -12 })] } : p;
  }) };
}
export interface TourNote { place: string | null; text: string }
/** Hal yang membuat pengunjung tersesat. */
export function tourNotes(t: Tour): TourNote[] {
  const out: TourNote[] = [], first = t.places[0], at = new Map(t.places.map((p) => [p.id, p])), seen = new Set<string>(first ? [first.id] : []), todo = first ? [first] : [];
  while (todo.length) for (const s of todo.pop()!.spots) { const p = s.to ? at.get(s.to) : undefined; if (p && !seen.has(p.id)) { seen.add(p.id); todo.push(p); } }
  t.places.forEach((p, i) => {
    const name = p.name.trim() || `Tempat ${i + 1}`;
    if (!p.name.trim()) out.push({ place: p.id, text: `Tempat ${i + 1} belum punya nama.` });
    if (t.places.length > 1 && !p.spots.some((s) => s.kind === 'go' && s.to && at.has(s.to))) out.push({ place: p.id, text: `Dari “${name}” belum ada titik ke tempat lain.` });
    else if (!seen.has(p.id)) out.push({ place: p.id, text: `“${name}” belum bisa dicapai dari tempat pertama.` });
    for (const s of p.spots) if (s.kind === 'info' && !s.label.trim() && !s.text.trim() && !s.image) out.push({ place: p.id, text: `Ada titik keterangan yang masih kosong di “${name}”.` });
  });
  return out;
}
