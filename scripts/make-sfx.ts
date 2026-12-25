/**
 * Membuat efek suara bawaan di assets/sfx dari rumus (tanpa rekaman orang lain), jadi bebas dipakai untuk apa saja.
 * Hasilnya selalu sama. Jalankan bila ingin mengubah bunyinya: node scripts/make-sfx.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 48000, DIR = join(import.meta.dirname, '..', 'assets', 'sfx'), TAU = Math.PI * 2;
type Mono = Float64Array;
const secs = (s: number) => Math.round(s * RATE);
const make = (s: number, f: (t: number, i: number) => number): Mono => Float64Array.from({ length: secs(s) }, (_, i) => f(i / RATE, i));
let seed = 1;
const rnd = () => { seed = (Math.imul(seed, 48271) >>> 0) % 2147483647 || 1; return (seed / 2147483647) * 2 - 1; };
const noise = (s: number) => make(s, rnd);
/** Nada dengan frekuensi yang berubah menurut f(t). */
const sweep = (s: number, f: (t: number) => number, shape: (phase: number) => number = Math.sin) => { let p = 0; return make(s, (t) => { p += (TAU * f(t)) / RATE; return shape(p); }); };
const gain = (x: Mono, f: (t: number) => number): Mono => x.map((v, i) => v * f(i / RATE));
const mix = (s: number, ...parts: [Mono, number?, number?][]): Mono => { const out = new Float64Array(secs(s)); for (const [x, at = 0, g = 1] of parts) { const o = secs(at); for (let i = 0; i < x.length && i + o < out.length; i++) out[i + o]! += x[i]! * g; } return out; };
/** Filter variabel: lp/bp/hp dengan frekuensi yang boleh bergerak. */
function filter(x: Mono, kind: 'lp' | 'bp' | 'hp', f: number | ((t: number) => number), q = 0.8): Mono {
  let a = 0, b = 0;
  return x.map((v, i) => {
    const hz = Math.min(20000, typeof f === 'number' ? f : f(i / RATE)), g = Math.tan((Math.PI * hz) / RATE), k = 1 / q, d = 1 / (1 + g * (g + k));
    const hp = (v - (g + k) * a - b) * d, bp = g * hp + a, lp = g * bp + b;
    a = g * hp + bp; b = g * bp + lp;
    return kind === 'lp' ? lp : kind === 'bp' ? bp * k : hp;
  });
}
const decay = (tau: number, attack = 0.002) => (t: number) => Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / tau);
/** Naik lalu turun dengan puncak di `peak`. */
const swell = (len: number, peak: number, up = 2.2, down = 2.6) => (t: number) => (t < peak ? (t / peak) ** up : Math.max(0, 1 - (t - peak) / (len - peak)) ** down);
/** Gema pendek (Schroeder) supaya tidak terdengar kering. */
function room(x: Mono, wet: number, time: number, side: 0 | 1): Mono {
  const out = new Float64Array(x.length);
  for (const [n, d] of [1557, 1617, 1491, 1422].entries()) {
    const len = d + side * 23 + n, line = new Float64Array(len), fb = 10 ** ((-3 * len) / RATE / time);
    let lp = 0;
    for (let i = 0; i < x.length; i++) { const v = line[i % len]!; lp += 0.55 * (v - lp); line[i % len] = x[i]! + lp * fb; out[i]! += v / 4; }
  }
  for (const d of [225, 556]) { const len = d + side * 23, line = new Float64Array(len); for (let i = 0; i < out.length; i++) { const v = line[i % len]!, y = -0.5 * out[i]! + v; line[i % len] = out[i]! + 0.5 * y; out[i] = y; } }
  return x.map((v, i) => v + out[i]! * wet);
}
type Stereo = [Mono, Mono];
const wide = (x: Mono, wet = 0.25, time = 0.7): Stereo => [room(x, wet, time, 0), room(x, wet, time, 1)];
/** Bergerak dari kiri ke kanan. */
const pan = (x: Mono, len: number, amount = 0.75): Stereo => [0, 1].map((ch) => x.map((v, i) => { const p = (-1 + (2 * i) / RATE / len) * amount; return v * Math.cos(((ch ? 1 - p : 1 + p) * Math.PI) / 4) * 1.2; })) as Stereo;

const bell = (hz: number, tau: number, s: number) => mix(s, ...[[1, 1], [2.76, 0.42], [5.4, 0.2], [8.93, 0.08]].map(([m, g]) => [gain(sweep(s, () => hz * m!), decay(tau / m! ** 0.6)), 0, g] as [Mono, number, number]));
const whoosh = (len: number, peak: number, lo: number, hi: number, q = 1.1) => gain(filter(noise(len), 'bp', (t) => lo + (hi - lo) * swell(len, peak, 1.4, 1.2)(t), q), swell(len, peak));
const click = (hz: number, tau: number, s = 0.08) => mix(s, [gain(filter(noise(s), 'bp', hz, 1.6), decay(tau, 0.0004)), 0, 1.4], [gain(sweep(s, () => hz * 0.5), decay(tau * 0.8, 0.0004)), 0, 0.4]);
const drop = (s: number, from: number, to: number, fall: number, tau: number) => gain(sweep(s, (t) => to + (from - to) * Math.exp(-t / fall)), decay(tau, 0.003));

