import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anglesToScreen, screenToAngles } from '../shared/camera.ts';
import { anchorPoint, captionAt, censorBlock, censorsFor, wordTimes } from '../shared/layers.ts';
import { cameraMove, MOVES } from '../shared/moves.ts';
import { applyOps, createProject, OpError, type OpInput } from '../shared/ops.ts';
import { Clip, LOOKS, Overlay, type Media } from '../shared/project.ts';
import { clipDuration, layoutClips, pointAt, sourceAt, speedAt, toSourceTime, toTimelineTime } from '../shared/timeline.ts';

const media = (id: string) => ({
  m1: { kind: 'insv', duration: 30, is360: true, status: 'ready', width: 3840, height: 3840 },
  v1: { kind: 'video', duration: 20, is360: false, status: 'ready', width: 1920, height: 1080 },
  g1: { kind: 'image', duration: 0, is360: false, status: 'ready', width: 800, height: 600 },
} as unknown as Record<string, Media>)[id];
const clip = (o: Partial<Clip> = {}) => Clip.parse({ id: 'c1', mediaId: 'm1', in: 2, out: 12, ...o });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} seharusnya ${b}`);
const run = (ops: OpInput[], p = createProject('uji')) => applyOps(p, ops, media);

test('kurva kecepatan: waktu bolak-balik dan durasi cocok', () => {
  for (const speedCurve of [[{ t: 0, speed: 1 }, { t: 30, speed: 4 }], [{ t: 4, speed: 1 }, { t: 6, speed: 0.25 }, { t: 8, speed: 8 }], [{ t: 5, speed: 2 }]]) {
    const c = clip({ speedCurve }), d = clipDuration(c), p = layoutClips([c])[0]!;
    near(sourceAt(c, 0), 2);
    near(sourceAt(c, d), 12, 1e-5);
    for (let t = 0; t <= d; t += d / 17) near(toTimelineTime(p, toSourceTime(p, t)), t, 1e-6);
    // Bandingkan dengan integral numerik.
    let sum = 0;
    for (let i = 0; i < 20000; i++) sum += 10 / 20000 / speedAt(c, 2 + ((i + 0.5) * 10) / 20000);
    near(d, sum, 1e-3);
  }
  near(clipDuration(clip({ speed: 2 })), 5);
});

test('memotong klip berkurva tidak mengubah durasi total', () => {
  const p = run([{ op: 'clip.add', clip: { id: 'c1', mediaId: 'm1', in: 2, out: 12, speedCurve: [{ t: 3, speed: 1 }, { t: 9, speed: 5 }] } }]);
  const total = clipDuration(p.clips[0]!), q = run([{ op: 'clip.split', id: 'c1', at: total * 0.4 }], p);
  assert.equal(q.clips.length, 2);
  near(q.clips.reduce((s, c) => s + clipDuration(c), 0), total, 1e-6);
});

test('pointAt memilih putaran terpendek', () => {
  const keys = [{ t: 0, yaw: 170, pitch: 0 }, { t: 2, yaw: -170, pitch: 20 }];
  const p = pointAt(keys, 1);
  near(p.yaw, 180); near(p.pitch, 10);
  assert.equal(pointAt(keys, -5).yaw, 170);
  assert.equal(pointAt(keys, 9).yaw, -170);
});

test('anglesToScreen adalah kebalikan screenToAngles', () => {
  for (const cam of [{ yaw: 30, pitch: -20, roll: 10, fov: 100, lens: 0 }, { yaw: -150, pitch: 60, roll: 0, fov: 220, lens: 1 }, { yaw: 0, pitch: 0, roll: 0, fov: 150, lens: 0.6 }])
    for (const [x, y] of [[0, 0], [0.5, 0.2], [-0.8, 0.5]] as const) {
      const a = screenToAngles(x, y, cam), s = anglesToScreen(a.yaw, a.pitch, cam);
      assert.ok(s.visible); near(s.x, x, 1e-6); near(s.y, y, 1e-6);
    }
  assert.equal(anglesToScreen(180, 0, { yaw: 0, pitch: 0, roll: 0, fov: 90, lens: 0 }).visible, false);
});

test('jangkar mengikuti kamera, bertahan setelah klip dipotong, dan hilang di rekaman lain', () => {
  let p = run([
    { op: 'clip.add', clip: { id: 'c1', mediaId: 'm1', in: 0, out: 10 } },
    { op: 'clip.add', clip: { id: 'c2', mediaId: 'v1', in: 0, out: 5 } },
    { op: 'overlay.add', overlay: { id: 'o1', type: 'text', text: 'Hai', start: 0, duration: 15, anchor: { clipId: 'c1', keys: [{ t: 0, yaw: 0, pitch: 0 }, { t: 10, yaw: 40, pitch: 0 }] } } },
  ]);
  const at = (t: number) => anchorPoint(p.overlays[0]!, layoutClips(p.clips), t, media, 1920, 1080)!;
  near(at(0).x, 960); near(at(0).y, 540);
  const before = at(7).x;
  assert.ok(before > 1100);
  p = run([{ op: 'clip.split', id: 'c1', at: 5 }], p);
  near(at(7).x, before, 1e-6);
  p = run([{ op: 'clip.remove', id: 'c1' }], p);
  assert.equal(p.overlays[0]!.anchor!.clipId, p.clips[0]!.id);
  assert.equal(at(8).visible, false);
});

test('sensor: arah pada layar benar, jendela waktu berlaku, dan video kecil mewarisinya', () => {
  const c = clip({ censors: [{ id: 's', name: '', shape: 'circle', size: 20, from: 3, to: 5, keys: [{ t: 0, yaw: 0, pitch: 0 }] }] });
  assert.deepEqual(censorBlock(c.censors, 2, [1, 0, 0, 0, 1, 0, 0, 0, 1]), []);
  const b = censorBlock(c.censors, 4, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.equal(b.length, 8);
  near(b[2]!, 1); near(b[3]!, 1); near(b[6]!, Math.tan(Math.PI / 18));
  assert.equal(censorsFor([c, { ...c, id: 'c2' }], 'm1').length, 1);
  assert.equal(censorsFor([c], 'v1').length, 0);
});

test('teks otomatis: urutan, kata aktif, dan validasi', () => {
  let p = run([{ op: 'captions.set', items: [{ start: 4, end: 6, text: 'kedua' }, { id: 'a', start: 0, end: 3, text: 'satu dua tiga' }] }]);
  assert.deepEqual(p.captions.items.map((x) => x.start), [0, 4]);
  assert.equal(captionAt(p.captions, 0.01)!.word, 0);
  assert.equal(captionAt(p.captions, 2.99)!.word, 2);
  assert.equal(captionAt(p.captions, 3.5), null);
  p = run([{ op: 'caption.update', id: 'a', patch: { wordStarts: [0, 0.2, 0.4] } }], p);
  assert.deepEqual(wordTimes(p.captions.items[0]!), [0, 0.2, 0.4]);
  assert.throws(() => run([{ op: 'caption.update', id: 'a', patch: { end: 0 } }], p), OpError);
  assert.equal(run([{ op: 'captions.update', patch: { style: 'sorot' } }], p).captions.items.length, 2);
});

test('penanda ketukan diganti tanpa menghapus bab', () => {
  const p = run([{ op: 'marker.add', marker: { t: 3, name: 'Bab', kind: 'chapter' } }, { op: 'markers.set', kind: 'beat', items: [{ t: 2 }, { t: 1 }] }, { op: 'markers.set', kind: 'beat', items: [{ t: 5 }] }]);
  assert.deepEqual(p.markers.map((m) => [m.kind, m.t]), [['chapter', 3], ['beat', 5]]);
});

test('video kecil dibatasi oleh panjang rekaman dan jenis media diperiksa', () => {
  const p = run([{ op: 'overlay.add', overlay: { type: 'video', mediaId: 'v1', in: 15, start: 0, duration: 60 } }]);
  near(p.overlays[0]!.duration, 5);
  assert.throws(() => run([{ op: 'overlay.add', overlay: { type: 'video', mediaId: 'g1', start: 0, duration: 3 } }]), OpError);
  assert.throws(() => run([{ op: 'overlay.add', overlay: { type: 'video', mediaId: 'v1', in: 99, start: 0, duration: 3 } }]), OpError);
});

test('semua filter siap pakai berisi nilai yang sah', () => {
  for (const [name, l] of Object.entries(LOOKS)) assert.ok(Clip.shape.grade.unwrap().safeParse({ ...l.grade }).success, name);
  assert.ok(Overlay.safeParse({ id: 'x', type: 'text', text: 'a', start: 0, duration: 1 }).success);
});

test('gerakan kamera siap pakai menghasilkan keyframe sah di dalam klip', () => {
  const c = clip({ camera: [{ t: 0, yaw: 25, pitch: 5, roll: 0, fov: 90, lens: 0, ease: 'smooth' }] });
  for (const name of Object.keys(MOVES)) {
    const camera = cameraMove(name, c), p = run([{ op: 'clip.add', clip: { ...c, camera } }]);
    assert.equal(p.clips[0]!.camera.length, camera.length, name);
    assert.ok(camera.every((k) => k.t >= c.in - 1e-9 && k.t <= c.out + 1e-9), name);
  }
  assert.equal(cameraMove('planet-masuk', c).at(-1)!.yaw, 25);
});

test('klip panjang dibagi per 20 detik tanpa celah atau tumpang tindih', async () => {
  const { pieces } = await import('../server/render.ts');
  const p = run([{ op: 'clip.add', clip: { id: 'a', mediaId: 'm1', in: 0, out: 30, speed: 0.5 } }, { op: 'clip.add', clip: { id: 'b', mediaId: 'v1', in: 0, out: 20, transition: { type: 'dissolve', duration: 1 } } }]);
  const { list, frames } = pieces(p);
  let at = 0;
  for (const x of list) { assert.equal(x.from, at); assert.ok(x.count > 0 && x.count <= 600); at += x.count; }
  assert.equal(at, frames);
  assert.equal(frames, 79 * 30);
});
