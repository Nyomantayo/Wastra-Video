/**
 * Pembersih suara: mengurangi derau tetap (desis, dengung, jalan raya) dan embusan angin.
 * Spektrum dibagi per 20 ms; tiap frekuensi dikecilkan sesuai perbandingan suara terhadap derau yang terukur di rekaman itu sendiri.
 */
import type { AUDIO_ENHANCE } from '../../shared/project.ts';

const N = 2048, HOP = 512, BINS = N / 2 + 1, RATE = 48000;
/** jendela akar-Hann; dikali dua kali (analisis & sintesis) lalu dijumlah = 2 */
const WIN = Float64Array.from({ length: N }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / N));
const REV = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 0, n = Math.log2(N); b < n; b++) r |= ((i >> b) & 1) << (n - 1 - b); return r; });
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N)), SIN = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / N));

/** FFT kompleks di tempat, panjang N. Kiri & kanan diproses sekaligus sebagai bagian nyata & imajiner. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  for (let i = 0; i < N; i++) { const j = REV[i]!; if (j > i) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; } }
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1, step = N / len;
    for (let s = 0; s < N; s += len) for (let k = 0, w = 0; k < half; k++, w += step) {
      const c = COS[w]!, d = inverse ? SIN[w]! : -SIN[w]!, a = s + k, b = a + half;
      const x = re[b]! * c - im[b]! * d, y = re[b]! * d + im[b]! * c;
      re[b] = re[a]! - x; im[b] = im[a]! - y; re[a]! += x; im[a]! += y;
    }
  }
}

export interface DenoiseOptions {
  /** pengecilan terbesar untuk derau, dB */
  floor: number;
  /** batas energi nada rendah (<400 Hz) dibanding nada tengah, dB; lebih kecil = angin lebih ditekan */
  low: number;
}
export const DENOISE: Record<Exclude<(typeof AUDIO_ENHANCE)[number], 'none'>, DenoiseOptions> = {
  voice: { floor: -18, low: 9 },
  wind: { floor: -10, low: 3 },
};

const bin = (hz: number) => Math.round((hz * N) / RATE);
const LOW0 = bin(60), LOW1 = bin(420), MID1 = bin(2500);
/** estimasi derau = nilai terendah selama BLOCKS x SPAN potongan (sekitar 1,7 dtk) */
const SPAN = 20, BLOCKS = 8, BIAS = 2.2;

/** Masukan & keluaran PCM stereo f32 48 kHz; panjang dan posisinya sama persis. */
export class Denoiser {
  #o: DenoiseOptions;
  #emit: (pcm: Float32Array) => void;
  #in = new Float32Array(N * 2);
  #filled = N - HOP; #skip = N - HOP; #left = 0;
  #out = new Float64Array(N * 2);
  #re = new Float64Array(N); #im = new Float64Array(N);
  #smooth = new Float64Array(BINS); #noise = new Float64Array(BINS); #cur = new Float64Array(BINS);
  #ring = Array.from({ length: BLOCKS }, () => new Float64Array(BINS).fill(Infinity)); #frame = 0;
  #clean = new Float64Array(BINS); #gain = new Float64Array(BINS).fill(1); #duck = 1;

