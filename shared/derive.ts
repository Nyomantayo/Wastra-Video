/**
 * Media turunan: potongan rekaman yang dirender ulang menjadi file baru (gambar antara untuk gerak lambat, atau diputar mundur).
 * Klip tinggal berpindah sumber, dan semua yang tercatat menurut waktu rekaman (potongan, kamera, sensor, kurva kecepatan) dipetakan di sini,
 * jadi hasilnya bisa dikembalikan ke rekaman asli kapan saja.
 */
import { cameraAt } from './camera.ts';
import type { AudioItem, Censor, Clip, Derived, Media } from './project.ts';
import { keyVolume } from './sound.ts';
import { pointAt, sourceAt, speedAt } from './timeline.ts';

type Source = Pick<Media, 'id' | 'duration'> & Partial<Pick<Media, 'derived'>>;
export interface Remap { at: (t: number) => number; flip: boolean }

/** Cara memindahkan waktu dari rekaman `from` ke `to`; null bila keduanya bukan pasangan asal dan turunan. */
export function remap(from: Source, to: Source): Remap | null {
  const forward = to.derived?.from === from.id, d = forward ? to.derived! : from.derived?.from === to.id ? from.derived! : null;
  if (!d) return null;
  if (d.kind === 'reverse') return { at: (t) => d.end - t, flip: true };
  const shift = forward ? -d.start : d.start;
  return { at: (t) => t + shift, flip: false };
}

const tidy = (t: number) => Math.round(t * 1e6) / 1e6;
/** Titik-titik menurut waktu baru, berurutan; yang jatuh sebelum awal file diganti satu titik tepat di awal. */
function move<K extends { t: number }>(keys: readonly K[], m: Remap, first: (t: number) => Partial<K>): K[] {
  const list = keys.map((k) => ({ ...k, t: tidy(m.at(k.t)) })).sort((a, b) => a.t - b.t), inside = list.filter((k) => k.t >= 0);
  if (inside.length === list.length || !list.length) return list;
  // Kebalikan dari `at`: saat rekaman lama yang tampil di detik 0 file baru.
  const zero = m.flip ? m.at(0) : -m.at(0);
  return inside.length && inside[0]!.t < 0.03 ? inside : [{ ...list.filter((k) => k.t < 0).at(-1)!, ...first(zero), t: 0 }, ...inside];
}
const spots = (keys: Censor['keys'], m: Remap) => move(keys, m, (t) => pointAt(keys, t));
export const volumes = (keys: Clip['volumeKeys'], m: Remap) => move(keys, m, (t) => ({ v: keyVolume(keys, t) }));
/** Suara yang dipisahkan pindah bersama klipnya bila seluruhnya ada di media itu; bila tidak, ia tetap memakai rekaman lamanya. Diputar mundur, suaranya dibiarkan maju. */
export function remapSound(a: AudioItem, to: Source, m: Remap): AudioItem {
  const from = tidy(m.at(a.in)), end = m.at(sourceAt(a, a.duration));
  if (m.flip || from < -0.001 || end > to.duration + 0.02) return a;
  return { ...a, mediaId: to.id, in: Math.max(0, from), volumeKeys: volumes(a.volumeKeys, m), speedCurve: move(a.speedCurve, m, (t) => ({ speed: speedAt(a, t) })) };
}

/** Area yang berlaku pada rentang waktu rekaman: sensor dan warna sebagian. */
function area<T extends Pick<Censor, 'from' | 'to' | 'keys'>>(x: T, m: Remap): T {
  const from = x.from === null ? null : Math.max(0, tidy(m.at(x.from))), end = x.to === null ? null : Math.max(0, tidy(m.at(x.to)));
  return { ...x, ...(m.flip ? { from: end, to: from } : { from, to: end }), keys: spots(x.keys, m) };
}
export function remapClip(c: Clip, to: Source, m: Remap): Clip {
  const a = m.at(m.flip ? c.out : c.in), b = m.at(m.flip ? c.in : c.out);
  const camera = move(c.camera, m, (t) => cameraAt(c.camera, t));
  // Cara bergerak tercatat di titik awal tiap ruas; sesudah dibalik, titik awalnya adalah titik akhir yang lama.
  if (m.flip) for (const [i, k] of camera.entries()) k.ease = camera[i + 1]?.ease ?? k.ease;
  return {
    // Topengnya bernomor frame menurut rekaman lama.
    ...c, matte: null, mediaId: to.id, in: Math.max(0, tidy(a)), out: tidy(b), camera, volumeKeys: volumes(c.volumeKeys, m),
    // Rekaman mikrofon terpisah hanya cocok dengan gambar yang berjalan maju.
    audioFrom: c.audioFrom && !m.flip ? { ...c.audioFrom, offset: tidy(c.audioFrom.offset - m.at(0) * c.audioFrom.rate) } : null,
    speedCurve: move(c.speedCurve, m, (t) => ({ speed: speedAt(c, t) })),
    censors: c.censors.map((x) => area(x, m)),
    masks: c.masks.map((x) => area(x, m)),
  };
}
export const remapKeys = spots;

/** Banyaknya gambar antara yang dibutuhkan supaya bagian terlambat klip ini tetap mulus; 1 = tidak perlu. */
export function slowFactor(c: Pick<Clip, 'in' | 'out' | 'speed' | 'speedCurve'>, mediaFps: number, canvasFps: number): number {
  const slowest = c.speedCurve.length ? Math.min(speedAt(c, c.in), speedAt(c, c.out - 1e-6), ...c.speedCurve.filter((k) => k.t >= c.in && k.t <= c.out).map((k) => k.speed)) : c.speed;
  const need = canvasFps / (mediaFps * slowest);
  return need < 1.15 ? 1 : Math.min(8, Math.max(2, Math.ceil(need - 0.1)));
}