interface Sound { id: string; name: string; category: string; make: () => Stereo }
const SOUNDS: Sound[] = [
  { id: 'whoosh-cepat', name: 'Whoosh cepat', category: 'Transisi', make: () => pan(whoosh(0.45, 0.2, 500, 5200), 0.45) },
  { id: 'whoosh-lembut', name: 'Whoosh lembut', category: 'Transisi', make: () => pan(filter(whoosh(1, 0.5, 250, 1900, 0.8), 'lp', 3200), 1, 0.6) },
  { id: 'whoosh-berat', name: 'Whoosh berat', category: 'Transisi', make: () => pan(mix(0.9, [whoosh(0.9, 0.4, 120, 1500, 0.9)], [gain(sweep(0.9, (t) => 60 + 60 * swell(0.9, 0.4)(t)), swell(0.9, 0.4)), 0, 0.5]), 0.9, 0.5) },
  { id: 'geser', name: 'Geser layar', category: 'Transisi', make: () => pan(whoosh(0.26, 0.09, 1400, 7000, 1.4), 0.26) },
  { id: 'putar-balik', name: 'Putar balik', category: 'Transisi', make: () => wide(gain(mix(0.9, [filter(noise(0.9), 'bp', (t) => 900 + 700 * Math.sin(TAU * 11 * t) + 2200 * t, 2.5)], [sweep(0.9, (t) => 320 + 900 * t + 160 * Math.sin(TAU * 11 * t)), 0, 0.22]), (t) => Math.min(1, t / 0.05) * Math.min(1, (0.9 - t) / 0.08)), 0.1) },
  { id: 'pop', name: 'Pop', category: 'Tanda', make: () => wide(gain(sweep(0.16, (t) => 380 + 620 * Math.min(1, t / 0.05)), decay(0.028)), 0.1, 0.3) },
  { id: 'pop-ganda', name: 'Pop dua kali', category: 'Tanda', make: () => { const p = (k: number) => gain(sweep(0.14, (t) => (340 + 560 * Math.min(1, t / 0.05)) * k), decay(0.026)); return wide(mix(0.32, [p(1)], [p(1.34), 0.11]), 0.1, 0.3); } },
  { id: 'klik', name: 'Klik', category: 'Tanda', make: () => wide(click(2600, 0.006), 0.06, 0.2) },
  { id: 'ding', name: 'Ding', category: 'Tanda', make: () => wide(bell(1318.5, 0.5, 1.8), 0.3, 1.2) },
  { id: 'notifikasi', name: 'Notifikasi', category: 'Tanda', make: () => wide(mix(1.4, [bell(880, 0.28, 1.2)], [bell(1318.5, 0.34, 1.2), 0.13]), 0.25, 0.9) },
  { id: 'berhasil', name: 'Berhasil', category: 'Tanda', make: () => wide(mix(1.6, [bell(523.25, 0.25, 1), 0, 0.8], [bell(659.25, 0.25, 1), 0.09, 0.8], [bell(783.99, 0.25, 1), 0.18, 0.8], [bell(1046.5, 0.45, 1.3), 0.27]), 0.25, 1) },
  { id: 'salah', name: 'Salah', category: 'Tanda', make: () => { const b = gain(filter(sweep(0.24, () => 155, (p) => Math.sign(Math.sin(p)) * 0.6 + Math.sin(p * 2.02) * 0.3), 'lp', 1600), (t) => Math.min(1, t / 0.008) * Math.min(1, (0.24 - t) / 0.03)); return wide(mix(0.6, [b], [b, 0.29]), 0.08, 0.3); } },
  { id: 'hitung-mundur', name: 'Hitung mundur 3 2 1', category: 'Tanda', make: () => { const b = (hz: number, s: number) => gain(sweep(s, () => hz), (t) => Math.min(1, t / 0.005) * Math.min(1, (s - t) / 0.02)); return wide(mix(3.6, [b(880, 0.12)], [b(880, 0.12), 1], [b(880, 0.12), 2], [b(1760, 0.5), 3]), 0.05, 0.3); } },
  { id: 'dentum', name: 'Dentum', category: 'Dramatis', make: () => wide(mix(2.4, [drop(2.2, 160, 42, 0.05, 0.55)], [gain(filter(noise(0.5), 'lp', (t) => 200 + 5000 * Math.exp(-t / 0.03)), decay(0.09, 0.001)), 0, 0.8]), 0.45, 1.9) },
  { id: 'hantaman', name: 'Hantaman', category: 'Dramatis', make: () => wide(mix(1.5, [drop(1, 240, 55, 0.03, 0.2)], [gain(filter(noise(0.6), 'bp', (t) => 900 + 4000 * Math.exp(-t / 0.02), 0.7), decay(0.06, 0.0008)), 0, 1.3]), 0.35, 1.1) },
  { id: 'bass-turun', name: 'Bass turun', category: 'Dramatis', make: () => wide(gain(sweep(2, (t) => 28 + 110 * Math.exp(-t / 0.5)), (t) => Math.min(1, t / 0.02) * Math.max(0, 1 - t / 2) ** 1.3), 0.12, 0.8) },
  { id: 'naik-tegang', name: 'Naik tegang', category: 'Dramatis', make: () => { const s = 3, up = (t: number) => (t / s) ** 2.2 * Math.min(1, (s - t) / 0.03); return wide(gain(mix(s, [filter(noise(s), 'bp', (t) => 300 * 25 ** (t / s), 1.3)], [sweep(s, (t) => 110 * 6 ** (t / s), (p) => Math.sin(p) + 0.4 * Math.sin(p * 1.005 + 1) + 0.25 * Math.sin(2 * p)), 0, 0.28]), up), 0.2, 0.8); } },
  { id: 'naik-pendek', name: 'Naik pendek', category: 'Dramatis', make: () => { const s = 1.2, up = (t: number) => (t / s) ** 2 * Math.min(1, (s - t) / 0.02); return wide(gain(filter(noise(s), 'bp', (t) => 500 * 16 ** (t / s), 1.4), up), 0.15, 0.6); } },
  { id: 'kilau', name: 'Kilau', category: 'Dramatis', make: () => wide(mix(2.2, ...[0, 2, 4, 7, 9, 12, 14, 16, 19].map((n, i) => [bell(1046.5 * 2 ** (n / 12), 0.22, 1.2), i * 0.07, 0.5 + i * 0.04] as [Mono, number, number])), 0.5, 1.6) },
  { id: 'kamera', name: 'Jepret kamera', category: 'Kamera & alat', make: () => wide(mix(0.35, [click(3400, 0.005)], [gain(filter(noise(0.09), 'bp', 1900, 0.8), (t) => swell(0.09, 0.03)(t)), 0.012, 0.5], [click(2300, 0.008), 0.1, 0.95], [gain(filter(noise(0.05), 'hp', 3000), decay(0.01)), 0.104, 0.3]), 0.1, 0.25) },
  { id: 'mengetik', name: 'Mengetik', category: 'Kamera & alat', make: () => { const keys: [Mono, number, number][] = []; for (let t = 0.02; t < 1.85; t += 0.085 + 0.045 * (rnd() + 1)) keys.push([click(1900 + 700 * rnd(), 0.007), t, 0.6 + 0.25 * rnd()], [click(1200 + 300 * rnd(), 0.005), t + 0.045, 0.22]); return wide(mix(2, ...keys), 0.08, 0.2); } },
  { id: 'jam-berdetak', name: 'Jam berdetak', category: 'Kamera & alat', make: () => wide(mix(4, ...[0, 1, 2, 3].map((i) => [click(i % 2 ? 1700 : 2300, 0.012, 0.12), i + 0.01] as [Mono, number])), 0.12, 0.4) },
];