  constructor(o: DenoiseOptions, emit: (pcm: Float32Array) => void) { this.#o = o; this.#emit = emit; }

  push(pcm: Float32Array): void {
    this.#left += pcm.length / 2;
    this.#feed(pcm);
  }
  end(): void {
    while (this.#left > 0) this.#feed(new Float32Array(HOP * 2));
  }
  #feed(pcm: Float32Array): void {
    for (let at = 0; at < pcm.length;) {
      const take = Math.min(pcm.length - at, (N - this.#filled) * 2);
      this.#in.set(pcm.subarray(at, at + take), this.#filled * 2);
      this.#filled += take / 2; at += take;
      if (this.#filled === N) { this.#step(); this.#in.copyWithin(0, HOP * 2); this.#filled = N - HOP; }
    }
  }
  #step(): void {
    const re = this.#re, im = this.#im, out = this.#out;
    for (let i = 0; i < N; i++) { re[i] = this.#in[i * 2]! * WIN[i]!; im[i] = this.#in[i * 2 + 1]! * WIN[i]!; }
    fft(re, im);
    this.#gains();
    const g = this.#gain;
    for (let k = 0; k < N; k++) { const v = g[k < BINS ? k : N - k]!; re[k]! *= v; im[k]! *= v; }
    fft(re, im, true);
    // Jumlah kuadrat jendela pada tumpang tindih 75% = 2.
    for (let i = 0; i < N; i++) { const w = WIN[i]! / (2 * N); out[i * 2]! += re[i]! * w; out[i * 2 + 1]! += im[i]! * w; }
    const done = Float32Array.from(out.subarray(0, HOP * 2));
    out.copyWithin(0, HOP * 2); out.fill(0, (N - HOP) * 2);
    if (this.#skip > 0) { this.#skip -= HOP; return; }
    const n = Math.min(HOP, this.#left);
    this.#left -= n;
    if (n > 0) this.#emit(n === HOP ? done : done.subarray(0, n * 2));
  }
  /** Hitung penguatan per frekuensi dari energi kiri + kanan, supaya arah suara tidak bergeser. */
  #gains(): void {
    const { floor, low } = this.#o, min = 10 ** (floor / 20), re = this.#re, im = this.#im;
    // Tiga potongan pertama masih berisi bantalan kosong; jangan dianggap sebagai derau.
    const early = this.#frame < N / HOP - 1;
    const slot = Math.floor(this.#frame / SPAN) % BLOCKS, block = this.#ring[slot]!;
    if (this.#frame % SPAN === 0) block.fill(Infinity);
    let eLow = 0, eMid = 0;
    for (let k = 0; k < BINS; k++) {
      const m = (N - k) % N, p = (re[k]! ** 2 + im[k]! ** 2 + re[m]! ** 2 + im[m]! ** 2) / 2 + 1e-12;
      this.#cur[k] = p;
      const s = (this.#smooth[k] = early ? p : 0.8 * this.#smooth[k]! + 0.2 * p);
      if (early || s < block[k]!) block[k] = s;
      let lowest = Infinity;
      for (let b = 0; b < BLOCKS; b++) if (this.#ring[b]![k]! < lowest) lowest = this.#ring[b]![k]!;
      this.#noise[k] = lowest * BIAS;
      if (k >= LOW0 && k < LOW1) eLow += p; else if (k >= LOW1 && k < MID1) eMid += p;
    }
    this.#frame++;
    // Embusan angin: energi nada rendah melonjak jauh di atas nada tengah. Suara orang tidak begitu.
    const limit = eMid * 10 ** (low / 10), want = eLow > limit ? Math.max(0.06, Math.sqrt(limit / eLow)) : 1;
    this.#duck += (want - this.#duck) * (want < this.#duck ? 0.6 : 0.15);
    let prev = 1;
    for (let k = 0; k < BINS; k++) {
      const noise = this.#noise[k]!, post = this.#cur[k]! / noise;
      const prior = 0.94 * (this.#clean[k]! / noise) + 0.06 * Math.max(0, post - 1);
      let g = Math.max(min, prior / (1 + prior));
      this.#clean[k] = g * g * this.#cur[k]!;
      if (k < LOW1 * 1.4) g *= 1 - (1 - this.#duck) * Math.min(1, (LOW1 * 1.4 - k) / (LOW1 * 0.4));
      // Haluskan antar frekuensi supaya tidak muncul bunyi "musik".
      this.#gain[k] = prev = 0.5 * prev + 0.5 * g;
    }
    for (let k = BINS - 2; k >= 0; k--) this.#gain[k] = 0.6 * this.#gain[k]! + 0.4 * this.#gain[k + 1]!;
  }
}
