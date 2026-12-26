/** Suara AI: lisensi tiap suara, rentang kecepatan, dan daftar berkasnya. Hanya tes terakhir yang memakai Python dan model, dan dilewati bila belum dipasang. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ownSpeed, SUPERTONIC_FILES, SUPERTONIC_URL, SUPERTONIC_VOICES } from '../server/lib/supertonic.ts';
import { stopTts, synthesize, ttsStatus, voiceInfo } from '../server/lib/tts.ts';

test('lisensi suara: berbayar, non-komersial, dan tidak diketahui tidak tertukar', () => {
  for (const v of SUPERTONIC_VOICES) assert.equal(voiceInfo(v.id).paid, true, v.id);
  assert.equal(voiceInfo('id_ID-news_tts-medium').paid, false);
  assert.equal(voiceInfo('en_US-kristin-medium').paid, true);
  const own = voiceInfo('jv_ID-buatan-low');
  assert.deepEqual([own.paid, own.lang, own.label], [null, 'jv-ID', 'jv_ID-buatan-low']);
});

test('kecepatan ke model dibatasi, sisanya dimampatkan tanpa melewati batas atempo', () => {
  for (const s of [0.5, 0.7, 0.8, 1, 1.2, 1.6, 2]) {
    const own = ownSpeed(s), rest = s / own;
    assert.ok(own >= 0.8 && own <= 1.2, `${s}`);
    assert.ok(rest >= 0.5 && rest <= 2, `${s}`);
    if (s >= 0.8 && s <= 1.2) assert.equal(rest, 1);
  }
});

test('setiap suara punya berkas gayanya, dan semua unduhan terkunci pada satu versi dengan checksum', () => {
  for (const v of SUPERTONIC_VOICES) assert.ok(SUPERTONIC_FILES.some((f) => f.name === `voice_styles/${v.style}.json`), v.id);
  assert.match(SUPERTONIC_URL, /\/resolve\/[0-9a-f]{40}\/$/);
  for (const f of SUPERTONIC_FILES) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.size > 0); }
  assert.equal(new Set(SUPERTONIC_FILES.map((f) => f.sha256)).size, SUPERTONIC_FILES.length);
});

const { ready } = await ttsStatus();
test('suara yang diminta tepat saat mesinnya dimatikan karena menganggur tetap jadi', { skip: !ready && 'Suara AI belum dipasang', timeout: 100_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wastra-suara-')), say = (n: number) => synthesize('Selamat pagi.', { outFile: join(dir, `${n}.wav`) });
  try { await say(1); stopTts(); assert.ok((await say(2)).duration > 0.3); } finally { stopTts(); }
});
