/**
 * Mengganti rekaman di balik klip, video kecil, gambar, atau suara. Potongan, warna, efek, dan teksnya tetap;
 * hanya bagian rekaman yang dipakai yang digeser atau dipendekkan bila rekaman barunya lebih pendek.
 */
import { remapClip, remapKeys, remapSound, volumes, type Remap } from './derive.ts';
import { mediaOf, type AudioItem, type Background, type Clip, type Media, type Overlay, type Project } from './project.ts';
import { clipDuration, layoutClips, sourceAt, toTimelineTime } from './timeline.ts';

type Source = Pick<Media, 'id' | 'kind' | 'duration' | 'is360'> & Partial<Pick<Media, 'hasAudio' | 'audioTracks'>>;
export interface Fit { from: number; to: number; /** geseran waktu rekaman, detik */ shift: number }
const tidy = (t: number) => Math.round(t * 1e6) / 1e6;

/** Bagian rekaman baru yang dipakai: detik yang sama bila ada, digeser lebih awal bila rekamannya lebih pendek, dan dipendekkan hanya bila tidak muat. */
export function fitRange(from: number, to: number, duration: number): Fit {
  if (!(duration > 0) || to <= duration + 0.02) return { from, to: duration > 0 ? Math.min(to, duration) : to, shift: 0 };
  const start = Math.max(0, tidy(duration - (to - from)));
  return { from: start, to: tidy(Math.min(duration, start + to - from)), shift: tidy(start - from) };
}

export interface Swap { clip: Clip; /** detik video yang hilang karena rekaman barunya lebih pendek */ lost: number; /** bagian rekaman yang dipakai bergeser sekian detik */ shift: number; map: Remap; /** pengaturan yang tidak bisa ikut, untuk diberitahukan ke pemakai */ dropped: ('kamera' | 'sensor' | 'warna sebagian' | 'mikrofon' | 'latar')[] }
/** `at` = mulai dari detik itu di rekaman baru; tanpa itu detik yang sama dengan sebelumnya. */
export function swapClip(c: Clip, from: Source, to: Source, at?: number): Swap {
  // Gambar tidak punya kecepatan: panjangnya di timeline tetap, jadi waktunya dihitung dari situ.
  if (to.kind === 'image' && (c.speed !== 1 || c.speedCurve.length)) {
    const placed = layoutClips([c])[0]!, flat: Remap = { at: (t) => tidy(c.in + toTimelineTime(placed, t) - placed.start), flip: false };
    c = { ...remapClip(c, from, flat), matte: c.matte, in: c.in, out: tidy(c.in + clipDuration(c)), speed: 1, speedCurve: [] };
  }
  const length = to.kind === 'image' ? 0 : to.duration, base = at ?? c.in, fit = fitRange(base, base + c.out - c.in, length), shift = tidy(fit.from - c.in), map: Remap = { at: (t) => t + shift, flip: false };
  const next: Clip = { ...remapClip(c, to, map), in: fit.from, out: fit.to }, dropped: Swap['dropped'] = [];
  // Arah pandang 360 dalam derajat, zoom video biasa dalam persen gambar: angkanya tidak bisa dipakai silang.
  if (from.is360 !== to.is360) {
    if (next.camera.length) dropped.push('kamera');
    if (next.censors.length) dropped.push('sensor');
    if (next.masks.some((m) => m.shape !== 'all')) dropped.push('warna sebagian');
    Object.assign(next, { camera: [], censors: [], masks: next.masks.filter((m) => m.shape === 'all'), turnFront: false, take: null });
  }
  // Topeng penghapus latar dihitung dari gambar rekaman yang lama.
  if (c.matte) { next.matte = null; dropped.push('latar'); }
  // Mikrofon terpisah dicocokkan dengan rekaman yang lama.
  if (next.audioFrom) { next.audioFrom = null; dropped.push('mikrofon'); }
  if (next.audioMix.length > (to.audioTracks?.length ?? 1)) next.audioMix = [];
  return { clip: next, lost: Math.max(0, tidy(clipDuration(c) - clipDuration(next))), shift, map, dropped };
}

function swapSound(a: AudioItem, to: Source): AudioItem {
  // Suara yang diulang memang boleh lebih panjang dari filenya.
  if (a.loop) return { ...a, mediaId: to.id, in: a.in < to.duration - 0.1 ? a.in : 0, volumeKeys: a.volumeKeys };
  const fit = fitRange(a.in, sourceAt(a, a.duration), to.duration), map: Remap = { at: (t) => t + fit.shift, flip: false }, moved = { ...a, volumeKeys: volumes(a.volumeKeys, map), speedCurve: a.speedCurve.map((k) => ({ ...k, t: Math.max(0, tidy(k.t + fit.shift)) })) };
  return { ...moved, mediaId: to.id, in: fit.from, duration: Math.max(0.05, Math.min(a.duration, clipDuration({ in: fit.from, out: fit.to, speed: moved.speed, speedCurve: moved.speedCurve }))), ...((a.audioMix.length > (to.audioTracks?.length ?? 1)) && { audioMix: [] }) };
}
function swapOverlay(o: Overlay, from: Source, to: Source): Overlay {
  if (o.type === 'image') return { ...o, mediaId: to.id };
  if (o.type !== 'video') return o;
  const fit = fitRange(o.in, o.in + o.duration * o.speed, to.duration);
  return { ...o, matte: null, mediaId: to.id, in: fit.from, duration: Math.max(0.1, (fit.to - fit.from) / o.speed), volumeKeys: volumes(o.volumeKeys, { at: (t) => t + fit.shift, flip: false }), camera: from.is360 === to.is360 ? o.camera.map((k) => ({ ...k, t: Math.max(0, tidy(k.t + fit.shift)) })) : [], ...((o.audioMix.length > (to.audioTracks?.length ?? 1)) && { audioMix: [] }) };
}

