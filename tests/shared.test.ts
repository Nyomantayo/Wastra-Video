import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraAt, maxFov, projectionRadius, screenToAngles, viewRotation } from '../shared/camera.ts';
import { apply } from '../shared/math.ts';
import { applyOps, createProject, OpError, type OpInput } from '../shared/ops.ts';
import { Project, type CameraKeyframe } from '../shared/project.ts';
import { duckAt, soundsOf } from '../shared/sound.ts';
import { clipsAt, frontAt, fronts, layoutClips, overlayState, projectDuration } from '../shared/timeline.ts';

const media = (id: string) => ({
  pano: { kind: 'insv' as const, duration: 20, is360: true, status: 'ready' as const },
  flat: { kind: 'video' as const, duration: 10, is360: false, status: 'ready' as const },
  lagu: { kind: 'audio' as const, duration: 30, is360: false, status: 'ready' as const },
})[id];
const run = (p: Project, ...ops: OpInput[]) => applyOps(p, ops, media);
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const key = (t: number, yaw: number, ease: CameraKeyframe['ease'] = 'smooth'): CameraKeyframe => ({ t, yaw, pitch: 0, roll: 0, fov: 90, lens: 0, ease });
const base = () => run(createProject('uji'), { op: 'clip.add', clip: { id: 'a', mediaId: 'pano', in: 0, out: 10 } }, { op: 'clip.add', clip: { id: 'b', mediaId: 'flat', in: 2, out: 8, speed: 2, transition: { type: 'dissolve', duration: 1 } } });

