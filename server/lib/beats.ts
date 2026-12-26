/** Menemukan ketukan musik: kekuatan hentakan -> tempo -> urutan ketukan paling konsisten (pemrograman dinamis, Ellis 2007). */
import { setImmediate as breathe } from 'node:timers/promises';
import { fft } from '../../shared/denoise.ts';

export const BEAT_RATE = 22050;
const N = 2048, HOP = 256, FPS = BEAT_RATE / HOP, BANDS = 40;
/** Jendela analisis sudah melihat hentakan sebelum titik tengahnya sampai di sana (terukur 27 ms). */
const LEAD = 0.027;
export interface Beats { bpm: number; beats: number[]; /** ketukan pertama tiap birama (hitungan 4) */ strong: number[] }

/** Lonjakan energi per potongan 11,6 ms: seluruh nada, dan nada rendah saja (bass & kick). */
async function onsets(pcm: Float32Array): Promise<{ all: Float64Array; low: Float64Array }> {
  const frames = Math.max(0, Math.floor(pcm.length / HOP)), all = new Float64Array(frames), low = new Float64Array(frames), re = new Float64Array(N), im = new Float64Array(N);
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700), top = mel(9000), hz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const edge = Array.from({ length: BANDS + 1 }, (_, i) => Math.max(1, Math.round((hz(mel(30) + ((top - mel(30)) * i) / BANDS) * N) / BEAT_RATE)));
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)), prev = new Float64Array(BANDS);
  for (let k = 0; k < frames; k++) {
    if (k % 200 === 0) await breathe();
    const from = k * HOP - N / 2;
    for (let i = 0; i < N; i++) { re[i] = (pcm[from + i] ?? 0) * win[i]!; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < BANDS; b++) {
      let e = 0;
      for (let i = edge[b]!; i < Math.max(edge[b]! + 1, edge[b + 1]!); i++) e += re[i]! ** 2 + im[i]! ** 2;
      const v = Math.log1p(Math.sqrt(e) * 10), d = Math.max(0, v - prev[b]!);
      if (k) { all[k]! += d; if (edge[b]! < (160 * N) / BEAT_RATE) low[k]! += d; }
      prev[b] = v;
    }
  }
  return { all: normal(all), low: normal(low) };
}
/** Kurangi rata-rata sekitar 1 dtk lalu samakan skalanya, supaya bagian pelan dan keras setara. */
function normal(x: Float64Array): Float64Array {
  const r = Math.round(FPS / 2), out = new Float64Array(x.length);
  let sum = 0;
  for (let i = 0; i < Math.min(r, x.length); i++) sum += x[i]!;
  for (let i = 0; i < x.length; i++) { sum += (x[i + r] ?? 0) - (x[i - r - 1] ?? 0); out[i] = Math.max(0, x[i]! - sum / (2 * r + 1)); }
  const sd = Math.sqrt(out.reduce((a, v) => a + v * v, 0) / Math.max(1, out.length)) || 1;
  return out.map((v) => v / sd);
}
function tempo(x: Float64Array): number {
  const lo = Math.floor((60 * FPS) / 200), hi = Math.ceil((60 * FPS) / 50), ac = new Float64Array(hi * 4 + 4);
  for (let l = 1; l < ac.length; l++) { let s = 0; for (let i = l; i < x.length; i++) s += x[i]! * x[i - l]!; ac[l] = s / Math.max(1, x.length - l); }
  // Kelipatan ketukan juga harus cocok; tempo sekitar 115 sedikit diutamakan.
  let best = lo, top = -1;
  for (let l = lo; l <= hi; l++) {
    const peak = (m: number) => Math.max(ac[Math.round(m)] ?? 0, ac[Math.round(m) - 1] ?? 0, ac[Math.round(m) + 1] ?? 0);
    const s = (ac[l]! + 0.5 * peak(2 * l) + 0.25 * peak(4 * l)) * Math.exp(-0.5 * (Math.log2((60 * FPS) / l / 115) / 0.9) ** 2);
    if (s > top) { top = s; best = l; }
  }
  // Perhalus dengan jarak beberapa ketukan sekaligus.
  let sharp = best, high = -1;
  for (let l = best - 1; l <= best + 1; l += 0.02) { let s = 0; for (const m of [1, 2, 4]) { const p = l * m, i = Math.floor(p), u = p - i; s += ((ac[i] ?? 0) * (1 - u) + (ac[i + 1] ?? 0) * u) * m; } if (s > high) { high = s; sharp = l; } }
  return sharp;
}
export async function findBeats(pcm: Float32Array): Promise<Beats> {
  const { all, low } = await onsets(pcm), n = all.length;
  if (n < FPS * 2 || !all.some((v) => v > 0)) return { bpm: 0, beats: [], strong: [] };
  const period = tempo(all), smooth = all.map((v, i) => 0.25 * (all[i - 1] ?? 0) + 0.5 * v + 0.25 * (all[i + 1] ?? 0)), score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = 0, from = -1;
    for (let j = Math.max(0, i - Math.round(period * 2)); j <= i - Math.round(period / 2); j++) { const s = score[j]! - 100 * Math.log((i - j) / period) ** 2; if (s > best) { best = s; from = j; } }
    score[i] = smooth[i]! + best; back[i] = from;
  }
  let at = 0;
  for (let i = Math.max(0, n - Math.round(period * 1.5)); i < n; i++) if (score[i]! > score[at]!) at = i;
  const path: number[] = [];
  for (let i = at; i >= 0; i = back[i]!) path.unshift(i);
  // Ujung yang hening bukan ketukan.
  const alive = (i: number) => { let m = 0; for (let k = i - 3; k <= i + 3; k++) m = Math.max(m, all[k] ?? 0); return m > 0.35; };
  while (path.length && !alive(path[0]!)) path.shift();
  while (path.length && !alive(path.at(-1)!)) path.pop();
  // Hitungan "satu": dari empat kemungkinan, pilih yang bass dan hentakannya paling kuat.
  const power = [0, 1, 2, 3].map((o) => { const v = path.filter((_, i) => i % 4 === o); return v.reduce((s, i) => s + Math.max(low[i - 1] ?? 0, low[i]!, low[i + 1] ?? 0) + 0.5 * Math.max(all[i - 1] ?? 0, all[i]!, all[i + 1] ?? 0), 0) / Math.max(1, v.length); });
  const first = power.indexOf(Math.max(...power)), sec = path.map((i) => Math.round((i / FPS + LEAD) * 1000) / 1000);
  const gaps = sec.slice(1).map((v, i) => v - sec[i]!), mean = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
  return { bpm: mean ? Math.round(600 / mean) / 10 : 0, beats: sec, strong: sec.filter((_, i) => i % 4 === first) };
}
