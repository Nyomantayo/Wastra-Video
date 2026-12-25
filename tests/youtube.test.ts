/** Paket YouTube dan teks otomatis: aturan bab, SRT, dan pemotongan teks. Tidak memakai FFmpeg atau model. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
process.env.EDITOR_WORKSPACE ??= mkdtempSync(join(tmpdir(), 'editor360-uji-'));
const { chapterTime, youtubeChapters } = await import('../server/features/youtube.ts');
const { alignScript, alignWords, buildCaptions, captionLimit, parseSrt, toSrt } = await import('../server/lib/captions.ts');
const { dropPhantoms, groupSpans } = await import('../server/lib/whisper.ts');

test('bab: selalu mulai 0:00, minimal 3, minimal 10 detik', () => {
  const ok = youtubeChapters([{ t: 40, name: 'Pantai' }, { t: 3, name: 'Berangkat' }, { t: 20, name: 'Makan' }, { t: 25, name: 'Kopi' }], 90, 'Pembuka');
  assert.deepEqual(ok.chapters, [{ t: 0, name: 'Berangkat' }, { t: 20, name: 'Makan' }, { t: 40, name: 'Pantai' }]);
  assert.match(ok.problem!, /Kopi/);
  assert.deepEqual(youtubeChapters([{ t: 30, name: 'A' }, { t: 60, name: 'B' }], 90, 'Pembuka').chapters.map((c) => c.name), ['Pembuka', 'A', 'B']);
  const few = youtubeChapters([{ t: 0, name: 'A' }, { t: 60, name: 'B' }], 90, 'Pembuka');
  assert.equal(few.chapters.length, 0);
  assert.match(few.problem!, /minimal 3 bab/);
  assert.deepEqual(youtubeChapters([], 90, 'Pembuka'), { chapters: [], problem: null });
  assert.deepEqual([0, 75, 3725].map(chapterTime), ['0:00', '1:15', '1:02:05']);
});

test('SRT: membaca variasi umum dan hasilnya sama setelah ditulis ulang', () => {
  const items = parseSrt('\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Halo</i>\r\nsemua\r\n2\r\n00:00:03.5 --> 00:00:05.250 align:start\r\n{\\an8}Apa kabar?\r\n\r\n');
  assert.deepEqual(items, [{ start: 1, end: 2.5, text: 'Halo semua' }, { start: 3.5, end: 5.25, text: 'Apa kabar?' }]);
  assert.deepEqual(parseSrt(toSrt(items)), items);
  assert.deepEqual(parseSrt('WEBVTT\n\n01:02.000 --> 01:04.000\nPendek'), [{ start: 62, end: 64, text: 'Pendek' }]);
  assert.throws(() => parseSrt('bukan srt'), /SRT|srt/);
});

const say = (text: string, start = 0, each = 0.35) => text.split(' ').map((t, i) => ({ text: t, start: start + i * each, end: start + (i + 1) * each - 0.02 }));
test('teks dipotong di akhir kalimat, tidak terlalu panjang, dan tidak bertumpuk', () => {
  const words = [...say('Hari ini kita jalan-jalan ke pantai yang indah.'), ...say('Tiket masuknya murah sekali dan jaraknya cuma sebentar dari pusat kota, jadi cocok untuk keluarga yang mau santai seharian.', 3.4)];
  const caps = buildCaptions(words, 60);
  assert.equal(caps.map((c) => c.text).join(' '), words.map((w) => w.text).join(' '));
  assert.equal(caps[0]!.text, 'Hari ini kita jalan-jalan ke pantai yang indah.');
  caps.forEach((c, i) => {
    assert.ok(c.text.length <= 60 && c.end > c.start && c.end - c.start <= 8);
    assert.equal(c.wordStarts!.length, c.text.split(' ').length);
    assert.ok(!/ (di|ke|yang|dan|dari|untuk)$/.test(c.text), c.text);
    if (caps[i + 1]) assert.ok(c.end <= caps[i + 1]!.start + 1e-6);
  });
  const wide = captionLimit({ width: 1920, height: 1080 }, { size: 0.05, style: 'klasik' }), tall = captionLimit({ width: 1080, height: 1920 }, { size: 0.05, style: 'klasik' });
  assert.ok(tall < wide && wide <= 84);
});
test('waktu kata mengikuti jeda yang terdengar', () => {
  const w = alignWords(['Halo', 'semua,', 'apa', 'kabar?'], 0, 4, 'id', [{ start: 0.2, end: 1.2 }, { start: 2.5, end: 3.4 }]);
  assert.ok(Math.abs(w[0]!.start - 0.2) < 0.01 && Math.abs(w[2]!.start - 2.5) < 0.01 && Math.abs(w[3]!.end - 3.4) < 0.01);
  const s = alignScript('Satu dua. Tiga empat!', [{ start: 0.1, duration: 1 }, { start: 1.5, duration: 1 }], 'id')!;
  assert.equal(s[2]!.start, 1.5);
  assert.equal(alignScript('Satu dua.', [{ start: 0, duration: 1 }, { start: 1, duration: 1 }], 'id'), null);
});
test('kalimat hantu Whisper dibuang, ucapan asli disimpan', () => {
  const all = [{ start: 0, end: 25, text: 'Terima kasih telah menonton!' }, { start: 0, end: 2, text: '*musik*' }, { start: 3, end: 5, text: 'Belum nih kakak, sekarang mau ngetes' }, { start: 6, end: 7, text: 'Terima kasih.' }];
  assert.deepEqual(dropPhantoms(all, (s) => Math.min(6, s.end - s.start)).map((s) => s.text), ['Belum nih kakak, sekarang mau ngetes', 'Terima kasih.']);
  assert.deepEqual(groupSpans([{ start: 0, end: 5 }, { start: 5.5, end: 10 }, { start: 14, end: 70 }]).map((s) => [s.start, s.end]), [[0, 10], [14, 42], [42, 70]]);
});

test('teks otomatis tidak mencampur voice over dengan ucapan di klip, dan berhenti di akhir video', () => {
  const say = (text: string, at: number, by: string) => text.split(' ').map((w, i) => ({ text: w, start: at + i * 0.3, end: at + i * 0.3 + 0.28, by }));
  const caps = buildCaptions([...say('tunggu dulu', 0, 'clip'), ...say('Motor diparkir rapi di sini', 0.6, 'aud_1'), ...say('panas kan', 2.1, 'clip')], 60, 2.8);
  assert.deepEqual(caps.map((c) => c.text), ['tunggu dulu', 'Motor diparkir rapi di sini', 'panas kan']);
  assert.equal(caps.at(-1)!.end, 2.8);
});
