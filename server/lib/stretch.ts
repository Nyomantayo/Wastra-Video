/**
 * Mengubah kecepatan suara (tetap atau berkurva) tanpa mengubah nada (WSOLA).
 * Tiap potongan 20 ms diambil dari posisi sourceAt() yang sama dengan gambar, jadi selisihnya tidak pernah menumpuk.
 */
import type { Clip } from '../../shared/project.ts';
import { clipDuration, sourceAt } from '../../shared/timeline.ts';

export const RATE = 48000;
/** setengah jendela, dan geseran maksimum saat mencari sambungan yang gelombangnya cocok */
const HOP = 960, SEEK = 576, STEP = 8;
const FADE = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HOP));

export type Timed = Pick<Clip, 'in' | 'out' | 'speed' | 'speedCurve'>;

/** Terima PCM stereo f32 yang dimulai dari `clip.in`, keluarkan tepat round(clipDuration * 48000) sampel. */
export class Stretcher {
  readonly total: number;
  #clip: Timed;
  #emit: (pcm: Float32Array) => void;
  /** sampel sumber yang masih dibutuhkan; #base = nomor sampel pertama di #buf */
  #buf = new Float32Array(RATE * 2);
  #base = 0; #end = 0; #ended = false;
  #k = 0; #prev = 0;

  constructor(clip: Timed, emit: (pcm: Float32Array) => void) {
    this.#clip = clip; this.#emit = emit;
    this.total = Math.round(clipDuration(clip) * RATE);
  }
  #target(k: number) { return Math.round((sourceAt(this.#clip, (k * HOP) / RATE) - this.#clip.in) * RATE); }

  push(pcm: Float32Array): void {
    const have = this.#end - this.#base, add = pcm.length / 2;
    if ((have + add) * 2 > this.#buf.length) {
      const bigger = new Float32Array((have + add) * 4);
      bigger.set(this.#buf.subarray(0, have * 2));
      this.#buf = bigger;
    }
    this.#buf.set(pcm, have * 2);
    this.#end += add;
    this.#run();
  }
  end(): void { this.#ended = true; this.#run(); }

  #at(i: number, ch: number) { const j = i - this.#base; return i < 0 || j < 0 || i >= this.#end ? 0 : this.#buf[j * 2 + ch]!; }
  /** Kemiripan awal jendela yang berpusat di c dengan kelanjutan alami jendela sebelumnya. */
  #score(c: number, step: number): number {
    const q = this.#prev;
    let dot = 0, ee = 1e-9;
    for (let i = 0; i < HOP; i += step) {
      const a = this.#at(c - HOP + i, 0) + this.#at(c - HOP + i, 1), b = this.#at(q + i, 0) + this.#at(q + i, 1);
      dot += a * b; ee += a * a;
    }
    return dot / Math.sqrt(ee);
  }
  #pick(target: number): number {
    if (this.#k === 0) return target;
    const natural = this.#prev + HOP;
    if (Math.abs(natural - target) <= 2) return natural;
    let best = target, top = this.#score(target, STEP) * 1.02;
    for (let d = -SEEK; d <= SEEK; d += STEP) { const s = this.#score(target + d, STEP); if (s > top) { top = s; best = target + d; } }
    let fine = best, high = -Infinity;
    for (let d = -STEP; d <= STEP; d++) { const s = this.#score(best + d, 2); if (s > high) { high = s; fine = best + d; } }
    return fine;
  }
  #run(): void {
    const frames = Math.ceil(this.total / HOP);
    for (; this.#k <= frames; this.#k++) {
      const target = this.#target(this.#k);
      if (!this.#ended && target + SEEK + STEP + HOP > this.#end) break;
      const c = this.#pick(target);
      if (this.#k > 0) {
        // Separuh kedua jendela lama memudar, separuh pertama jendela baru muncul.
        const out = new Float32Array(HOP * 2), left = this.total - (this.#k - 1) * HOP;
        for (let i = 0; i < HOP; i++) for (let ch = 0; ch < 2; ch++) out[i * 2 + ch] = this.#at(this.#prev + i, ch) * (1 - FADE[i]!) + this.#at(c - HOP + i, ch) * FADE[i]!;
        this.#emit(left >= HOP ? out : out.subarray(0, left * 2));
      }
      this.#prev = c;
    }
    // Buang bagian yang tidak akan dibaca lagi.
    const keep = Math.min(this.#end, this.#k > frames ? this.#end : Math.min(this.#prev, this.#target(this.#k)) - SEEK - STEP - HOP);
    if (keep - this.#base > RATE / 2) {
      this.#buf.copyWithin(0, (keep - this.#base) * 2, (this.#end - this.#base) * 2);
      this.#base = keep;
    }
  }
}
