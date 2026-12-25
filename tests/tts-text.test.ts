import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bacaAngka, normalizeEnglish, normalizeIndonesian as id, splitSegments, terbilang } from '../server/lib/tts-text.ts';

test('terbilang', () => {
  const cases: [number, string][] = [[0, 'nol'], [11, 'sebelas'], [12, 'dua belas'], [20, 'dua puluh'], [100, 'seratus'], [115, 'seratus lima belas'], [360, 'tiga ratus enam puluh'], [1000, 'seribu'], [1945, 'seribu sembilan ratus empat puluh lima'],
    [2026, 'dua ribu dua puluh enam'], [25000, 'dua puluh lima ribu'], [101000, 'seratus satu ribu'], [1_250_000, 'satu juta dua ratus lima puluh ribu'], [2e9, 'dua miliar'], [3e12, 'tiga triliun']];
  for (const [n, w] of cases) assert.equal(terbilang(n), w);
});

test('format angka Indonesia', () => {
  assert.equal(bacaAngka('25.000'), 'dua puluh lima ribu');
  assert.equal(bacaAngka('1.250.000'), 'satu juta dua ratus lima puluh ribu');
  assert.equal(bacaAngka('3,5'), 'tiga koma lima');
  assert.equal(bacaAngka('3.14'), 'tiga koma satu empat');
  assert.equal(bacaAngka('0,125'), 'nol koma satu dua lima');
  assert.equal(bacaAngka('25,000'), 'dua puluh lima ribu');
  assert.equal(bacaAngka('007'), 'nol nol tujuh');
});

test('normalisasi naskah Indonesia', () => {
  const cases: [string, string][] = [
    ['Tiketnya Rp 25.000 per orang.', 'Tiketnya dua puluh lima ribu rupiah per orang.'],
    ['Harga Rp1,5 juta, diskon 50%!', 'Harga satu koma lima juta rupiah, diskon lima puluh persen!'],
    ['Rp 10-15 ribu saja', 'sepuluh sampai lima belas ribu rupiah saja'],
    ['Rp15rb atau Rp2jt', 'lima belas ribu rupiah atau dua juta rupiah'],
    ['Jaraknya 12,5 km dari kota, kecepatan 60 km/jam.', 'Jaraknya dua belas koma lima kilometer dari kota, kecepatan enam puluh kilometer per jam.'],
    ['Ada pantai, gunung, dll. Seru banget!', 'Ada pantai, gunung, dan lain-lain. Seru banget!'],
    ['pasir, ombak, dll. yang indah', 'pasir, ombak, dan lain-lain yang indah'],
    ['Makan & minum', 'Makan dan minum'],
    ['Pada 17/08/2026 kami tiba', 'Pada tujuh belas Agustus dua ribu dua puluh enam kami tiba'],
    ['Tanggal 14 Agustus 2026.', 'Tanggal empat belas Agustus dua ribu dua puluh enam.'],
    ['Mulai pukul 14.30 WITA', 'Mulai pukul empat belas lewat tiga puluh WITA'],
    ['Buka pkl. 08.00-17.00', 'Buka pukul delapan sampai tujuh belas'],
    ['Suhunya 25°C, malam -3 °C', 'Suhunya dua puluh lima derajat Celsius, malam minus tiga derajat Celsius'],
    ['Video 360 ini', 'Video tiga ratus enam puluh ini'],
    ['hari ke-3 dan ke-1', 'hari ketiga dan pertama'],
    ['sekitar 10-15 menit', 'sekitar sepuluh sampai lima belas menit'],
    ['tahun 1990-an', 'tahun seribu sembilan ratus sembilan puluhan'],
    ['Hubungi 0812-3456-7890 ya', 'Hubungi nol delapan satu dua tiga empat lima enam tujuh delapan sembilan nol ya'],
    ['Kamera X5 merekam 8K', 'Kamera X lima merekam delapan K'],
    ['tempat yg indah utk keluarga', 'tempat yang indah untuk keluarga'],
    ['Jl. Sudirman No. 5', 'Jalan Sudirman nomor lima'],
    ['pria/wanita, 1/2 porsi, 3/4 jam', 'pria atau wanita, setengah porsi, tiga perempat jam'],
    ['Wow 😍🔥 keren **banget**', 'Wow keren banget'],
    ['ketinggian 1.717 mdpl', 'ketinggian seribu tujuh ratus tujuh belas meter di atas permukaan laut'],
    ['Halo guys, like & subscribe channel ini', 'Halo gais, laik dan sabskraib cenel ini'],
    ['Akhir weekend di pantai', 'Akhir wiken di pantai'],
    ['luas 5 m2', 'luas lima meter persegi'],
    ['Naik 3x lipat', 'Naik tiga kali lipat'],
    ['Tunggu... jangan pergi', 'Tunggu, jangan pergi'],
    ['kunjungi wisata.id sekarang', 'kunjungi wisata titik id sekarang'],
    ['[[phoneme]] $(rm)', 'phoneme $(rm)'],
  ];
  for (const [a, b] of cases) assert.equal(id(a), b, a);
  assert.doesNotMatch(id('Total 1.234.567,89 dari 98765432109876543210 unit; 3:45, 7.5, 12/13/14 — 5m & 6 l'), /\d/);
});

test('normalisasi Inggris', () => {
  assert.equal(normalizeEnglish('Rock & roll, 50% off, 5 km away'), 'Rock and roll, 50 percent off, 5 kilometers away');
});

test('potong per kalimat dengan jeda', () => {
  const s = splitSegments('Halo semua. Apa kabar?\n\nKita mulai!');
  assert.deepEqual(s.map((x) => x.text), ['Halo semua.', 'Apa kabar?', 'Kita mulai!']);
  assert.ok(s[1]!.pause > s[0]!.pause);
  const long = splitSegments(`${'kata panjang sekali, '.repeat(40)}selesai.`);
  assert.ok(long.length > 2 && long.every((x) => x.text.length <= 260));
  assert.deepEqual(splitSegments(' ... \n !!'), []);
});
