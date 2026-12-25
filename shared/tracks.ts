/** Kontrol trek (bisukan, solo, sembunyikan, kunci) dan urutan lapisan. Dipakai preview, ekspor, dan operasi edit. */
import type { Overlay, Project, Track, TrackId } from './project.ts';

export const TRACK_LABEL: Record<TrackId, string> = { overlay: 'Teks & gambar', caption: 'Teks otomatis', video: 'Video', clip: 'Suara video', voice: 'Voice over', sfx: 'Efek suara', music: 'Musik' };
const OPEN: Track = { muted: false, solo: false, hidden: false, locked: false };
export const trackOf = (p: Pick<Project, 'tracks'>, id: TrackId): Track => p.tracks[id] ?? OPEN;

/** Pengali suara sebuah trek: 0 = tidak terdengar. Bila ada trek yang di-solo, hanya trek solo yang berbunyi. */
export function trackGain(p: Pick<Project, 'tracks'>, id: TrackId): 0 | 1 {
  const t = trackOf(p, id), solo = Object.values(p.tracks).some((x) => x?.solo);
  return t.muted || (solo && !t.solo) ? 0 : 1;
}

/**
 * Proyek seperti yang benar-benar terlihat dan terdengar. Preview (Player.setProject) dan ekspor (server/render.ts)
 * sama-sama melewatinya sekali di awal, jadi mesin gambar dan suara tidak perlu tahu soal trek.
 * Gambar trek video yang disembunyikan ditandai lewat videoHidden(), karena letak klipnya tetap dibutuhkan.
 */
export function onAir(p: Project): Project {
  if (!Object.values(p.tracks).some((t) => t && (t.muted || t.solo || t.hidden))) return p;
  return {
    ...p,
    clips: trackGain(p, 'video') ? p.clips : p.clips.map((c) => ({ ...c, volume: 0 })),
    // Trek teks & gambar yang disembunyikan dianggap tidak ada, termasuk suara video kecilnya.
    overlays: trackOf(p, 'overlay').hidden ? [] : trackGain(p, 'overlay') ? p.overlays : p.overlays.map((o) => (o.type === 'video' ? { ...o, volume: 0 } : o)),
    // Suara yang dibisukan dilepas seluruhnya, supaya voice over yang bisu juga tidak mengecilkan musik.
    audio: p.audio.filter((a) => trackGain(p, a.kind)),
  };
}
export const videoHidden = (p: Pick<Project, 'tracks'>) => trackOf(p, 'video').hidden;

const overlaps = (a: Overlay, b: Overlay) => a.start < b.start + b.duration - 0.001 && b.start < a.start + a.duration - 0.001;
/**
 * Lajur tiap overlay, 0 = paling bawah. Urutan gambar adalah urutan array; lajur diturunkan darinya sehingga yang tampil
 * lebih atas di timeline selalu menutupi yang di bawahnya. `lane` milik overlay hanya lajur yang diinginkan pemakai.
 */
export function overlayLanes(list: readonly Overlay[]): Map<string, number> {
  const lane = new Map<string, number>(), done: Overlay[] = [];
  for (const o of list) {
    let n = o.lane;
    for (const d of done) if (overlaps(o, d)) n = Math.max(n, lane.get(d.id)! + 1);
    lane.set(o.id, n);
    done.push(o);
  }
  // Lajur yang kosong dilewati.
  const used = [...new Set(lane.values())].sort((a, b) => a - b), rank = new Map(used.map((v, i) => [v, i]));
  for (const [id, n] of lane) lane.set(id, rank.get(n)!);
  return lane;
}
export type OrderTo = 'front' | 'back' | 'up' | 'down';
/** Urutan baru setelah satu overlay dipindah ke lajur tertentu, atau naik/turun satu tingkat terhadap yang bertumpuk dengannya. */
export function reorderOverlays(list: readonly Overlay[], id: string, to: OrderTo | number): Overlay[] {
  const now = overlayLanes(list), own = list.find((o) => o.id === id)!, others = list.filter((o) => o !== own), lanes = overlayLanes(others), top = Math.max(-1, ...lanes.values());
  const at = now.get(id)!, near = others.filter((o) => overlaps(o, own)), index = (o: Overlay) => list.indexOf(o), mine = index(own);
  /** place: lajur tujuan; after = di atas semua isi lajur itu, bukan di bawahnya */
  let place: number, after = true;
  if (to === 'front') place = Math.max(0, top);
  else if (to === 'back') { place = 0; after = false; }
  else if (to === 'up') {
    const above = near.filter((o) => index(o) > mine).sort((a, b) => index(a) - index(b))[0];
    if (!above && at >= Math.max(...now.values())) return [...list];
    place = above ? lanes.get(above.id)! : at + 1;
  } else if (to === 'down') {
    const below = near.filter((o) => index(o) < mine).sort((a, b) => index(b) - index(a))[0];
    if (!below && at <= 0) return [...list];
    place = below ? lanes.get(below.id)! : at - 1;
    after = !below;
  } else place = to;
  // Lajur -1 = di bawah semuanya: yang lain naik satu.
  const lift = place < 0 ? 1 : 0, target = Math.max(0, place), key = (o: Overlay) => (o === own ? target + (after ? 0.5 : -0.5) : lanes.get(o.id)! + lift);
  const sorted = [...others, own].map((o) => ({ ...o, lane: o === own ? target : lanes.get(o.id)! + lift, k: key(o) })).sort((a, b) => a.k - b.k).map(({ k: _, ...o }) => o as Overlay);
  const shown = overlayLanes(sorted);
  return sorted.map((o) => ({ ...o, lane: shown.get(o.id)! }));
}
