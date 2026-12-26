/** Putar mundur dan gerak lambat halus: pemetaan waktu klip, dan isi media turunannya. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cameraAt } from '../shared/camera.ts';
import { slowFactor } from '../shared/derive.ts';
import { keyVolume } from '../shared/sound.ts';
import { applyOps, createProject, OpError } from '../shared/ops.ts';
import type { Derived, Media } from '../shared/project.ts';
import { layoutClips, sourceAt, speedAt } from '../shared/timeline.ts';

const DIR = (process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-derive-')));
const { deriveMedia } = await import('../server/lib/derive.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts'), { cancelJob, getJob } = await import('../server/lib/jobs.ts'), { DIR: FOLDERS } = await import('../server/lib/paths.ts');
const { importFile } = await import('../server/media.ts'), { getMedia } = await import('../server/lib/store.ts'), { mediaFile } = await import('../server/lib/mediadata.ts'), { opencl } = await gpu();

const media = (list: Record<string, Partial<Media>>) => (id: string) => (list[id] ? { kind: 'video' as const, duration: 60, is360: false, status: 'ready' as const, ...list[id] } : undefined);
const derived = (kind: Derived['kind'], start: number, end: number, factor = 1): Derived => ({ from: 'asli', kind, start, end, factor });
const LIST = media({ asli: {}, mundur: { duration: 12, derived: derived('reverse', 8, 20) }, halus: { duration: 12, derived: derived('smooth', 8, 20, 2) }, lain: {} });
const base = () => applyOps(createProject('t'), [
  { op: 'clip.add', clip: { id: 'k', mediaId: 'asli', in: 10, out: 16, camera: [{ t: 7, yaw: 0, pitch: 0, roll: 0, fov: 90, lens: 0, ease: 'linear' }, { t: 12, yaw: 20, pitch: 5, roll: 0, fov: 60, lens: 0, ease: 'hold' }, { t: 15, yaw: -10, pitch: 0, roll: 0, fov: 70, lens: 0, ease: 'smooth' }],
    speedCurve: [{ t: 10, speed: 1 }, { t: 13, speed: 0.4 }, { t: 16, speed: 2 }], censors: [{ id: 's', from: 11, to: 14, keys: [{ t: 11, yaw: 0, pitch: 0 }, { t: 14, yaw: 10, pitch: 4 }] }] } },
  { op: 'overlay.add', overlay: { id: 'o', type: 'text', text: 'x', start: 0, duration: 2, anchor: { clipId: 'k', keys: [{ t: 11, yaw: 1, pitch: 1 }, { t: 13, yaw: 9, pitch: 1 }] } } },
], LIST);

test('klip yang diputar mundur memakai bagian, kamera, kecepatan, dan sensor yang sama dari arah sebaliknya', () => {
  const p = base(), q = applyOps(p, [{ op: 'clip.source', id: 'k', mediaId: 'mundur' }], LIST), a = p.clips[0]!, b = q.clips[0]!;
  assert.deepEqual([b.mediaId, b.in, b.out], ['mundur', 4, 10]);
  for (const t of [10.2, 11, 13.4, 15.9]) {
    assert.ok(Math.abs(speedAt(a, t) - speedAt(b, 20 - t)) < 1e-6);
    if (t < 12 || t > 15) assert.ok(Math.abs(cameraAt(a.camera, t).yaw - cameraAt(b.camera, 20 - t).yaw) < 0.01, `kamera ${t}`);
  }
  assert.deepEqual([b.censors[0]!.from, b.censors[0]!.to, b.censors[0]!.keys.map((k) => k.t)], [6, 9, [6, 9]]);
  assert.deepEqual(q.overlays[0]!.anchor!.keys.map((k) => [k.t, k.yaw]), [[7, 9], [9, 1]]);
  assert.ok(Math.abs(layoutClips(p.clips)[0]!.duration - layoutClips(q.clips)[0]!.duration) < 1e-6, 'lamanya di timeline tetap');
  const back = applyOps(q, [{ op: 'clip.source', id: 'k', mediaId: 'asli' }], LIST).clips[0]!;
  assert.deepEqual([back.in, back.out, back.speedCurve], [a.in, a.out, a.speedCurve]);
  assert.deepEqual(back.camera.map((k) => [k.t, k.yaw]), a.camera.map((k) => [k.t, k.yaw]));
});

test('gerak lambat halus hanya menggeser waktu, dan titik sebelum awal file diringkas', () => {
  const p = base(), q = applyOps(p, [{ op: 'clip.source', id: 'k', mediaId: 'halus' }], LIST), a = p.clips[0]!, b = q.clips[0]!;
  assert.deepEqual([b.in, b.out], [2, 8]);
  assert.ok(b.camera.every((k) => k.t >= 0));
  for (const t of [10, 11.5, 14, 16]) assert.ok(Math.abs(cameraAt(a.camera, t).yaw - cameraAt(b.camera, t - 8).yaw) < 0.01, `kamera ${t}`);
  assert.ok(Math.abs(sourceAt(a, 3) - sourceAt(b, 3) - 8) < 1e-6);
  assert.throws(() => applyOps(p, [{ op: 'clip.source', id: 'k', mediaId: 'lain' }], LIST), OpError);
  assert.throws(() => applyOps(applyOps(createProject('t'), [{ op: 'clip.add', clip: { id: 'k', mediaId: 'asli', in: 30, out: 40 } }], LIST), [{ op: 'clip.source', id: 'k', mediaId: 'halus' }], LIST), /Buat ulang/);
});

test('suara ikut pindah ke media turunan: titik volume, mikrofon terpisah, dan suara yang dipisahkan', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} seharusnya ${b}`), to = (p: ReturnType<typeof base>, mediaId: string) => applyOps(p, [{ op: 'clip.source', id: 'k', mediaId }], LIST);
  const p = applyOps(base(), [{ op: 'clip.update', id: 'k', patch: { volumeKeys: [{ t: 4, v: 0 }, { t: 12, v: 1 }, { t: 15, v: 0.5 }], audioFrom: { mediaId: 'lain', offset: 3, rate: 1.0001 } } }], LIST), v = (c: { volumeKeys: { t: number; v: number }[] }, t: number) => keyVolume(c.volumeKeys, t);
  const back = to(p, 'mundur').clips[0]!, slow = to(p, 'halus').clips[0]!, mic = p.clips[0]!.audioFrom!;
  for (const t of [10, 11.5, 13, 16]) { near(v(back, 20 - t), v(p.clips[0]!, t)); near(v(slow, t - 8), v(p.clips[0]!, t)); near(slow.audioFrom!.offset + (t - 8) * mic.rate, mic.offset + t * mic.rate); }
  assert.equal(back.audioFrom, null);
  // Suara yang dipisahkan: pindah bersama gerak lambat, tetap maju saat gambarnya mundur, dan selalu ikut klipnya bergeser.
  const own = applyOps(p, [{ op: 'clip.update', id: 'k', patch: { audioFrom: null } }, { op: 'clip.detachAudio', id: 'k', newId: 's' }], LIST), a = own.audio[0]!;
  const s = to(own, 'halus').audio[0]!, r = to(own, 'mundur');
  near(s.in, a.in - 8); assert.deepEqual([s.mediaId, s.start, s.duration], ['halus', a.start, a.duration]);
  assert.deepEqual(r.audio[0], a);
  const moved = applyOps(r, [{ op: 'clip.add', clip: { id: 'x', mediaId: 'lain', in: 0, out: 4 }, index: 0 }], LIST).audio[0]!;
  near(moved.start, a.start + 4); near(moved.in, a.in);
  const again = to(to(own, 'halus'), 'asli').audio[0]!;
  near(again.in, a.in); assert.equal(again.mediaId, 'asli');
  for (const t of [10, 12, 14]) near(v(applyOps(r, [{ op: 'clip.attachAudio', id: 'k' }], LIST).clips[0]!, 20 - t), v(p.clips[0]!, t));
});

test('banyaknya gambar antara mengikuti kecepatan, fps rekaman, dan fps proyek', () => {
  const clip = (speed: number, speedCurve: { t: number; speed: number }[] = []) => ({ in: 0, out: 10, speed, speedCurve });
  assert.equal(slowFactor(clip(1), 30, 30), 1);
  assert.equal(slowFactor(clip(1), 29.97, 30), 1);
  assert.equal(slowFactor(clip(0.5), 30, 30), 2);
  assert.equal(slowFactor(clip(0.5), 60, 30), 1);
  assert.equal(slowFactor(clip(0.25), 30, 30), 4);
  assert.equal(slowFactor(clip(1, [{ t: 0, speed: 2 }, { t: 5, speed: 0.4 }, { t: 10, speed: 2 }]), 30, 30), 3);
  assert.equal(slowFactor(clip(0.1), 24, 60), 8);
});

/** Kotak terang yang berjalan ke kanan 4 piksel per frame, dengan adegan lain sesudah frame 45. */
test('media turunan berisi frame yang tepat, juga di pergantian adegan', { skip: !opencl && 'GPU dengan OpenCL tidak ada' }, async () => {
  const file = join(DIR, 'jalan.mp4');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', "color=0x303030:s=640x360:r=30:d=2", '-f', 'lavfi', '-i', 'color=0xe0e0e0:s=64x64:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=300:d=1', '-f', 'lavfi', '-i', 'sine=f=900:d=2', '-filter_complex', "[0][1]overlay=x='60+n*4':y=140:eval=frame,noise=alls=8:allf=0,drawbox=x=0:y=0:w=iw:h=ih:c=0x806040@1:t=fill:enable='gte(n,45)'[v];[2]apad=whole_dur=2[a]", '-map', '[v]', '-map', '[a]', '-map', '3:a', '-c:v', 'libx264', '-qp', '10', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-c:a', 'aac', file] });
  const m = await importFile(file, { wait: true });
  const make = async (o: Parameters<typeof deriveMedia>[1]) => { const j = deriveMedia(m, o); while (['queued', 'running'].includes(getJob(j.id).status)) await new Promise((r) => setTimeout(r, 50)); const end = getJob(j.id); assert.equal(end.status, 'done', end.error); return getMedia((end.result as { mediaId: string }).mediaId); };
  /** Letak kotak (piksel dari kiri) tiap frame; NaN = adegan kedua. */
  const boxes = async (x: Media) => { const px: Buffer[] = []; await ffmpeg({ args: ['-i', x.path, '-vf', 'crop=640:32:0:156,scale=640:1:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1'], onStdout: (b) => px.push(b) }); const all = Buffer.concat(px); return Array.from({ length: all.length / 640 }, (_, i) => { const row = all.subarray(i * 640, (i + 1) * 640); if (row[620]! > 70) return NaN; let s = 0, w = 0; row.forEach((v, k) => { if (v > 130) { s += k; w++; } }); return s / w - 31.5; }); };
  const real = await boxes(m);
  const back = await make({ kind: 'reverse', start: 0, end: 2, factor: 1, sound: true, ai: false }), a = await boxes(back);
  assert.equal(back.frames, 60);
  assert.ok(a.slice(0, 15).every(Number.isNaN), 'adegan kedua sekarang di depan');
  a.slice(15).forEach((x, i) => assert.ok(Math.abs(x - real[44 - i]!) < 1.5, `mundur frame ${15 + i}: ${x}`));
  // Nadanya hanya ada di detik pertama, jadi sesudah dibalik ada di detik kedua.
  const pcm: Buffer[] = [];
  await ffmpeg({ args: ['-i', mediaFile(back.id, 'audio.m4a'), '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], onStdout: (b) => pcm.push(b) });
  const s = Buffer.concat(pcm), loud = (t: number) => Math.max(...Array.from({ length: 400 }, (_, i) => Math.abs(s.readInt16LE((Math.round(t * 8000) + i) * 2))));
  assert.ok(loud(0.5) < 200 && loud(1.5) > 1000, `${loud(0.5)} ${loud(1.5)}`);
  const slow = await make({ kind: 'smooth', start: 1, end: 2, factor: 3, sound: true, ai: false }), first = Math.round(slow.derived!.start * 30), b = await boxes(slow);
  // Rekaman ini punya dua jalur suara (seperti OBS); pilihan jalur di klipnya harus tetap berlaku.
  assert.deepEqual([m, back, slow].map((x) => x.audioTracks?.length), [2, 2, 2]);
  assert.equal(slow.frames, Math.round((slow.derived!.end - slow.derived!.start) * 30) * 3);
  b.forEach((x, i) => { const f = first + i / 3; if (f >= 45) assert.ok(Number.isNaN(x), `frame ${f} adegan kedua`); else assert.ok(Math.abs(x - (real[0]! + Math.min(44, f) * 4)) < 2.5, `frame ${f}: ${x}`); });
  assert.equal(getMedia((getJob(deriveMedia(m, { kind: 'reverse', start: 0.5, end: 1.5, factor: 1, sound: true, ai: false }).id).result as { mediaId: string } | undefined)?.mediaId ?? back.id).id, back.id);
});
test('membatalkan tidak meninggalkan folder kerja maupun video setengah jadi', { skip: !opencl && 'GPU dengan OpenCL tidak ada' }, async () => {
  const file = join(DIR, 'batal.mp4');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file] });
  const m = await importFile(file, { wait: true }), work = () => readdirSync(FOLDERS.render).filter((f) => f.startsWith('turunan-')), uploads = readdirSync(FOLDERS.uploads).length;
  const j = deriveMedia(m, { kind: 'smooth', start: 0, end: 8, factor: 2, sound: false, ai: false });
  while (!work().some((d) => readdirSync(join(FOLDERS.render, d)).length >= 2)) { assert.notEqual(getJob(j.id).status, 'done'); await new Promise((r) => setTimeout(r, 10)); }
  cancelJob(j.id);
  while (getJob(j.id).status === 'running') await new Promise((r) => setTimeout(r, 10));
  assert.equal(getJob(j.id).status, 'cancelled');
  assert.deepEqual([work(), readdirSync(FOLDERS.uploads).length], [[], uploads]);
});
