/** Gerakan kamera siap pakai: menghasilkan keyframe biasa, jadi tetap bisa diubah satu per satu. */
import { cameraAt, type CameraState } from './camera.ts';
import type { CameraKeyframe, Clip, OverlayKey } from './project.ts';
import { clipDuration, type Pose } from './timeline.ts';

type Ease = CameraKeyframe['ease'];
type Step = [at: number, change: Partial<CameraState>, ease?: Ease];
interface Move { label: string; hint: string; steps: (v: CameraState, seconds: number) => Step[] }

const PLANET = { pitch: -90, fov: 290, lens: 1, roll: 0 };
/** Bagian klip (0..1) untuk gerakan selama `s` detik, paling banyak 60% klip. */
const part = (s: number, seconds: number) => Math.min(0.6, s / Math.max(0.1, seconds));

export const MOVES: Record<string, Move> = {
  diam: { label: 'Diam', hint: 'Satu arah pandang dari awal sampai akhir', steps: () => [[0, {}]] },
  'planet-masuk': { label: 'Planet masuk', hint: 'Mulai dari planet kecil lalu turun ke pandangan biasa. Pas untuk pembuka', steps: (v, s) => [[0, { ...PLANET, yaw: v.yaw - 120 }, 'ease'], [part(3, s), {}]] },
  'planet-keluar': { label: 'Planet keluar', hint: 'Naik menjadi planet kecil. Pas untuk penutup', steps: (v, s) => [[1 - part(3, s), {}, 'ease'], [1, { ...PLANET, yaw: v.yaw + 120 }]] },
  'geser-pelan': { label: 'Geser pelan', hint: 'Pandangan bergeser sedikit supaya tidak terasa diam', steps: (v) => [[0, { yaw: v.yaw - 18 }, 'linear'], [1, { yaw: v.yaw + 18 }]] },
  'putar-penuh': { label: 'Putar 360', hint: 'Melihat sekeliling satu putaran penuh', steps: (v) => [[0, {}, 'linear'], [1, { yaw: v.yaw + 360 }]] },
  mendekat: { label: 'Mendekat', hint: 'Zoom masuk pelan ke tengah', steps: (v) => [[0, {}, 'linear'], [1, { fov: v.fov * 0.68 }]] },
  menjauh: { label: 'Menjauh', hint: 'Zoom keluar pelan, memperlihatkan suasana', steps: (v) => [[0, { fov: v.fov * 0.68 }, 'linear'], [1, {}]] },
  menoleh: { label: 'Menoleh ke belakang', hint: 'Putar cepat ke arah sebaliknya di tengah klip', steps: (v, s) => [[0, {}, 'hold'], [0.5 - part(0.6, s) / 2, {}, 'ease'], [0.5 + part(0.6, s) / 2, { yaw: v.yaw + 180 }], [1, { yaw: v.yaw + 180 }]] },
  jungkir: { label: 'Putar gulung', hint: 'Gambar berguling satu putaran di tengah klip', steps: (v, s) => [[0, {}, 'hold'], [0.5 - part(1.4, s) / 2, {}, 'ease'], [0.5 + part(1.4, s) / 2, { roll: v.roll + 360 }], [1, { roll: v.roll + 360 }]] },
};

/** Untuk foto dan video biasa: bagian yang terlihat membesar atau bergeser pelan, supaya gambar diam pun terasa hidup. */
export const FLAT_MOVES: Record<string, Move> = {
  diam: { label: 'Diam', hint: 'Zoom dan letak yang sama dari awal sampai akhir', steps: () => [[0, {}]] },
  mendekat: { label: 'Mendekat', hint: 'Membesar pelan ke bagian yang dipilih', steps: (v) => [[0, { yaw: 0, pitch: 0, fov: 100 }, 'linear'], [1, { fov: Math.min(v.fov, 78) }]] },
  menjauh: { label: 'Menjauh', hint: 'Mulai dari dekat, lalu memperlihatkan seluruh gambar', steps: (v) => [[0, { fov: Math.min(v.fov, 78) }, 'linear'], [1, { yaw: 0, pitch: 0, fov: 100 }]] },
  'geser-kiri': { label: 'Ke kiri', hint: 'Pandangan bergeser dari kanan ke kiri', steps: (v) => [[0, { yaw: 50, fov: Math.min(v.fov, 80) }, 'linear'], [1, { yaw: -50, fov: Math.min(v.fov, 80) }]] },
  'geser-kanan': { label: 'Ke kanan', hint: 'Pandangan bergeser dari kiri ke kanan', steps: (v) => [[0, { yaw: -50, fov: Math.min(v.fov, 80) }, 'linear'], [1, { yaw: 50, fov: Math.min(v.fov, 80) }]] },
  'geser-atas': { label: 'Ke atas', hint: 'Pandangan naik dari bawah ke atas', steps: (v) => [[0, { pitch: -50, fov: Math.min(v.fov, 80) }, 'linear'], [1, { pitch: 50, fov: Math.min(v.fov, 80) }]] },
};