function wav([l, r]: Stereo): Buffer {
  // Buang geseran DC, haluskan ujung, samakan puncak ke -3 dBFS.
  const sides = [l, r].map((x) => { const y = filter(x, 'hp', 22, 0.7), n = y.length, f = secs(0.004); for (let i = 0; i < f; i++) { y[i]! *= i / f; y[n - 1 - i]! *= i / f; } const tail = Math.min(n, secs(0.12)); for (let i = 0; i < tail; i++) y[n - 1 - i]! *= Math.min(1, i / tail); return y; });
  const peak = Math.max(...sides.map((x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0))), k = 0.708 / peak, n = l.length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) b.writeInt16LE(Math.round(sides[c]![i]! * k * 32767), 44 + i * 4 + c * 2);
  return b;
}
mkdirSync(DIR, { recursive: true });
let total = 0;
const list = SOUNDS.map(({ id, name, category, make: build }, i) => { seed = 1000 + i * 77; const x = build(), b = wav(x); writeFileSync(join(DIR, `${id}.wav`), b); total += b.length; return { id, name, category, duration: Math.round((x[0].length / RATE) * 1000) / 1000 }; });
writeFileSync(join(DIR, 'daftar.json'), `${JSON.stringify(list, null, 1)}\n`);
console.log(`${list.length} efek suara dibuat di assets/sfx (${(total / 1e6).toFixed(1)} MB)`);
