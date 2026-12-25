/** Penghalus goyangan rekaman biasa, koreksi lensa, dan kurva kecepatan siap pakai. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyOps, createProject } from '../shared/ops.ts';
import { Clip, type Media } from '../shared/project.ts';
import { SPEED_PRESETS, speedKeys } from '../shared/speed.ts';
import { autoCrop, holdAt, smoothPath, STEADY_HEAD, STEADY_STRIDE, STEADY_VERSION, steadied, tautPath, turned } from '../shared/steady.ts';
import { bend, provideShake, unbend, warpOf } from '../shared/warp.ts';
import { calmPoint, flatLook, flatToFrame, frameToFlat } from '../shared/layers.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-steady-'));
const { corners, follow, pyramid } = await import('../server/lib/flow.ts'), { centred, fitTurn } = await import('../server/lib/turn.ts'), { mend, scenes, unroll } = await import('../server/lib/shake.ts');

const FPS = 30, F = 0.8, TALL = 9 / 16;
/** Rekaman buatan: kamera menoleh pelan ke kanan sambil digoyang tangan. */
function shaky(n: number, o: { readout?: number; cut?: number; shake?: number } = {}): Float32Array {
  const d = new Float32Array(STEADY_HEAD + n * STEADY_STRIDE), s = o.shake ?? 1;
  d.set([STEADY_VERSION, n, F, o.readout ?? 0, TALL]);
  const at = (i: number) => [0.006 * s * Math.sin(i * 0.9) + 0.01 * s * Math.sin(i * 0.31), 0.004 * i + 0.007 * s * Math.sin(i * 1.3 + 1) + 0.012 * s * Math.sin(i * 0.23), 0.004 * s * Math.sin(i * 0.7)];
  for (let i = 1; i < n; i++) { const a = at(i - 1), b = at(i); d.set(i === o.cut ? [0, 0, 0, 0, 0] : [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!, 0, 1], STEADY_HEAD + i * STEADY_STRIDE); }
  return d;
}
/** Sentakan gambar antarframe pada hasil: titik di tengah layar diikuti dari frame ke frame. */
function jerk(d: Float32Array, steady: { mode: 'off' | 'smooth' | 'still'; amount: number; crop: number | null }): number {
  const n = d[1]!, step: number[][] = [], w = (i: number) => { const h = holdAt(d, steady, i / FPS, FPS); return { size: 1, gx: 0, gy: 0, bulge: 0, zoom: 1, turn: h?.turn ?? turned([0, 0, 0], 0, F), roll: [0, 0, 0] as [number, number, number], f: F }; };
  for (let i = 1; i < n; i++) {
    const [x, y] = bend(w(i - 1), 0, 0), [u, v] = steadied(turned(d.subarray(STEADY_HEAD + i * STEADY_STRIDE), 0, F), [0, 0, 0], F, x, y);
    step.push(unbend(w(i), u, v));
  }
  let s = 0;
  for (let i = 1; i < step.length; i++) s += (step[i]![0]! - step[i - 1]![0]!) ** 2 + (step[i]![1]! - step[i - 1]![1]!) ** 2;
  return Math.sqrt(s / step.length);
}
const corner = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, -0.5], [0.5, 0]] as const;
const video = { id: 'm', kind: 'video', width: 1920, height: 1080, fps: FPS, is360: false } as const;

test('jalur halus tidak pernah keluar dari lorongnya, dan tali kencang diam selama bisa', () => {
  const n = 600, path = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.8) * 0.4 + (i > 300 ? (i - 300) * 0.05 : 0)), lo = path.map((v) => v - 1), hi = path.map((v) => v + 1);
  const smooth = smoothPath(path, 40, lo, hi), bend2 = (p: Float64Array) => p.reduce((s, _, i) => (i < 2 ? s : s + (p[i]! - 2 * p[i - 1]! + p[i - 2]!) ** 2), 0);
  assert.ok(smooth.every((v, i) => v >= lo[i]! - 1e-9 && v <= hi[i]! + 1e-9));
  assert.ok(bend2(smooth) < bend2(path) / 1e4, 'jauh lebih halus daripada aslinya');
  const rope = tautPath(path, new Float64Array(n).fill(1));
  assert.ok(rope.slice(0, 270).every((v) => Math.abs(v - rope[0]!) < 2e-3), 'bagian yang hanya bergetar menjadi diam');
  assert.ok(rope.every((v, i) => i === 0 || v >= rope[i - 1]! - 1e-9), 'tidak pernah bolak-balik');
  assert.ok(rope.every((v, i) => Math.abs(v - path[i]!) < 1 + 1e-9));
});