test('susunan klip: kecepatan dan transisi memengaruhi posisi', () => {
  const p = base(), [a, b] = layoutClips(p.clips);
  near(a!.end, 10); near(b!.start, 9); near(b!.end, 12); near(projectDuration(p), 12);
  const at = clipsAt(layoutClips(p.clips), 9.5);
  assert.equal(at.from?.clip.id, 'a'); assert.equal(at.to?.clip.id, 'b'); near(at.mix, 0.5);
});
test('transisi dibatasi separuh klip terpendek', () => {
  const p = run(base(), { op: 'clip.update', id: 'b', patch: { transition: { duration: 5 } } });
  near(layoutClips(p.clips)[1]!.transition, 1.5);
});
test('potong klip menjaga pandangan kamera di kedua sisi', () => {
  let p = run(base(), { op: 'clip.update', id: 'a', patch: { camera: [key(0, 0), key(10, 100)] } });
  const before = cameraAt(p.clips[0]!.camera, 4).yaw;
  p = run(p, { op: 'clip.split', id: 'a', at: 4, newId: 'a2' });
  assert.deepEqual(p.clips.map((c) => c.id), ['a', 'a2', 'b']);
  near(cameraAt(p.clips[0]!.camera, 4).yaw, before); near(cameraAt(p.clips[1]!.camera, 4).yaw, before);
  near(projectDuration(p), 12);
  assert.throws(() => run(p, { op: 'clip.split', id: 'a', at: 11 }), OpError);
});
test('patch tidak mengembalikan field lain ke nilai bawaan', () => {
  const p = run(base(), { op: 'clip.update', id: 'a', patch: { grade: { exposure: 1.5 }, volume: 0.2 } }, { op: 'clip.update', id: 'a', patch: { grade: { contrast: 1.2 } } });
  assert.equal(p.clips[0]!.grade.exposure, 1.5); assert.equal(p.clips[0]!.grade.contrast, 1.2); assert.equal(p.clips[0]!.volume, 0.2); assert.equal(p.clips[1]!.speed, 2);
});
test('jenis transisi bisa diganti tanpa mengubah durasinya, dan sebaliknya', () => {
  let p = run(base(), { op: 'clip.update', id: 'b', patch: { transition: { type: 'wipeleft' } } });
  assert.deepEqual(p.clips[1]!.transition, { type: 'wipeleft', duration: 1 });
  p = run(p, { op: 'clip.update', id: 'b', patch: { transition: { duration: 0.4 } } }, { op: 'project.update', canvas: { background: { type: 'blur', amount: 0.3 } } });
  assert.deepEqual(p.clips[1]!.transition, { type: 'wipeleft', duration: 0.4 });
  assert.deepEqual(p.canvas.background, { type: 'blur', amount: 0.3 });
});
test('operasi gagal memberi pesan jelas dan tidak mengubah proyek asal', () => {
  const p = base(), copy = structuredClone(p);
  for (const op of [
    { op: 'clip.add', clip: { mediaId: 'lagu', in: 0, out: 5 } }, { op: 'clip.add', clip: { mediaId: 'tidakada', in: 0, out: 5 } }, { op: 'clip.update', id: 'a', patch: { in: 15 } },
    { op: 'clip.update', id: 'a', patch: { salah: 1 } }, { op: 'camera.set', id: 'tidakada', key: key(3, 0) }, { op: 'clip.update', id: 'a', patch: { fx: { blur: 3 } } }, { op: 'entah' },
  ] as unknown as OpInput[]) assert.throws(() => run(p, op), OpError);
  assert.deepEqual(p, copy);
});
test('kamera halus tidak melampaui keyframe dan melewati nilainya', () => {
  const k = [key(0, 0), key(1, 10), key(2, 10), key(3, 90, 'hold'), key(4, 0)];
  for (let t = 0; t <= 3; t += 0.05) { const y = cameraAt(k, t).yaw; assert.ok(y >= -1e-9 && y <= 90 + 1e-9); }
  near(cameraAt(k, 1).yaw, 10); near(cameraAt(k, 1.5).yaw, 10); near(cameraAt(k, 3.9).yaw, 90); near(cameraAt(k, 5).yaw, 0);
});
test('proyeksi: titik layar kembali ke arah yang benar', () => {
  for (const cam of [{ yaw: 30, pitch: 20, roll: 0, fov: 90, lens: 0 }, { yaw: -100, pitch: -40, roll: 0, fov: 200, lens: 1 }]) {
    const c = screenToAngles(0, 0, cam);
    near(c.yaw, cam.yaw, 1e-4); near(c.pitch, cam.pitch, 1e-4);
  }
  const edge = screenToAngles(1, 0, { yaw: 0, pitch: 0, roll: 0, fov: 90, lens: 0 });
  near(edge.yaw, 45, 1e-4);
  assert.ok(Number.isFinite(projectionRadius(340, 0)) && maxFov(0) < 180 && maxFov(1) > 330);
});
test('konvensi arah: yaw + ke kanan, pitch + ke atas (y ke bawah)', () => {
  const right = apply(viewRotation({ yaw: 90, pitch: 0, roll: 0 }, 'off', null, 0, 30), [0, 0, 1]), up = apply(viewRotation({ yaw: 0, pitch: 90, roll: 0 }, 'off', null, 0, 30), [0, 0, 1]);
  near(right[0], 1); near(up[1], -1);
});
test('ducking dan animasi overlay', () => {
  const p = run(base(), { op: 'audio.add', item: { id: 'v', kind: 'voice', mediaId: 'lagu', start: 2, duration: 3 } }, { op: 'project.update', ducking: { amount: 1 } });
  // Proyek lama tidak punya pengaturan baru: mengecil sepanjang balok voice over dengan peralihan 0,35 dtk.
  const { ducking, ...rest } = p, old = Project.parse({ ...rest, ducking: { enabled: ducking.enabled, amount: ducking.amount } }), { duck } = soundsOf(old, () => ({ duration: 60, hasAudio: true })), g = (t: number) => duckAt(duck, 'music', t);
  near(g(0), 1); near(g(3), 0.1); near(g(5.175), 0.55, 1e-3); near(g(1.825), 0.55, 1e-3); near(duckAt(duck, 'voice', 3), 1);
  const o = run(p, { op: 'overlay.add', overlay: { id: 'o', type: 'text', text: 'Halo', start: 1, duration: 2 } }).overlays[0]!;
  assert.equal(overlayState(o, 0.9).visible, false); near(overlayState(o, 2).alpha, 1); assert.ok(overlayState(o, 1.1).alpha < 0.5);
});
test('arah depan hasil 360 diam, kecuali klip yang diatur ikut menoleh', () => {
  const p = run(base(), { op: 'clip.update', id: 'a', patch: { camera: [key(0, 20, 'linear'), key(10, 120, 'linear')] } }), still = p.clips[0]!, turning = { ...still, turnFront: true }, at = fronts(p.clips).get('a')!;
  near(frontAt(still, at, 5), 20); near(frontAt(turning, at, 0), 20); near(frontAt(turning, at, 5), 70);
  // Sesudah dibelah, arahnya tetap menyambung di kedua sisi potongan.
  const cut = run(run(p, { op: 'clip.update', id: 'a', patch: { turnFront: true } }), { op: 'clip.split', id: 'a', at: 4, newId: 'a2' }).clips, f = fronts(cut);
  near(frontAt(cut[0]!, f.get('a')!, 4), frontAt(cut[1]!, f.get('a2')!, 4));
});
test('id yang sudah dipakai ditolak, supaya menghapus satu tidak ikut menghapus yang lain', () => {
  const p = run(base(), { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'satu', start: 0, duration: 2 } }, { op: 'audio.add', item: { id: 's', mediaId: 'lagu', start: 0, duration: 4 } }, { op: 'marker.add', marker: { id: 'm', t: 1 } });
  const twice: OpInput[] = [
    { op: 'clip.add', clip: { id: 'a', mediaId: 'pano', in: 0, out: 2 } }, { op: 'clip.split', id: 'a', at: 3, newId: 'b' }, { op: 'clip.duplicate', id: 'a', newId: 'a' },
    { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'dua', start: 3, duration: 2 } }, { op: 'audio.add', item: { id: 's', mediaId: 'lagu', start: 5, duration: 4 } }, { op: 'marker.add', marker: { id: 'm', t: 2 } },
  ];
  for (const o of twice) assert.throws(() => run(p, o), (e: Error) => e instanceof OpError && /sudah dipakai/.test(e.message), JSON.stringify(o));
  assert.equal(run(p, { op: 'clip.remove', id: 'a' }, { op: 'clip.add', clip: { id: 'a', mediaId: 'flat', in: 0, out: 2 } }).clips.length, 2, 'id yang sudah kosong boleh dipakai lagi');
});
