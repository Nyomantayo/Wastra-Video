/** Kurva kecepatan siap pakai; dipakai panel Kecepatan dan AI agent. */
import type { Clip, SpeedKey } from './project.ts';

/** Titik kurva: [bagian klip 0..1, kecepatan]. */
export type SpeedPoint = readonly [at: number, speed: number];
export interface SpeedPreset { label: string; tip: string; points: readonly SpeedPoint[] }
export const SPEED_PRESETS = {
  montage: { label: 'Montage', tip: 'Cepat dan pelan bergantian mengikuti irama', points: [[0, 1], [0.12, 1], [0.22, 5], [0.38, 5], [0.48, 0.6], [0.6, 0.6], [0.7, 5], [0.86, 5], [1, 1]] },
  hero: { label: 'Hero', tip: 'Melesat, melambat di momen utama, lalu melesat lagi', points: [[0, 4], [0.28, 4], [0.42, 0.4], [0.62, 0.4], [0.76, 4], [1, 4]] },
  bullet: { label: 'Peluru', tip: 'Tiba-tiba sangat lambat di tengah, seperti menghindari peluru', points: [[0, 1.5], [0.36, 3], [0.43, 0.25], [0.6, 0.25], [0.67, 3], [1, 1.5]] },
  jump: { label: 'Lompat', tip: 'Bagian membosankan di tengah dilewati cepat', points: [[0, 1], [0.22, 1], [0.32, 8], [0.68, 8], [0.78, 1], [1, 1]] },
  flashIn: { label: 'Kilat masuk', tip: 'Melesat di awal, lalu melambat. Cocok sesudah perpindahan', points: [[0, 6], [0.3, 5], [0.55, 0.7], [1, 0.7]] },
  flashOut: { label: 'Kilat keluar', tip: 'Tenang di awal, lalu melesat. Cocok sebelum perpindahan', points: [[0, 0.7], [0.45, 0.7], [0.7, 5], [1, 6]] },
  slowMid: { label: 'Pelan di tengah', tip: 'Momen penting di tengah klip diperlambat', points: [[0, 1], [0.3, 1], [0.42, 0.35], [0.58, 0.35], [0.7, 1], [1, 1]] },
  slowEnd: { label: 'Pelan di akhir', tip: 'Berjalan biasa, lalu melambat sampai habis', points: [[0, 1], [0.5, 1], [0.75, 0.4], [1, 0.4]] },
} as const satisfies Record<string, SpeedPreset>;
export type SpeedPresetId = keyof typeof SPEED_PRESETS;

const round = (v: number) => Math.round(v * 1000) / 1000;
/** Titik kurva untuk sebuah klip, menurut waktu rekamannya. */
export const speedKeys = (c: Pick<Clip, 'in' | 'out'>, points: readonly SpeedPoint[]): SpeedKey[] => points.map(([f, speed]) => ({ t: round(c.in + f * (c.out - c.in)), speed }));
export const sameSpeed = (a: readonly SpeedKey[], b: readonly SpeedKey[]) => a.length === b.length && a.every((k, i) => Math.abs(k.t - b[i]!.t) < 0.02 && Math.abs(k.speed - b[i]!.speed) < 0.01);
