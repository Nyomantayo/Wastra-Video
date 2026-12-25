/**
 * Mencocokkan dua rekaman dari kejadian yang sama (kamera dan mikrofon terpisah) lewat bunyinya.
 * Langkah 1: pola keras-pelan kedua rekaman digeser sampai paling mirip (kasar, 10 ms). Langkah 2: di beberapa tempat,
 * gelombang aslinya dicocokkan dengan korelasi silang berbobot fase, teliti sampai pecahan milidetik dan tahan gema ruangan.
 */
import { ffmpegFrames } from './ffmpeg.ts';
import { monoPcm } from './whisper.ts';

/** FFT kompleks di tempat; panjang harus pangkat dua. */
function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; }
  }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = (inverse ? 1 : -1) * Math.sin((2 * Math.PI * i) / n); }
  for (let half = 1; half < n; half <<= 1) for (let s = 0, step = n / (half * 2); s < n; s += half * 2) for (let k = 0, w = 0; k < half; k++, w += step) {
    const a = s + k, b = a + half, x = re[b]! * cos[w]! - im[b]! * sin[w]!, y = re[b]! * sin[w]! + im[b]! * cos[w]!;
    re[b] = re[a]! - x; im[b] = im[a]! - y; re[a]! += x; im[a]! += y;
  }
}
const power2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));
/** Korelasi silang: hasil[k] = kemiripan a(t) dengan b(t + k); k negatif berada di ujung akhir. `phase` = hanya fasenya yang dihitung. */
function correlate(a: Float32Array, b: Float32Array, phase?: (bin: number, size: number) => number): Float64Array {
  const n = power2(a.length + b.length), ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  for (let i = 0; i < n; i++) {
    const x = br[i]! * ar[i]! + bi[i]! * ai[i]!, y = bi[i]! * ar[i]! - br[i]! * ai[i]!, w = phase ? phase(Math.min(i, n - i), n) / (Math.hypot(x, y) + 1e-9) : 1;
    ar[i] = x * w; ai[i] = y * w;
  }
  fft(ar, ai, true);
  return ar;
}

const ENV = 100, FINE = 16000, WINDOW = 4 * FINE, REACH = 0.3 * FINE;
/** Lonjakan keras tiap 10 ms. Yang dipakai perubahannya, bukan kerasnya, karena jarak kedua mikrofon ke sumber bunyi berbeda. */
async function onsets(file: string, signal?: AbortSignal): Promise<Float32Array> {
  const level: number[] = [];
  await ffmpegFrames({
    args: ['-i', file, '-map', '0:a:0', '-ac', '1', '-af', 'highpass=f=250', '-ar', '8000', '-f', 's16le', '-'], frameBytes: (8000 / ENV) * 2, signal,
    onFrame: (b) => { let s = 0; for (let i = 0; i < b.length; i += 2) s += b.readInt16LE(i) ** 2; level.push(Math.log10(s / (b.length / 2) + 30)); },
  });
  const out = new Float32Array(level.length);
  for (let i = 1; i < level.length; i++) out[i] = Math.max(-0.25, Math.min(1, level[i]! - level[i - 1]!));
  const mean = out.reduce((s, v) => s + v, 0) / Math.max(1, out.length);
  return out.map((v) => v - mean);
}

export interface Match { /** detik di rekaman b saat rekaman a berada di detik 0 */ offset: number; /** laju jam b terhadap a */ rate: number; /** 0..1: bagian yang sepakat */ confidence: number; /** ketelitian, detik */ spread: number }
const median = (l: number[]) => [...l].sort((a, b) => a - b)[l.length >> 1] ?? 0;

