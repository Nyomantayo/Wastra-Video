/** Teks otomatis dua bahasa: pembagian baris, waktu yang tetap, file subtitle, dan tampilannya. Modelnya diganti tiruan. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { captionAt } from '../shared/layers.ts';
import { applyOps, createProject } from '../shared/ops.ts';
import { drawCaption, type TextContext } from '../shared/text.ts';
process.env.EDITOR_WORKSPACE ??= mkdtempSync(join(tmpdir(), 'editor360-uji-'));
const { captionText, parseSrt, toSrt, toVtt } = await import('../server/lib/captions.ts');
const { groupLines, spread, translateLines } = await import('../server/lib/translate.ts');
const { plainIndonesian } = await import('../server/lib/slang.ts');

const LINES = ['Kemarin saya', 'beli kamera ini', 'di toko.', 'Hasilnya bagus', 'sekali.'];
test('jumlah barisnya selalu kembali sama', async () => {
  const asked: string[] = [], good = await translateLines(LINES, 'en', async (p) => { asked.push(p); return p.split('\n\n')[1]!.split(' || ').map((x) => x.toUpperCase()).join(' || '); });
  assert.deepEqual(good, LINES.map((x) => x.toUpperCase())); assert.equal(asked.length, 1);
  // Model yang selalu menggabungkan baris: kalimatnya diterjemahkan utuh, lalu dibagi lagi. Tidak ada kata yang hilang atau pindah kalimat.
  const merged = await translateLines(LINES, 'en', async (p) => (p.includes('||') ? 'semuanya jadi satu' : p.includes('Hasilnya') ? 'The result is very good.' : 'Yesterday I bought this camera at a store.'));
  assert.equal(merged.length, 5); assert.equal(merged.slice(0, 3).join(' '), 'Yesterday I bought this camera at a store.'); assert.equal(merged.slice(3).join(' '), 'The result is very good.');
  assert.ok(merged.every(Boolean));
  // Jawaban kosong atau mengulang-ulang: tulisan aslinya dipakai, bukan sampah.
  assert.deepEqual(await translateLines(['Halo'], 'en', async () => 'la '.repeat(200)), ['Halo']);
  assert.deepEqual(await translateLines(['12:30', '♪'], 'en', async () => { throw new Error('tidak perlu ditanya'); }), ['12:30', '♪']);
});
test('kelompok baris berhenti di akhir kalimat dan memuat semuanya', () => {
  const many = Array.from({ length: 50 }, (_, i) => (i % 5 === 4 ? `kata ${i}.` : `kata ${i}`)), groups = groupLines(many);
  assert.deepEqual(groups.flatMap(([a, b]) => many.slice(a, b)), many);
  assert.ok(groups.slice(0, -1).every(([, b]) => many[b - 1]!.endsWith('.'))); assert.ok(groups.every(([a, b]) => b - a <= 16));
  assert.deepEqual(groupLines([]), []);
  assert.deepEqual(spread('satu dua', ['a', 'b', 'c']), null);
  assert.deepEqual(spread('one two three four', ['aaaa', 'bbbb']), ['one two', 'three four']);
});
test('bahasa lisan dibakukan sebelum diterjemahkan', () => {
  assert.equal(plainIndonesian('Gue nggak nyangka bakal serame ini'), 'Saya tidak nyangka akan seramai ini');
  assert.equal(plainIndonesian('Abis ini kita masuk ke gua, airnya abis'), 'Setelah ini kita masuk ke gua, airnya habis');
  assert.equal(plainIndonesian('Pemandangannya indah.'), 'Pemandangannya indah.');
});

const project = () => applyOps(createProject('uji', { width: 1280, height: 720 }), [
  { op: 'captions.set', items: [{ id: 'a', start: 1, end: 2, text: 'Halo semua', translation: 'Hi all', wordStarts: [1, 1.5] }, { id: 'b', start: 2, end: 3, text: 'A < B & C' }] }, { op: 'captions.update', patch: { second: 'en' } },
], () => undefined);
test('SRT dan VTT untuk tiap bahasa, waktunya sama', () => {
  const { items } = project().captions;
  assert.deepEqual(parseSrt(toSrt(captionText(items, 'second'))).map((c) => [c.start, c.end, c.text]), [[1, 2, 'Hi all'], [2, 3, 'A < B & C']]);
  assert.match(toSrt(captionText(items, 'both')), /00:00:01,000 --> 00:00:02,000\nHalo semua\nHi all\n/);
  const vtt = toVtt(captionText(items, 'main'));
  assert.match(vtt, /^WEBVTT\n\n00:00:01\.000 --> 00:00:02\.000\nHalo semua\n\n/); assert.match(vtt, /A &lt; B &amp; C/);
  assert.deepEqual(parseSrt(vtt).map((c) => c.text), ['Halo semua', 'A < B & C']);
});
test('mengubah tulisan asli membuang terjemahan lama; menggeser waktunya tidak', () => {
  const edit = (patch: Record<string, unknown>) => applyOps(project(), [{ op: 'caption.update', id: 'a', patch }], () => undefined).captions.items[0]!;
  assert.equal(edit({ start: 0.5 }).translation, 'Hi all'); assert.equal(edit({ text: 'Halo dunia' }).translation, undefined);
  assert.equal(edit({ text: 'Halo dunia', translation: 'Hi world' }).translation, 'Hi world'); assert.ok(!('translation' in edit({ translation: '' })));
});
test('yang tampil: asli, terjemahan, atau keduanya', () => {
  const p = project(), at = (show: 'main' | 'second' | 'both', t: number) => { const c = captionAt({ ...p.captions, show }, t)!; return [c.item.text, c.below, c.word]; };
  assert.deepEqual(at('main', 1.6), ['Halo semua', '', 1]); assert.deepEqual(at('second', 1.2), ['Hi all', '', 0]); assert.deepEqual(at('both', 1.6), ['Halo semua', 'Hi all', 1]);
  assert.deepEqual(at('both', 2.5).slice(0, 2), ['A < B & C', '']);
  const ctx = createCanvas(1280, 720).getContext('2d') as unknown as TextContext, one = drawCaption(ctx, p.captions, 'Halo semua', 0, 1280, 720), two = drawCaption(ctx, { ...p.captions, y: 0.95 }, 'Halo semua', 0, 1280, 720, undefined, 'Hi all');
  assert.deepEqual(two.lines, ['Halo semua', 'Hi all']); assert.ok(two.height > one.height * 1.5); assert.ok(two.y + two.height <= 720);
});