/** Ganti rekaman satu klip, beserta suaranya yang sudah dipisahkan dan lapisan yang menempel padanya. */
export function replaceClip(p: Project, index: number, from: Source, to: Source, at?: number): Swap {
  const old = p.clips[index]!, swap = swapClip(old, from, to, at);
  p.clips[index] = swap.clip;
  if (to.hasAudio !== false) p.audio = p.audio.map((a) => (a.clipId === old.id && a.mediaId === old.mediaId ? remapSound(a, to, swap.map) : a));
  for (const x of p.overlays) if (x.anchor?.clipId === old.id) x.anchor = from.is360 === to.is360 ? { ...x.anchor, keys: remapKeys(x.anchor.keys, swap.map) } : null;
  return swap;
}

/** Alasan sebuah media tidak bisa menggantikan media lain; null = bisa. */
export function cantReplace(p: Project, from: Source, to: Source): string | null {
  const usage = usesOf(p, from.id);
  if (from.id === to.id) return 'Rekaman itu sudah dipakai.';
  if (to.kind === 'audio' && (usage.clips || usage.overlays || usage.background)) return 'Penggantinya hanya berisi suara, sedangkan yang diganti tampil sebagai gambar. Pilih video atau foto.';
  if (from.kind === 'audio' && to.hasAudio === false) return 'Rekaman pengganti tidak punya suara. Pilih file lain.';
  if (p.overlays.some((o) => o.type === 'image' && o.mediaId === from.id) && to.kind !== 'image') return 'Gambar yang ditempel di atas video hanya bisa diganti dengan gambar lain.';
  if (p.overlays.some((o) => o.type === 'video' && o.mediaId === from.id) && (to.kind === 'image' || to.kind === 'audio')) return 'Video kecil hanya bisa diganti dengan video lain.';
  if (usage.background && to.kind !== 'image') return 'Gambar latar hanya bisa diganti dengan gambar lain.';
  return null;
}
/** Ganti semua pemakaian satu media di proyek. */
export function replaceMedia(p: Project, from: Source, to: Source): { swaps: Swap[] } {
  const swaps: Swap[] = [], sound = to.hasAudio !== false && to.kind !== 'image';
  p.clips.forEach((c, i) => { if (c.mediaId === from.id) swaps.push(replaceClip(p, i, from, to)); });
  p.clips = p.clips.map((c) => (c.audioFrom?.mediaId === from.id && sound ? { ...c, audioFrom: { ...c.audioFrom, mediaId: to.id } } : c));
  p.overlays = p.overlays.map((o) => (mediaOf(o) === from.id ? swapOverlay(o, from, to) : o));
  if (sound) p.audio = p.audio.map((a) => (a.mediaId === from.id ? swapSound(a, to) : a));
  const back = <T extends Background | null>(b: T): T => (b?.type === 'image' && b.mediaId === from.id ? { ...b, mediaId: to.id } : b);
  p.canvas.background = back(p.canvas.background);
  p.clips = p.clips.map((c) => (c.matte?.background ? { ...c, matte: { ...c.matte, background: back(c.matte.background) } } : c));
  return { swaps };
}

/** Gambar yang dipakai sebagai latar kanvas, atau latar baru di belakang orang. */
const backImages = (p: Project): string[] => [p.canvas.background, ...p.clips.map((c) => c.matte?.background)].flatMap((b) => (b?.type === 'image' ? [b.mediaId] : []));

export interface Uses { clips: number; overlays: number; audio: number; background: boolean; total: number }
/** Berapa kali sebuah media dipakai di proyek ini. */
export function usesOf(p: Project, id: string): Uses {
  const clips = p.clips.filter((c) => c.mediaId === id).length, overlays = p.overlays.filter((o) => mediaOf(o) === id).length, audio = p.audio.filter((a) => a.mediaId === id).length + p.clips.filter((c) => c.audioFrom?.mediaId === id).length, background = backImages(p).includes(id);
  return { clips, overlays, audio, background, total: clips + overlays + audio + (background ? 1 : 0) };
}
/** Semua media yang dipakai proyek. */
export const mediaIds = (p: Project): string[] => [...new Set([...p.clips.flatMap((c) => [c.mediaId, ...(c.audioFrom ? [c.audioFrom.mediaId] : [])]), ...p.overlays.flatMap((o) => mediaOf(o) ?? []), ...p.audio.map((a) => a.mediaId), ...backImages(p)])];