test('goyangan hilang, tepinya tidak pernah kosong, dan gerakan yang disengaja tetap ada', () => {
  const d = shaky(400), before = jerk(d, { mode: 'off', amount: 0, crop: 0 });
  for (const mode of ['smooth', 'still'] as const) {
    const o = { mode, amount: 0.5, crop: null }, after = jerk(d, o);
    assert.ok(after < before / 8, `${mode}: ${before} -> ${after}`);
    for (let i = 0; i < 400; i++) for (const [x, y] of corner) {
      const h = holdAt(d, o, i / FPS, FPS)!, [u, v] = steadied(h.turn, h.roll, h.f, x, y * TALL);
      assert.ok(Math.abs(u) <= 0.5 + 1e-6 && Math.abs(v) <= TALL / 2 + 1e-6, `${mode} frame ${i}: ${u}, ${v}`);
    }
  }
  assert.ok(autoCrop(shaky(400, { shake: 0.1 }), FPS, { mode: 'smooth', amount: 0.5 }) < autoCrop(d, FPS, { mode: 'smooth', amount: 0.5 }), 'rekaman yang lebih tenang dipotong lebih sedikit');
});

test('adegan baru tidak ditarik oleh adegan sebelumnya', () => {
  const whole = shaky(300, { cut: 150 }), tail = shaky(300, { cut: 150 }), o = { mode: 'smooth', amount: 0.8, crop: 0.12 } as const;
  // Mengubah adegan pertama tidak boleh mengubah adegan kedua.
  for (let i = 1; i < 150; i++) tail[STEADY_HEAD + i * STEADY_STRIDE + 1] = 0.02;
  for (const i of [150, 151, 200, 299]) assert.deepEqual(holdAt(whole, o, i / FPS, FPS)!.turn, holdAt(tail, o, i / FPS, FPS)!.turn);
});

test('titik bisa dibolak-balik antara gambar asli dan gambar rapi', () => {
  provideShake((id) => (id === 'm' ? DATA : null));
  const DATA = shaky(120, { readout: 0.5 });
  const c = Clip.parse({ id: 'k', mediaId: 'm', in: 0, out: 4, steady: { mode: 'smooth' }, optics: { barrel: 0.7, tiltX: 0.3, tiltY: -0.5 }, camera: [{ t: 0, yaw: 5, pitch: -4, roll: 8, fov: 60 }] });
  for (const t of [0.3, 1.7, 3.1]) {
    const w = warpOf(c, video, t)!, v = flatLook(c, [1, 1], video, t);
    for (const [x, y] of corner) {
      const [u, q] = bend(w, x, y * TALL), [bx, by] = unbend(w, u, q);
      assert.ok(Math.hypot(bx - x, by - y * TALL) < 1e-4, `${bx},${by}`);
      assert.ok(Math.abs(u) <= 0.5 + 1e-4 && Math.abs(q) <= TALL / 2 + 1e-4, 'tidak ada tepi kosong');
      const raw = frameToFlat(v, video, x, y), at = flatToFrame(v, video, raw.yaw, raw.pitch);
      assert.ok(Math.hypot(at.x - x, at.y - y) < 1e-3);
    }
    assert.notDeepEqual(calmPoint(c, video, t, { yaw: 10, pitch: 10 }), { yaw: 10, pitch: 10 });
  }
  provideShake(() => null);
});

test('proyek lama dan pengaturan bawaan tidak membengkokkan apa pun', () => {
  const c = Clip.parse({ id: 'k', mediaId: 'm', in: 0, out: 4 });
  assert.equal(warpOf(c, video, 1), undefined);
  assert.equal(warpOf({ ...c, steady: { mode: 'smooth', amount: 0.5, crop: null } }, video, 1), undefined, 'belum dibaca = gambar asli');
  assert.ok(!('warp' in flatLook(c, [1, 1], video, 1)));
});

test('perspektif dan lensa bekerja ke arah yang dijanjikan', () => {
  const at = (o: object, x: number, y: number) => bend(warpOf(Clip.parse({ id: 'k', mediaId: 'm', in: 0, out: 1, optics: o }), video, 0)!, x, y * TALL);
  const width = (o: object, y: number) => at(o, 0.4, y)[0] - at(o, -0.4, y)[0];
  assert.ok(width({ tiltY: 0.5 }, -0.4) < width({ tiltY: 0.5 }, 0.4), 'sisi atas diperbesar: mengambil bagian gambar yang lebih sempit');
  const [a, b] = [at({ barrel: 1 }, 0.2, 0)[0] / 0.2, at({ barrel: 1 }, 0.45, 0)[0] / 0.45];
  assert.ok(b < a, 'tepi ditarik ke luar');
});