/** Geseran rekaman `b` terhadap `a`; null = bunyinya tidak cocok di mana pun. */
export async function matchRecordings(a: { file: string; duration: number }, b: { file: string; duration: number }, signal?: AbortSignal): Promise<Match | null> {
  const [ea, eb] = [await onsets(a.file, signal), await onsets(b.file, signal)];
  if (ea.length < ENV || eb.length < ENV) return null;
  const all = correlate(ea, eb), n = all.length, lagOf = (i: number) => (i > n / 2 ? i - n : i);
  // Dibagi akar panjang yang bertumpuk, supaya tumpukan panjang tidak menang hanya karena panjangnya.
  const score = (i: number) => { const lag = lagOf(i), over = Math.min(ea.length, eb.length - lag) - Math.max(0, -lag); return over < ENV ? -Infinity : all[i]! / Math.sqrt(over + 5 * ENV); };
  const tops: { lag: number; s: number }[] = [];
  for (let i = 0; i < n; i++) {
    const s = score(i);
    if (tops.length === 6 && s <= tops[5]!.s) continue;
    const near = tops.findIndex((t) => Math.abs(t.lag - lagOf(i)) < 8);
    if (near >= 0) { if (s <= tops[near]!.s) continue; tops.splice(near, 1); }
    tops.push({ lag: lagOf(i), s }); tops.sort((x, y) => y.s - x.s); tops.length = Math.min(6, tops.length);
  }
  let best: (Match & { hits: number }) | null = null;
  for (const top of tops) {
    const m = await refine(a, b, top.lag / ENV, ea, signal);
    if (m && (!best || m.confidence * Math.sqrt(m.hits) > best.confidence * Math.sqrt(best.hits))) best = m;
    if (best && best.confidence > 0.8 && best.hits >= 3) break;
  }
  return best && best.hits >= 2 && best.confidence >= 0.4 ? { offset: best.offset, rate: best.rate, confidence: best.confidence, spread: best.spread } : null;
}

async function refine(a: { file: string; duration: number }, b: { file: string; duration: number }, lag: number, energy: Float32Array, signal?: AbortSignal): Promise<(Match & { hits: number }) | null> {
  const len = WINDOW / FINE, from = Math.max(0, -lag), to = Math.min(a.duration, b.duration - lag), room = to - from;
  if (room < 1) return null;
  const count = room < len ? 1 : Math.min(12, Math.max(3, Math.floor(room / len))), hits: { t: number; d: number; sharp: number }[] = [];
  for (let i = 0; i < count; i++) {
    // Di sekitar tiap titik ukur dipilih bagian yang paling banyak bunyinya.
    const lo = from + ((room - len) * i) / Math.max(1, count - 1), wide = Math.min(20, Math.max(0, room / count - len));
    let t = Math.max(from, Math.min(lo, to - len)), loud = -1;
    for (let x = Math.max(from, lo - wide / 2); x <= Math.min(Math.max(from, to - len), lo + wide / 2); x += 1) { let s = 0; for (let k = Math.round(x * ENV), e = k + len * ENV; k < e; k++) s += Math.max(0, energy[k] ?? 0); if (s > loud) { loud = s; t = x; } }
    const start = Math.max(0, t + lag - REACH / FINE);
    const pa = await monoPcm(a.file, t, len, signal, FINE), pb = await monoPcm(b.file, start, len + (2 * REACH) / FINE, signal, FINE);
    if (pa.length < FINE / 2 || pb.length < FINE / 2) continue;
    const c = correlate(pa, pb, (bin, size) => { const hz = (bin * FINE) / size; return hz < 150 || hz > 5000 ? 0 : Math.min(1, (hz - 150) / 150, (5000 - hz) / 500); });
    let at = 0, high = 0, sum = 0, seen = 0;
    for (let k = 0; k <= 2 * REACH; k++) { const v = Math.abs(c[k]!); sum += v * v; seen++; if (v > high) { high = v; at = k; } }
    const l = Math.abs(c[at - 1] ?? 0), r = Math.abs(c[at + 1]!), bend = l - 2 * high + r;
    hits.push({ t, d: start - t + (at + (bend ? (0.5 * (l - r)) / bend : 0)) / FINE, sharp: high / Math.sqrt(sum / seen) });
  }
  // Puncak yang tajam = gelombangnya benar-benar sama. Rekaman yang tidak berhubungan menghasilkan puncak yang rendah di sembarang tempat.
  const sure = hits.filter((h) => h.sharp > 9);
  if (!sure.length) return null;
  const slopes = sure.flatMap((x, i) => sure.slice(i + 1).filter((y) => Math.abs(y.t - x.t) > 60).map((y) => (y.d - x.d) / (y.t - x.t))).filter((s) => Math.abs(s) < 5e-4);
  let drift = slopes.length >= 3 ? median(slopes) : 0;
  if (Math.abs(drift) * room < 0.002) drift = 0;
  const offset = median(sure.map((h) => h.d - drift * h.t)), left = sure.map((h) => Math.abs(h.d - drift * h.t - offset)), agree = left.filter((e) => e < 0.004);
  // Bagian tanpa bunyi yang jelas tidak dihitung sebagai tidak setuju, tapi tetap menurunkan keyakinan sedikit.
  return { offset, rate: 1 + drift, confidence: (agree.length / sure.length) * Math.min(1, 0.5 + sure.length / hits.length), spread: median(left), hits: count === 1 ? agree.length * 2 : agree.length };
}
