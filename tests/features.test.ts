/** Logika panel fitur v2 yang tidak butuh browser: jalur kamera, ketukan, teks otomatis, dan versi Shorts. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, createProject, type OpInput } from '../shared/ops.ts';
import { cameraAt } from '../shared/camera.ts';
import { Clip, type CaptionItem, type Media } from '../shared/project.ts';
import { layoutClips, pointAt } from '../shared/timeline.ts';
import { gapAt, mergeOps, parseTime, splitOps, splitWord } from '../web/src/features/captions/edit.ts';
import { aimAt, followable, layoutOps, lead } from '../web/src/features/shorts/shorts.ts';
import { followCamera, followError, roomToFollow, thin } from '../web/src/features/smart/path.ts';
import { beatsOnTimeline, snapCuts } from '../web/src/features/sound/beats.ts';

const VIEW = { yaw: 170, pitch: 5, roll: 0, fov: 100, lens: 0 };
const wobble = (i: number) => Math.sin(i * 91.7) * 0.6;
const track = (f: (t: number) => [number, number], seconds = 25) => Array.from({ length: seconds * 30 }, (_, i) => { const t = i / 30, [yaw, pitch] = f(t); return { t, yaw: ((((yaw + wobble(i) + 180) % 360) + 360) % 360) - 180, pitch: pitch + wobble(i + 50) }; });
const media = (id: string) => ({ id, kind: id === 'gambar' ? 'image' : 'insv', duration: 25, is360: id !== 'gambar', status: 'ready', width: 3840, height: 3840 }) as unknown as Media;
const build = (ops: OpInput[]) => applyOps(createProject('Uji'), ops, media);

test('kamera mengikuti objek dengan sedikit keyframe, juga saat melewati arah belakang', () => {
  const keys = track((t) => [160 + 60 * Math.sin(t / 5), -8 + 4 * Math.sin(t / 3)]), cam = followCamera(keys, VIEW);
  assert.ok(cam.length > 2 && cam.length <= 12, `${cam.length} keyframe`);
  assert.ok(followError(cam, keys) < 9, `meleset ${followError(cam, keys)}`);
  assert.ok(cam.every((k) => k.fov === 100 && k.ease === 'smooth'));
  assert.ok(cam.every((k, i) => !i || Math.abs(k.yaw - cam[i - 1]!.yaw) < 180), 'tidak ada putaran balik');
  assert.ok(Math.abs(cam[0]!.yaw - VIEW.yaw) < 180, 'mulai dari putaran terdekat dengan pandangan sekarang');
});
test('bingkai tegak video biasa mengikuti orang seperti juru kamera', () => {
  const m = { id: 'v', is360: false, width: 1920, height: 1080 } as Media, clip = Clip.parse({ id: 'c', mediaId: 'v', in: 0, out: 20 }), room = roomToFollow(clip, m, 1080, 1920), view = room.view({ yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0 }), seen = 31.6;
  const keys = (f: (t: number) => number) => Array.from({ length: 200 }, (_, i) => ({ t: i / 10, yaw: f(i / 10) + wobble(i), pitch: 0 }));
  // Berdiri dan bergoyang sedikit: bingkai diam. Berjalan melintas: diam dulu, lalu ikut, dan berhenti sebelum tepi rekaman.
  assert.equal(room.camera(keys((t) => 10 + 1.5 * Math.sin(t)), view, 'normal').length, 1);
  const walk = keys((t) => Math.min(48, Math.max(-20, -20 + (t - 5) * 7))), cam = room.camera(walk, view, 'normal'), x = Array.from({ length: 600 }, (_, i) => cameraAt(cam, i / 30).yaw);
  assert.ok(cam.length <= 12, `${cam.length} keyframe`);
  assert.ok(Math.max(...x) <= 50 - seen / 2 + 0.05, 'tidak melewati tepi rekaman');
  assert.ok(Math.abs(x[100]! - x[0]!) < 1, 'diam selama orangnya diam');
  for (const k of walk) if (k.yaw < 50 - seen / 2) assert.ok(Math.abs(cameraAt(cam, k.t).yaw - k.yaw) < seen * 0.14, `detik ${k.t}`);
  const push = Math.max(...x.slice(2).map((v, i) => Math.abs(v - 2 * x[i + 1]! + x[i]!) * 900));
  assert.ok(push < 25, `percepatan ${push}`);
  assert.equal(roomToFollow(clip, { ...m, width: 1080, height: 1920 }, 1080, 1920).view(view).fov, 72);
});
test('versi Shorts memilih orang yang paling menonjol', () => {
  const at = (kind: 'person' | 'face', yaw: number, size: number, score: number) => ({ kind, yaw, pitch: 0, size, score });
  assert.equal(lead([at('person', -40, 6, 0.9), at('person', 5, 14, 0.85), at('face', 5, 4, 0.95), at('person', 0, 30, 0.3)])!.spot.size, 14);
  assert.equal(lead([at('face', 0, 5, 0.6)]), null);
  const flat = { kind: 'video', is360: false } as Media, clip = Clip.parse({ id: 'c', mediaId: 'v', in: 0, out: 5 });
  assert.deepEqual([followable(clip, flat), followable({ ...clip, camera: [cameraAt([], 0), cameraAt([], 1)] as never }, flat), followable(clip, { ...flat, is360: true })], [true, false, false]);
});
test('objek yang diam menghasilkan satu pandangan tetap', () => assert.equal(followCamera(track(() => [20, 0]), VIEW).length, 1));
test('penyederhanaan jalur sensor tetap menempel', () => {
  const keys = track((t) => [175 + 20 * Math.sin(t), 5 * Math.cos(t)]), slim = thin(keys, 0.25);
  for (const k of keys) { const p = pointAt(slim, k.t), d = ((((p.yaw - k.yaw + 180) % 360) + 360) % 360) - 180; assert.ok(Math.hypot(d, p.pitch - k.pitch) < 0.3); }
});

test('potongan jatuh di ketukan tanpa pergeseran menumpuk', () => {
  const beats = beatsOnTimeline({ start: 0.2, in: 1, duration: 40, loop: true }, 24, Array.from({ length: 48 }, (_, i) => i / 2));
  const p = build([
    { op: 'clip.add', clip: { mediaId: 'a', in: 0, out: 3.31 } }, { op: 'clip.add', clip: { mediaId: 'a', in: 5, out: 9.17, speed: 2 } },
    { op: 'clip.add', clip: { mediaId: 'a', in: 1, out: 8.4, transition: { type: 'dissolve', duration: 0.8 }, speedCurve: [{ t: 1, speed: 1 }, { t: 5, speed: 3 }] } }, { op: 'clip.add', clip: { mediaId: 'a', in: 2, out: 6 } },
  ]);
  const cuts = (q: typeof p) => layoutClips(q.clips).slice(1).map((x) => x.start + x.transition / 2), plan = snapCuts(p.clips, beats, () => 25), q = applyOps(p, plan.ops, media), was = cuts(p);
  cuts(q).forEach((t, i) => { assert.ok(Math.min(...beats.map((b) => Math.abs(b - t))) < 0.002); assert.ok(Math.abs(t - was[i]!) <= 0.2501); });
  assert.equal(snapCuts(q.clips, beats, () => 25).moved, 0);
});

const cap = (o: Partial<CaptionItem>): CaptionItem => ({ id: 'c1', start: 1, end: 3, text: 'satu dua tiga empat', ...o });
test('memisah dan menggabung teks mempertahankan waktu tiap kata', () => {
  const c = cap({ wordStarts: [1, 1.4, 2, 2.6] }), cut = splitOps(c, splitWord(c, { caret: 9 }))!;
  const p = build([{ op: 'captions.set', items: [c] }, ...cut.ops]), [a, b] = p.captions.items;
  assert.deepEqual([a!.text, a!.end, a!.wordStarts, b!.text, b!.start, b!.wordStarts], ['satu dua', 2, [1, 1.4], 'tiga empat', 2, [2, 2.6]]);
  const back = applyOps(p, mergeOps(a!, b!), media).captions.items;
  assert.equal(back.length, 1);
  assert.deepEqual([back[0]!.text, back[0]!.start, back[0]!.end, back[0]!.wordStarts], [c.text, 1, 3, c.wordStarts]);
  assert.equal(splitOps(cap({ text: 'satu' }), 1), null);
});
test('teks baru hanya di celah yang cukup', () => {
  const list = [cap({}), cap({ id: 'c2', start: 4, end: 5 })];
  assert.equal(gapAt(list, 2, 10), null);
  assert.deepEqual(gapAt(list, 3, 10), { start: 3, end: 4 });
  assert.equal(gapAt(list, 3.8, 10), null);
  assert.deepEqual([parseTime('1:02,5'), parseTime('7'), parseTime('x')], [62.5, 7, null]);
});

test('versi Shorts: tegak, tujuan video biasa, tulisan naik dan tidak bertumpuk', () => {
  const p = build([
    { op: 'project.update', output: '360' }, { op: 'clip.add', clip: { mediaId: 'a', in: 0, out: 5 } },
    { op: 'overlay.add', overlay: { type: 'text', text: 'Judul', start: 0, duration: 3, x: 0.3, y: 0.9 } }, { op: 'captions.set', items: [cap({})] },
  ]);
  const q = applyOps(p, layoutOps(p, media), media);
  assert.deepEqual([q.canvas.width, q.canvas.height, q.output, q.overlays[0]!.x], [1080, 1920, 'flat', 0.5]);
  assert.ok(q.captions.y <= 0.7 && q.captions.y - q.overlays[0]!.y > 0.1);
});
test('kamera Shorts memilih orang di dalam bingkai, bukan yang di belakang', () => {
  const who = (yaw: number, size: number) => ({ kind: 'person' as const, yaw, pitch: 0, size, score: 0.9 });
  assert.equal(aimAt({ ...VIEW, yaw: 0, pitch: 0 }, [who(20, 9), who(170, 40)], 16 / 9)?.yaw, 20);
  assert.equal(aimAt({ ...VIEW, yaw: 0, pitch: 0 }, [who(170, 40)], 16 / 9), null);
});