test('mengubah sebagian pengaturan tidak menghapus yang lain, untuk klip dan video kecil', () => {
  const media = (): Pick<Media, 'kind' | 'duration' | 'is360' | 'status'> => ({ kind: 'video', duration: 20, is360: false, status: 'ready' });
  let p = applyOps(createProject('t'), [{ op: 'clip.add', clip: { id: 'k', mediaId: 'm', in: 0, out: 5, steady: { mode: 'smooth', amount: 0.7 }, optics: { barrel: 0.2 } } }, { op: 'overlay.add', overlay: { id: 'o', type: 'video', mediaId: 'm', start: 0, duration: 3, steady: { mode: 'still' } } }], media);
  p = applyOps(p, [{ op: 'clip.update', id: 'k', patch: { steady: { crop: 0.1 }, optics: { tiltY: 0.4 } } }, { op: 'overlay.update', id: 'o', patch: { steady: { amount: 0.9 } } }], media);
  assert.deepEqual(p.clips[0]!.steady, { mode: 'smooth', amount: 0.7, crop: 0.1 });
  assert.deepEqual(p.clips[0]!.optics, { barrel: 0.2, tiltX: 0, tiltY: 0.4 });
  assert.deepEqual((p.overlays[0] as { steady: object }).steady, { mode: 'still', amount: 0.9, crop: null });
});

test('putaran kamera terbaca dari gambarnya, walau ada benda lain yang bergerak', () => {
  const w = 320, h = 184, blob = Array.from({ length: 700 }, (_, i) => [((i * 7919) % 1000) / 1000 - 0.5, (((i * 104729) % 1000) / 1000 - 0.5) * (h / w), 40 + ((i * 31) % 180)] as const);
  const draw = (r: number[]) => {
    const g = new Float32Array(w * h).fill(60), M = turned(r, 0, F);
    blob.forEach(([bx, by, v], i) => {
      // Seperlima titiknya milik benda yang berjalan sendiri.
      const [x, y] = i % 5 === 0 ? [bx + r[1]! * 3, by] : steadied(M, [0, 0, 0], F, bx, by), cx = (x + 0.5) * w - 0.5, cy = (y / (h / w) + 0.5) * h - 0.5;
      for (let q = Math.max(0, Math.floor(cy) - 4); q <= Math.min(h - 1, cy + 5); q++) for (let p = Math.max(0, Math.floor(cx) - 4); p <= Math.min(w - 1, cx + 5); p++) g[q * w + p] = g[q * w + p]! + (v - 100) * Math.exp(-((p - cx) ** 2 + (q - cy) ** 2) / 3.2);
    });
    return Uint8Array.from(g, (v) => Math.max(0, Math.min(255, v)));
  };
  const turn = [0.008, -0.013, 0.01], a = pyramid(draw([0, 0, 0]), w, h, 3), b = pyramid(draw(turn), w, h, 3), m = follow(a, b, corners(a, 16, 9)), fit = fitTurn(centred(m, w, h, h / w), F, 1.6 / w)!;
  for (const k of [0, 1, 2]) assert.ok(Math.abs(fit.turn[k]! - turn[k]!) < 0.0012, `sumbu ${k}: ${fit.turn[k]} seharusnya ${turn[k]}`);
});

test('pergantian adegan dikenali, dan frame yang tidak terbaca diisi tetangganya', () => {
  const pairs = Array.from({ length: 30 }, (_, i) => ({ corners: 140, matches: i === 12 ? 20 : 130, change: i === 12 ? 1.1 : 0.08, step: 0.01 }));
  const fits = pairs.map((p, i) => (i === 12 ? null : { turn: [0.01, i / 1000, 0, 0] as [number, number, number, number], inliers: i === 20 ? 3 : 120, share: 0.9, rms: 0.001 })), cut = scenes(pairs, fits);
  assert.deepEqual([...cut].flatMap((v, i) => (v ? [i] : [])), [12]);
  const t = mend(fits, cut);
  assert.deepEqual(t[12], [0, 0, 0, 0]);
  assert.ok(Math.abs(t[20]![1]! - 0.02) < 1e-9, 'di antara frame 19 dan 21');
  const flat = { n: 1, x: Float32Array.of(0), y: Float32Array.of(0.2), u: Float32Array.of(0), v: Float32Array.of(0.2) }, still = unroll(flat, F, 0, [[0.1, 0, 0, 0], [0.1, 0, 0, 0]]);
  assert.ok(Math.abs(still.y[0]! - 0.2) < 1e-6);
});

test('kurva kecepatan siap pakai sah untuk klip pendek maupun panjang', () => {
  const media = (): Pick<Media, 'kind' | 'duration' | 'is360' | 'status'> => ({ kind: 'video', duration: 600, is360: false, status: 'ready' });
  for (const [id, s] of Object.entries(SPEED_PRESETS)) for (const out of [1, 300]) {
    const p = applyOps(createProject('t'), [{ op: 'clip.add', clip: { id: 'k', mediaId: 'm', in: 0.5, out: 0.5 + out, speedCurve: speedKeys({ in: 0.5, out: 0.5 + out }, s.points) } }], media);
    assert.equal(p.clips[0]!.speedCurve.length, s.points.length, id);
  }
});
