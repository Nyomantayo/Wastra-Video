/**
 * Mengubah kecepatan suara (tetap atau berkurva) tanpa mengubah nada (WSOLA), dan mengubah nada tanpa mengubah kecepatan.
 * Tiap potongan 20 ms diambil dari posisi sourceAt() yang sama dengan gambar, jadi selisihnya tidak pernah menumpuk.
 * Dipakai preview (Web Worker) dan ekspor (Node).
 */
import type { Clip } from './project.ts';
import { clipDuration, sourceAt } from './timeline.ts';

export const RATE = 48000;
/** setengah jendela, dan geseran maksimum saat mencari sambungan yang gelombangnya cocok */
export const HOP = 960;
const SEEK = 576, STEP = 8;
const FADE = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HOP));

export type Timed = Pick<Clip, 'in' | 'out' | 'speed' | 'speedCurve'>;

/**
 * Terima PCM stereo f32 yang dimulai dari `clip.in`, keluarkan tepat round(clipDuration * 48000) sampel.
 * `ratio` memanjangkan hasilnya sekian kali; Resampler lalu memendekkannya lagi sehingga nadanya naik sebesar itu.
 * Dengan `since` (detik timeline sejak clip.in, boleh negatif) masukannya dimulai dari titik itu dan keluarannya tidak dibatasi.
 */
export class Stretcher {
  readonly total: number;
  #clip: Timed;
  #ratio: number;
  #since: number; #first: number;
  #emit: (pcm: Float32Array) => void;
  /** sampel sumber yang masih dibutuhkan; #base = nomor sampel pertama di #buf */
  #buf = new Float32Array(RATE * 2);
  #base = 0; #end = 0; #ended = false;
  #k = 0; #prev = 0;

  constructor(clip: Timed, emit: (pcm: Float32Array) => void, ratio = 1, since?: number) {
    this.#clip = clip; this.#emit = emit; this.#ratio = ratio; this.#since = since ?? 0;
    // Dibulatkan terhadap clip.in, bukan terhadap titik mulai, supaya titik mulai tidak mengubah hasilnya.
    this.#first = Math.round((sourceAt(clip, this.#since) - clip.in) * RATE);
    this.total = since === undefined ? Math.round(clipDuration(clip) * RATE * ratio) : Infinity;
  }
  #target(k: number) { return Math.round((sourceAt(this.#clip, this.#since + (k * HOP) / RATE / this.#ratio) - this.#clip.in) * RATE) - this.#first; }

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

const TAPS = 32, PHASES = 512;
/** Memutar suara `ratio` kali lebih cepat (nadanya ikut naik), dengan saringan sinc supaya tidak muncul nada palsu. */
export class Resampler {
  #ratio: number; #phase: number;
  #emit: (pcm: Float32Array) => void;
  #table: Float32Array;
  #buf = new Float32Array(RATE); #base = -TAPS; #have = TAPS;
  #n = 0;

  /** `phase` = letak keluaran pertama di antara sampel masukan. */
  constructor(ratio: number, emit: (pcm: Float32Array) => void, phase = 0) {
    this.#ratio = ratio; this.#emit = emit; this.#phase = phase;
    // Saat nada dinaikkan, bunyi di atas batas baru harus dibuang dulu.
    const cut = Math.min(1, 1 / ratio) * 0.96;
    this.#table = new Float32Array((PHASES + 1) * TAPS);
    for (let p = 0; p <= PHASES; p++) {
      let sum = 0;
      for (let i = 0; i < TAPS; i++) {
        const x = i - TAPS / 2 + 1 - p / PHASES, y = Math.PI * x * cut, w = Math.abs(x) >= TAPS / 2 ? 0 : 0.42 + 0.5 * Math.cos((2 * Math.PI * x) / TAPS) + 0.08 * Math.cos((4 * Math.PI * x) / TAPS);
        sum += this.#table[p * TAPS + i] = (Math.abs(y) < 1e-9 ? 1 : Math.sin(y) / y) * w;
      }
      for (let i = 0; i < TAPS; i++) this.#table[p * TAPS + i]! /= sum;
    }
  }
  push(pcm: Float32Array): void {
    const add = pcm.length / 2;
    if ((this.#have + add) * 2 > this.#buf.length) { const bigger = new Float32Array((this.#have + add) * 4); bigger.set(this.#buf.subarray(0, this.#have * 2)); this.#buf = bigger; }
    this.#buf.set(pcm, this.#have * 2);
    this.#have += add;
    const ready = Math.floor((this.#base + this.#have - TAPS / 2 - 1 - this.#phase) / this.#ratio) - this.#n + 1;
    if (ready <= 0) return;
    const out = new Float32Array(ready * 2);
    for (let j = 0; j < ready; j++, this.#n++) {
      const at = this.#phase + this.#n * this.#ratio, whole = Math.floor(at), phase = Math.round((at - whole) * PHASES) * TAPS;
      let l = 0, r = 0;
      for (let i = 0, k = (whole - TAPS / 2 + 1 - this.#base) * 2; i < TAPS; i++, k += 2) { const w = this.#table[phase + i]!; l += this.#buf[k]! * w; r += this.#buf[k + 1]! * w; }
      out[j * 2] = l; out[j * 2 + 1] = r;
    }
    const keep = Math.floor(this.#phase + this.#n * this.#ratio) - TAPS / 2 - this.#base;
    if (keep > 4096) { this.#buf.copyWithin(0, keep * 2, this.#have * 2); this.#base += keep; this.#have -= keep; }
    this.#emit(out);
  }
  end(): void { this.push(new Float32Array(TAPS * 2)); }
}
