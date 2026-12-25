/** Suara: perubahan kecepatan tidak boleh meleset dari gambar, pembersih derau tidak boleh menggeser suara. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DENOISE, Denoiser } from '../server/lib/denoise.ts';
import { RATE, Stretcher, type Timed } from '../server/lib/stretch.ts';
import { clipDuration, sourceAt } from '../shared/timeline.ts';

/** Jalankan satu tahap dengan potongan yang ukurannya ganjil, seperti dari pipa FFmpeg. */
function run(src: Float32Array, make: (emit: (p: Float32Array) => void) => { push(p: Float32Array): void; end(): void }): Float32Array {
  const parts: Float32Array[] = [], s = make((p) => parts.push(p.slice()));
  for (let i = 0; i < src.length; i += 7777 * 2) s.push(src.slice(i, i + 7777 * 2));
  s.end();
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const stereo = (seconds: number, f: (t: number, i: number) => number) => {
  const out = new Float32Array(Math.round(seconds * RATE) * 2);
  for (let i = 0; i < out.length / 2; i++) out[i * 2] = out[i * 2 + 1] = f(i / RATE, i);
  return out;
};
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; const i0 = Math.round(a * RATE) * 2, i1 = Math.round(b * RATE) * 2; for (let i = i0; i < i1; i++) s += x[i]! ** 2; return Math.sqrt(s / (i1 - i0)); };

const CASES: Record<string, Timed> = {
  'tetap 1,5x': { in: 0, out: 12, speed: 1.5, speedCurve: [] },
  'ramp pelan lalu cepat': { in: 2, out: 14, speed: 1, speedCurve: [{ t: 2, speed: 1 }, { t: 6, speed: 0.4 }, { t: 9, speed: 0.4 }, { t: 14, speed: 3 }] },
  'sangat pelan': { in: 1, out: 5, speed: 1, speedCurve: [{ t: 1, speed: 0.1 }, { t: 5, speed: 0.6 }] },
};
for (const [name, clip] of Object.entries(CASES)) test(`kecepatan ${name}: panjang tepat, klik jatuh di waktu gambar`, () => {
  const clicks = Array.from({ length: Math.floor(clip.out - clip.in) }, (_, i) => i + 0.5);
  const src = stereo(clip.out - clip.in, (t) => 0.05 * Math.sin(2 * Math.PI * 220 * t) + (clicks.some((c) => t >= c && t < c + 0.004) ? 0.8 : 0));
  const out = run(src, (e) => new Stretcher(clip, e));
  assert.equal(out.length / 2, Math.round(clipDuration(clip) * RATE));
  for (let i = 0; i < out.length / 2; i++) if (out[i * 2]! > 0.6) {
    const s = sourceAt(clip, i / RATE) - clip.in, off = Math.min(...clicks.map((c) => (s >= c && s < c + 0.004 ? 0 : Math.min(Math.abs(s - c), Math.abs(s - c - 0.004)))));
    assert.ok(off <= 0.033, `klik meleset ${(off * 1000).toFixed(1)} ms (waktu sumber)`);
  }
});
test('kecepatan 1x lewat kurva tidak mengubah suara', () => {
  const src = stereo(3, (t) => 0.4 * Math.sin(2 * Math.PI * 300 * t * (1 + t)));
  const out = run(src, (e) => new Stretcher({ in: 0, out: 3, speed: 1, speedCurve: [{ t: 0, speed: 1 }, { t: 3, speed: 1 }] }, e));
  assert.ok(out.every((v, i) => Math.abs(v - src[i]!) < 1e-6));
});

let seed = 7;
const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
test('pembersih tanpa pengurangan mengembalikan suara yang sama persis', () => {
  const src = stereo(2.013, () => 0.3 * noise()), out = run(src, (e) => new Denoiser({ floor: 0, low: 99 }, e));
  assert.equal(out.length, src.length);
  assert.ok(out.every((v, i) => Math.abs(v - src[i]!) < 1e-6));
});
test('pembersih mengecilkan derau tetapi menjaga nada', () => {
  // Nada menyala bergantian 0,5 dtk di atas desis.
  const on = (t: number) => t % 1 >= 0.5, tone = (t: number) => (on(t) ? 0.3 * Math.sin(2 * Math.PI * 800 * t) : 0);
  const src = stereo(6, (t) => tone(t) + 0.03 * noise()), out = run(src, (e) => new Denoiser(DENOISE.voice, e));
  assert.ok(rms(out, 4.15, 4.45) < rms(src, 4.15, 4.45) * 0.3, 'derau di jeda harus turun minimal 10 dB');
  assert.ok(rms(out, 4.6, 4.9) > rms(src, 4.6, 4.9) * 0.85, 'nada tidak boleh ikut hilang');
});
