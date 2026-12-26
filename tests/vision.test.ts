/** Bagian TypeScript dari fitur penglihatan: warna otomatis dan penyusun video, dengan data buatan. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutClips } from '../shared/timeline.ts';
import { calmPath, camera, cutTimes, dropSubject, plan, share, type Footage, type Sample, type Style, type Subject } from '../server/lib/vision/autoedit.ts';
import { applyLuma, autoGrade, combine, measure } from '../server/lib/vision/grade.ts';

const grid = { beats: Array.from({ length: 200 }, (_, i) => i * 0.5), strong: Array.from({ length: 50 }, (_, i) => i * 2) };
const seen = (o: Partial<Subject> = {}): Subject => ({ kind: 'face', yaw: 40, pitch: -10, size: 20, tall: 26, score: 0.93, ...o });
function footage(id: string, duration: number, subjectAt: (t: number) => Subject[] = () => [], o: Partial<Footage['media']> = {}): Footage {
  const samples: Sample[] = Array.from({ length: Math.floor(duration / 1.5) }, (_, i) => { const t = (i + 0.5) * 1.5; return { t, sharp: 100 + i, light: 0.4, move: 3, shake: 5, sectors: Array.from({ length: 16 }, (_, k) => (k === 12 ? 9 : 1)), subjects: subjectAt(t) }; });
  return { media: { id, name: `${id}.insv`, kind: 'insv', is360: true, duration, ...o }, samples, loud: samples.map(() => 0.5) };
}
const clipsOf = (shots: ReturnType<typeof plan>) => layoutClips(shots.map((s) => ({ in: s.in, out: s.out, speed: 1, speedCurve: [], transition: s.transition }) as never));

test('potongan jatuh tepat di ketukan dan tidak terlalu pendek', () => {
  for (const style of ['santai', 'energik', 'sinematik'] as Style[]) {
    const cuts = cutTimes(60, style, grid);
    assert.equal(cuts[0], 0);
    assert.equal(cuts.at(-1), 60);
    for (const [i, t] of cuts.slice(1, -1).entries()) { assert.ok(Math.abs(t * 2 - Math.round(t * 2)) < 1e-9, `${style}: ${t} di luar ketukan`); assert.ok(t - cuts[i]! >= 1); }
  }
  assert.ok(cutTimes(60, 'energik', grid).length > 2 * cutTimes(60, 'santai', grid).length);
  assert.ok(cutTimes(30, 'santai', { beats: [], strong: [] }).length > 3, 'tanpa ketukan memakai tempo tetap');
});
test('pembagian potongan: semua rekaman kebagian, yang panjang lebih banyak', () => {
  assert.deepEqual(share(2, [10, 1, 1], [9, 9, 9]).filter(Boolean).length, 2);
  const n = share(12, [Math.sqrt(600), Math.sqrt(60), Math.sqrt(60)], [99, 99, 99]);
  assert.equal(n.reduce((a, b) => a + b), 12);
  assert.ok(n[0]! > n[1]! && n[1]! >= 1 && n[2]! >= 1);
  assert.deepEqual(share(9, [1, 1], [2, 3]), [2, 3]);
});
test('rencana: panjang sesuai, di dalam rekaman, tidak ada bagian yang dipakai dua kali', () => {
  for (const style of ['santai', 'energik', 'sinematik'] as Style[]) for (const [want, list] of [[60, [footage('a', 90), footage('b', 40), footage('c', 300)]], [30, [footage('a', 25), footage('b', 25)]], [60, [footage('a', 25), footage('b', 25)]], [10, [footage('a', 6)]]] as const) {
    const shots = plan([...list], want, style, grid), total = clipsOf(shots).at(-1)!.end, room = list.reduce((s, f) => s + f.media.duration, 0);
    assert.ok(total <= want + 0.5 && total > Math.min(want, room) * 0.75, `${style} ${want}: ${total}`);
    for (const [i, s] of shots.entries()) {
      const f = list.find((x) => x.media === s.media)!;
      assert.ok(s.in >= 0 && s.out <= f.media.duration + 1e-6 && s.out - s.in > 0.5, `${style} ${s.in}-${s.out}`);
      for (const o of shots.slice(i + 1)) if (o.media === s.media) assert.ok(o.in >= s.out - 1e-6);
    }
  }
});
test('potongan memilih saat ada wajah, dan yang salah kenal sekilas diabaikan', () => {
  const [s] = plan([footage('a', 60, (t) => (t > 30 && t < 42 ? [seen()] : []))], 6, 'santai', null);
  assert.ok(s!.in > 28 && s!.out < 44 && s!.subject?.kind === 'face');
  assert.ok(s!.reasons.includes('wajah terlihat jelas'));
  const [g] = plan([footage('a', 60, (t) => (t > 30 && t < 31.6 ? [seen({ score: 0.7 })] : []))], 6, 'santai', null);
  assert.equal(g!.subject, null);
  assert.ok(Math.abs(g!.look - 101.25) < 23, `arah paling ramai ${g!.look}`);
});
test('orang dibidik di wajahnya', () => {
  const body = seen({ kind: 'person', yaw: 42, pitch: -40, size: 45, tall: 70, score: 0.95 }), [s] = plan([footage('a', 20, () => [body, seen({ size: 6, tall: 8 })])], 6, 'energik', null);
  assert.equal(s!.subject!.pitch, -10);
});
test('kamera: berurutan, di dalam potongan, sudut wajar; video biasa tanpa kamera', () => {
  const shots = plan([footage('a', 60, () => [seen()])], 20, 'santai', null);
  for (const [n, s] of shots.entries()) for (const path of [null, [0, 1, 2, 3, 4, 5].map((k) => ({ t: s.in + (k / 5) * (s.out - s.in), yaw: 170 + 12 * k, pitch: -10 }))]) {
    const keys = camera(s, 'santai', n, path);
    assert.ok(keys.length >= 2 && Math.abs(keys[0]!.t - s.in) < 0.01);
    for (const [i, k] of keys.entries()) { assert.ok(k.fov >= 10 && k.fov <= 340 && Math.abs(k.pitch) <= 90); if (i) assert.ok(k.t > keys[i - 1]!.t); }
  }
  dropSubject(shots[0]!);
  assert.ok(!shots[0]!.reasons.includes('wajah terlihat jelas') && camera(shots[0]!, 'santai', 1, null).length === 2);
  assert.deepEqual(camera({ ...shots[0]!, media: { ...shots[0]!.media, is360: false } }, 'santai', 0, null), []);
  const calm = calmPath(Array.from({ length: 21 }, (_, i) => ({ t: i / 4, yaw: 350 + i * 2 + (i % 2 ? 3 : -3), pitch: 0 })), 0.9), step = calm.slice(1).map((p, i) => p.yaw - calm[i]!.yaw);
  assert.ok(step.every((d) => d > 0), 'getaran hilang, arah tetap menerus melewati 360');
});
test('foto ikut disusun', () => {
  const photo: Footage = { media: { id: 'f', name: 'foto.jpg', kind: 'image', is360: false, duration: 0 }, samples: [], loud: [] };
  const shots = plan([photo, footage('a', 40)], 20, 'santai', null);
  assert.equal(shots.filter((s) => s.media.kind === 'image').length, 1);
  assert.deepEqual(shots[0]!.reasons, ['foto']);
});

/** Gambar buatan: tangga abu-abu dari `lo` ke `hi`, dengan geseran warna. */
function image(lo: number, hi: number, cast: [number, number, number] = [0, 0, 0]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(160 * 90 * 4);
  for (let i = 0; i < 160 * 90; i++) { const v = lo + ((hi - lo) * (i % 160)) / 159; px.set([v + cast[0], v + cast[1], v + cast[2], 255], i * 4); }
  return px;
}
test('warna otomatis: gelap diangkat, terang diturunkan, yang sudah pas nyaris tidak diubah', () => {
  const dark = autoGrade(combine([measure(image(5, 110))])), bright = autoGrade(combine([measure(image(120, 255))])), good = autoGrade(combine([measure(image(8, 245))]));
  assert.ok(dark.exposure > 1.05, JSON.stringify(dark));
  assert.ok(bright.exposure < 1 || bright.highlights < 0, JSON.stringify(bright));
  assert.ok(Math.abs(good.exposure - 1) < 0.12, JSON.stringify(good));
  for (const g of [dark, bright, good]) for (const y of [0, 0.25, 0.5, 0.75, 1]) assert.ok(applyLuma(y, g) >= -0.01 && applyLuma(y, g) <= 1.01);
});
test('warna otomatis: gambar kebiruan dihangatkan, kemerahan didinginkan, dan selalu secukupnya', () => {
  const blue = autoGrade(measure(image(20, 200, [-14, 0, 22]))), warm = autoGrade(measure(image(20, 200, [22, 0, -14])));
  // Pembetulannya kini berupa pengali per warna (color.white), bukan geseran suhu.
  assert.ok(blue.white && blue.white[0] > 1.02 && blue.white[2] < 0.98 && warm.white && warm.white[0] < 0.98 && warm.white[2] > 1.02, `${blue.white} ${warm.white}`);
  for (const v of [...blue.white, ...warm.white]) assert.ok(v > 0.7 && v < 1.4, `${v}`);
  assert.equal(autoGrade(measure(image(20, 200))).white, null);
});
