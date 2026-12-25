/** Pesan antara mixer.ts dan sound.worker.ts. Terpisah dari workernya supaya halaman utama tidak ikut menjalankannya. */
import type { SoundPlan } from '../../../shared/sound.ts';
import { RATE } from '../../../shared/stretch.ts';

export type ToWorker =
  | { type: 'start'; gen: number; plan: SoundPlan; at: number; until: number; stamps: Record<string, string> }
  | { type: 'want'; gen: number; until: number }
  /** ambil dulu PCM di sekitar titik ini, tanpa menghitung apa pun */
  | { type: 'warm'; plan: SoundPlan; at: number; stamps: Record<string, string> }
  | { type: 'stop' };
export interface Level { /** puncak kiri & kanan tiap 25 ms, sebelum dibatasi */ peaks: Float32Array; /** energi terdengar tiap 100 ms */ power: number }
export type FromWorker = { type: 'block'; gen: number; at: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; level: Level } | { type: 'error'; gen: number; message: string };

/** 100 ms per potongan, dan keterlambatan pembatas puncak yang diperhitungkan saat menjadwalkan. */
export const BLOCK = RATE / 10, LAG = 240;
