/** Zoom masuk-keluar halus ke satu titik pada video biasa. Hasilnya keyframe kamera biasa, jadi tetap bisa disetel dengan tangan. */
import { cameraAt } from './camera.ts';
import { clamp } from './math.ts';
import { KEY_EPS } from './ops.ts';
import type { CameraKeyframe } from './project.ts';

/** Titik pada gambar: pecahan lebar dan tinggi, 0,0 = kiri atas. t = detik media sumber. */
export interface Click { t: number; x: number; y: number }
/** Diperbesar ke (x, y) sejak `from` sampai `to`; gerakannya terjadi di luar rentang itu. */
export interface ZoomSpot { from: number; to: number; x: number; y: number; fov: number }

export const ZOOM = { fov: 55, ramp: 0.7, hold: 2.4, lead: 0.15 };
/** Jeda tanpa klik yang lebih pendek dari ini tidak membuat gambar mundur dulu. */
const STAY = 2.6;

const r = (n: number) => Math.round(n * 1000) / 1000;
/** Pusat pandangan supaya (x, y) terlihat tanpa melewati tepi gambar. */
export const lookAt = (x: number, y: number, fov: number) => {
  const room = 50 - fov / 2;
  return { yaw: r(clamp((x - 0.5) * 100, -room, room)), pitch: r(clamp((0.5 - y) * 100, -room, room)) };
};

/**
 * Klik yang berdekatan waktunya menjadi satu zoom; gambar hanya bergeser bila klik berikutnya hampir keluar dari pandangan.
 * Dengan begitu mengeklik beberapa tombol berturut-turut tidak membuat gambar maju-mundur.
 */
export function spotsFromClicks(clicks: readonly Click[], duration: number, o: Partial<typeof ZOOM> = {}): ZoomSpot[] {
  const { fov, ramp, hold, lead } = { ...ZOOM, ...o }, out: ZoomSpot[] = [];
  for (const c of [...clicks].sort((a, b) => a.t - b.t)) {
    const last = out.at(-1), from = Math.max(ramp, c.t - lead), to = c.t + hold;
    if (last && from - ramp < last.to + STAY) {
      const a = lookAt(last.x, last.y, last.fov), dx = Math.abs((c.x - 0.5) * 100 - a.yaw), dy = Math.abs((0.5 - c.y) * 100 - a.pitch);
      if (dx < fov * 0.36 && dy < fov * 0.36) { last.to = Math.max(last.to, to); continue; }
      // Pindah titik: yang lama ditahan sampai sesaat sebelum klik berikutnya.
      last.to = Math.max(last.from + KEY_EPS, from - ramp);
      out.push({ from: Math.max(from, last.to + 0.3), to, x: c.x, y: c.y, fov });
      continue;
    }
    out.push({ from, to, x: c.x, y: c.y, fov });
  }
  const end = Math.max(0, duration - 0.05);
  return out.filter((s) => s.from < end).map((s) => ({ ...s, to: Math.min(s.to, end) }));
}

/**
 * Keyframe kamera sesudah zoom ditambahkan. Di luar zoom, gerakan yang sudah ada tidak berubah.
 * `start`/`end` = batas klip pada media sumber.
 */
export function zoomKeys(camera: readonly CameraKeyframe[], spots: readonly ZoomSpot[], start: number, end: number, ramp = ZOOM.ramp): CameraKeyframe[] {
  let keys = [...camera];
  const list = [...spots].filter((s) => s.to > start && s.from < end).sort((a, b) => a.from - b.from);
  for (let i = 0; i < list.length;) {
    // Zoom yang bersambung dikerjakan sebagai satu rangkaian supaya gambar tidak mundur di antaranya.
    let j = i;
    while (j + 1 < list.length && list[j + 1]!.from - list[j]!.to < 2 * ramp) j++;
    const chain = list.slice(i, j + 1), a = Math.max(start, chain[0]!.from - ramp), b = Math.min(end, chain.at(-1)!.to + ramp), old = keys;
    const at = (t: number, ease: CameraKeyframe['ease']): CameraKeyframe => ({ ...cameraAt(old, t), t: r(t), ease });
    const inside = chain.flatMap((s): CameraKeyframe[] => {
      const from = Math.max(s.from, a + KEY_EPS), to = Math.max(from + KEY_EPS, Math.min(s.to, end)), view = { ...lookAt(s.x, s.y, s.fov), roll: 0, fov: s.fov, lens: 0 };
      return [{ ...view, t: r(from), ease: 'linear' }, { ...view, t: r(to), ease: 'ease' }];
    });
    const after = old.filter((k) => k.t > b + KEY_EPS), before = old.filter((k) => k.t < a - KEY_EPS);
    // Bagian sebelum zoom pertama tetap diam: tanpa titik ini gambar sudah mulai bergerak sejak awal klip.
    keys = [...before, at(a, 'ease'), ...inside.filter((k) => k.t > a + KEY_EPS / 2), ...(b - inside.at(-1)!.t > KEY_EPS ? [at(b, old.findLast((k) => k.t <= b)?.ease ?? 'smooth')] : []), ...after];
    i = j + 1;
  }
  return keys;
}
