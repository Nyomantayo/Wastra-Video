/** Ketukan: tempo, letak ketukan, dan hitungan "satu" pada irama buatan yang jawabannya diketahui. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BEAT_RATE, findBeats } from '../server/lib/beats.ts';

function drums(bpm: number, offset: number, seconds: number): Float32Array {
  const x = new Float32Array(Math.round(seconds * BEAT_RATE)), beat = 60 / bpm;
  let seed = 5;
  const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
  for (let k = 0; offset + k * beat < seconds - 0.3; k++) {
    const at = Math.round((offset + k * beat) * BEAT_RATE), one = k % 4 === 0;
    for (let i = 0; i < 4000; i++) { const t = i / BEAT_RATE; x[at + i]! += (one ? 0.8 : 0.25) * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t / 0.08) + 0.25 * noise() * Math.exp(-t / 0.02); }
  }
  return x;
}
for (const [bpm, offset] of [[96, 0.5], [128, 0.2]] as const) test(`irama ${bpm} BPM`, async () => {
  const b = await findBeats(drums(bpm, offset, 30)), beat = 60 / bpm;
  assert.ok(Math.abs(b.bpm - bpm) < 0.6, `terbaca ${b.bpm}`);
  for (const t of b.beats) { const k = Math.round((t - offset) / beat); assert.ok(Math.abs(t - offset - k * beat) < 0.025, `ketukan ${t} meleset`); }
  assert.ok(b.beats.length >= Math.floor(29 / beat) - 2);
  assert.ok(b.strong.every((t) => Math.round((t - offset) / beat) % 4 === 0), 'hitungan satu salah');
});
test('hening tidak menghasilkan ketukan', async () => assert.deepEqual(await findBeats(new Float32Array(BEAT_RATE * 5)), { bpm: 0, beats: [], strong: [] }));
test('daftar efek suara cocok dengan filenya', () => {
  const dir = new URL('../assets/sfx/', import.meta.url), list = JSON.parse(readFileSync(new URL('daftar.json', dir), 'utf8')) as { id: string }[];
  assert.ok(list.length >= 20 && new Set(list.map((s) => s.id)).size === list.length);
  for (const s of list) assert.ok(existsSync(new URL(`${s.id}.wav`, dir)), s.id);
});