/** Gerakan siap pakai untuk teks, gambar, dan video kecil. `p` = letak sekarang, `s` = lama tampil (detik). */
export const OVERLAY_MOVES: Record<string, { label: string; hint: string; keys: (p: Pose, s: number) => (Partial<Pose> & { t: number; ease?: Ease })[] }> = {
  membesar: { label: 'Membesar', hint: 'Membesar pelan selama tampil', keys: (p, s) => [{ t: 0, ease: 'linear' }, { t: s, scale: p.scale * 1.25 }] },
  lewat: { label: 'Lewat', hint: 'Menyeberang dari kiri ke kanan layar', keys: (_p, s) => [{ t: 0, x: -0.3, ease: 'linear' }, { t: s, x: 1.3 }] },
  naik: { label: 'Naik terus', hint: 'Bergerak dari bawah ke atas, seperti daftar nama di akhir film', keys: (_p, s) => [{ t: 0, y: 1.3, ease: 'linear' }, { t: s, y: -0.3 }] },
  berdenyut: { label: 'Berdenyut', hint: 'Membesar dan mengecil berulang, untuk ajakan subscribe', keys: (p, s) => Array.from({ length: Math.min(60, Math.max(2, Math.round(s / 0.4))) + 1 }, (_, i) => ({ t: i * 0.4, scale: p.scale * (i % 2 ? 1.12 : 1) })).filter((k) => k.t <= s) },
  melayang: { label: 'Melayang', hint: 'Naik turun pelan', keys: (p, s) => Array.from({ length: Math.min(60, Math.max(2, Math.round(s))) + 1 }, (_, i) => ({ t: i, y: p.y + (i % 2 ? -0.025 : 0.01) })).filter((k) => k.t <= s) },
  berayun: { label: 'Berayun', hint: 'Miring ke kiri dan kanan bergantian', keys: (p, s) => Array.from({ length: Math.min(60, Math.max(2, Math.round(s / 0.6))) + 1 }, (_, i) => ({ t: i * 0.6, rotation: p.rotation + (i % 2 ? 5 : -5) })).filter((k) => k.t <= s) },
};
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
export const overlayMove = (name: string, pose: Pose, seconds: number): OverlayKey[] => {
  const move = OVERLAY_MOVES[name];
  if (!move) throw new Error(`Gerakan "${name}" tidak ada. Pilihan: ${Object.keys(OVERLAY_MOVES).join(', ')}`);
  return move.keys(pose, seconds).map(({ t, ease = 'smooth', ...k }) => { const v = { ...pose, ...k }; return { t: r4(t), x: r4(v.x), y: r4(v.y), scale: r4(v.scale), rotation: r4(v.rotation), opacity: v.opacity, ease }; });
};

/** Keyframe untuk seluruh klip. Titik acuannya pandangan `view`, atau pandangan klip sekarang. `list` = FLAT_MOVES untuk media biasa. */
export function cameraMove(name: string, clip: Pick<Clip, 'in' | 'out' | 'camera' | 'speed' | 'speedCurve'>, view: CameraState = cameraAt(clip.camera, clip.in), list = MOVES): CameraKeyframe[] {
  const move = list[name];
  if (!move) throw new Error(`Gerakan "${name}" tidak ada. Pilihan: ${Object.keys(list).join(', ')}`);
  const length = clip.out - clip.in;
  // Lama gerakan dihitung dalam detik tontonan, jadi klip yang dipercepat tidak membuat pembukanya terburu-buru.
  return move.steps(view, clipDuration(clip)).map(([at, change, ease = 'smooth']) => ({ ...view, ...change, t: clip.in + at * length, ease }));
}
