/**
 * Menemukan bagian yang berisi suara orang (model Silero VAD v6, lisensi MIT, format ggml dari whisper.cpp).
 * Dihitung langsung di sini: modelnya kecil (300 ribu angka) dan versi bawaan filter FFmpeg sangat lambat.
 */
import { readFileSync } from 'node:fs';
import { setImmediate as breathe } from 'node:timers/promises';

const RATE = 16000, WINDOW = 512, CONTEXT = 64, HIDDEN = 128;
interface Tensor { dims: number[]; data: Float32Array }

const half = (h: number) => {
  const e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1;
  return s * (e === 0 ? f * 2 ** -24 : e === 31 ? Infinity : (1 + f / 1024) * 2 ** (e - 15));
};
function load(file: string): Map<string, Tensor> {
  const b = readFileSync(file), out = new Map<string, Tensor>();
  let p = 0;
  const int = () => { const v = b.readInt32LE(p); p += 4; return v; };
  if (int() !== 0x67676d6c) throw new Error('Berkas model VAD tidak dikenali');
  const label = int();
  p += label; // nama model
  p += 3 * 4 + 2 * 4; // versi, ukuran jendela, konteks
  const layers = int();
  p += layers * 3 * 4 + 4 * 4; // ukuran lapisan
  while (p < b.length) {
    const nd = int(), len = int(), f16 = int() === 1, dims = Array.from({ length: nd }, int), name = b.toString('utf8', p, p + len);
    p += len;
    const n = dims.reduce((x, y) => x * y, 1), data = new Float32Array(n);
    for (let i = 0; i < n; i++, p += f16 ? 2 : 4) data[i] = f16 ? half(b.readUInt16LE(p)) : b.readFloatLE(p);
    out.set(name.replace('_model.', ''), { dims, data });
  }
  return out;
}

/** Konvolusi 1D; x tersimpan [kanal][waktu]. */
function conv(x: Float32Array, T: number, w: Tensor, bias: Float32Array | null, stride: number, pad: number): { y: Float32Array; T: number } {
  const [k, inp, out] = w.dims as [number, number, number], len = Math.floor((T + 2 * pad - k) / stride) + 1, y = new Float32Array(out * len);
  for (let o = 0; o < out; o++) for (let t = 0; t < len; t++) {
    let s = bias ? bias[o]! : 0;
    const at = t * stride - pad;
    for (let c = 0; c < inp; c++) {
      const wi = (o * inp + c) * k, xi = c * T + at;
      for (let j = at < 0 ? -at : 0; j < k && at + j < T; j++) s += w.data[wi + j]! * x[xi + j]!;
    }
    y[o * len + t] = s;
  }
  return { y, T: len };
}
const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

let cache: { file: string; net: Map<string, Tensor> } | null = null;
/** Peluang ada suara orang untuk tiap 32 ms audio mono 16 kHz. */
export async function speechProbability(pcm: Float32Array, model: string, o: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<Float32Array> {
  if (cache?.file !== model) cache = { file: model, net: load(model) };
  const net = cache.net, get = (n: string) => net.get(n)!, frames = Math.ceil(pcm.length / WINDOW), out = new Float32Array(frames);
  const stft = get('stft.forward_basis_buffer'), layers = [1, 2, 2, 1].map((stride, i) => ({ w: get(`encoder.${i}.reparam_conv.weight`), b: get(`encoder.${i}.reparam_conv.bias`).data, stride }));
  const ih = get('decoder.rnn.weight_ih').data, hh = get('decoder.rnn.weight_hh').data, bi = get('decoder.rnn.bias_ih').data, bh = get('decoder.rnn.bias_hh').data;
  const last = get('decoder.decoder.2.weight').data, lastBias = get('decoder.decoder.2.bias').data[0]!;
  const h = new Float32Array(HIDDEN), c = new Float32Array(HIDDEN), gate = new Float32Array(HIDDEN * 4), N = CONTEXT + WINDOW, x = new Float32Array(N + 64);
  for (let f = 0; f < frames; f++) {
    // Tiap detik audio, beri kesempatan server menjawab permintaan lain.
    if (f % 31 === 0) { if (o.signal?.aborted) throw new Error('Dibatalkan'); o.onProgress?.(f / frames); await breathe(); }
    const from = f * WINDOW - CONTEXT;
    for (let i = 0; i < N; i++) x[i] = pcm[from + i] ?? 0;
    for (let i = 0; i < 64; i++) x[N + i] = x[N - 2 - i]!;
    const spec = conv(x, x.length, stft, null, 128, 0), bins = 129;
    let y = new Float32Array(bins * spec.T), T = spec.T;
    for (let i = 0; i < y.length; i++) y[i] = Math.hypot(spec.y[i]!, spec.y[bins * T + i]!);
    for (const l of layers) { const r = conv(y, T, l.w, l.b, l.stride, 1); for (let i = 0; i < r.y.length; i++) if (r.y[i]! < 0) r.y[i] = 0; y = r.y as typeof y; T = r.T; }
    for (let g = 0; g < HIDDEN * 4; g++) {
      let s = bi[g]! + bh[g]!;
      for (let i = 0, a = g * HIDDEN; i < HIDDEN; i++, a++) s += ih[a]! * y[i]! + hh[a]! * h[i]!;
      gate[g] = s;
    }
    let sum = lastBias;
    for (let i = 0; i < HIDDEN; i++) {
      c[i] = sigmoid(gate[HIDDEN + i]!) * c[i]! + sigmoid(gate[i]!) * Math.tanh(gate[2 * HIDDEN + i]!);
      h[i] = sigmoid(gate[3 * HIDDEN + i]!) * Math.tanh(c[i]!);
      if (h[i]! > 0) sum += h[i]! * last[i]!;
    }
    out[f] = sigmoid(sum);
  }
  return out;
}

export interface Span { start: number; end: number }
/** Rangkai peluang menjadi rentang bicara (detik). */
export function speechSpans(prob: ArrayLike<number>, duration: number, o: { on?: number; off?: number; minSpeech?: number; minSilence?: number; pad?: number } = {}): Span[] {
  const { on = 0.5, off = 0.35, minSpeech = 0.25, minSilence = 0.4, pad = 0.15 } = o, step = WINDOW / RATE, raw: Span[] = [];
  let start = -1, quiet = -1;
  for (let i = 0; i <= prob.length; i++) {
    const p = i < prob.length ? prob[i]! : 0, t = i * step;
    if (p >= on) { if (start < 0) start = t; quiet = -1; }
    else if (start >= 0 && (p < off || i === prob.length)) {
      if (quiet < 0) quiet = t;
      if (t - quiet >= minSilence || i === prob.length) { if (quiet - start >= minSpeech) raw.push({ start, end: quiet }); start = quiet = -1; }
    }
  }
  return raw.map((s, i) => ({ start: Math.max(0, s.start - Math.min(pad, i ? (s.start - raw[i - 1]!.end) / 2 : pad)), end: Math.min(duration, s.end + Math.min(pad, i + 1 < raw.length ? (raw[i + 1]!.start - s.end) / 2 : pad)) }));
}
