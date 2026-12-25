/** Stabilisasi dari data sensor: orientasi, waktu frame, ayunan langkah, dan rolling shutter. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MOTION_STRIDE, NO_STEADY, steadyAt, viewRotation } from '../shared/camera.ts';
import { apply, DEG } from '../shared/math.ts';
import type { InsvInfo } from '../server/lib/insv.ts';
import { computeMotion, upgradeMotion } from '../server/lib/stabilize.ts';

const FPS = 30, SECONDS = 12, FRAMES = SECONDS * FPS, START = 5e6, LENS = { xi: 1.9, fx: 4000, fy: 4000, cx: 2656, cy: 2656, yaw: 0, pitch: 0, roll: 90, k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 };
/** Kamera tegak yang berputar `turn` rad/dtk terhadap sumbu vertikal dan terayun `sway` meter naik-turun, 2 Hz. */
function record(o: { turn?: number; sway?: number; exposure?: number; drift?: number; shutter?: number }): InsvInfo {
  const n = (SECONDS + 1) * 1000, imu = new Float64Array(n * 7), w = 4 * Math.PI;
  for (let i = 0; i < n; i++) {
    const t = i / 1000 - 0.5, up = -(o.sway ?? 0) * w * w * Math.sin(w * t); // percepatan ke bawah
    // badan kamera [x, y, z] = [imuZ, imuX, imuY]; accelerometer membaca -g saat diam dengan y = bawah
    imu.set([START + t * 1e6, -1 + up / 9.81, 0, 0, o.turn ?? 0, 0, 0], i * 7);
  }
  const shots = new Float64Array(FRAMES * 2);
  for (let i = 0; i < FRAMES; i++) shots.set([START + (i * 1e6 * (1 + (o.drift ?? 0))) / FPS, o.exposure ?? 0], i * 2);
  return { model: 'uji', firmware: '', lenses: [LENS, LENS], calibSize: 5312, cropSrc: 5312, cropDst: 5312, firstFrameTs: START, rollingShutterMs: o.shutter ?? 20, accelRangeG: 32, gyroRangeDps: 2000, imu, shots };
}
const near = (a: number, b: number, e: number, what = '') => assert.ok(Math.abs(a - b) < e, `${what} ${a} != ${b}`);
const front = (m: Float32Array, frame: number) => { const v = apply(viewRotation({ yaw: 0, pitch: 0, roll: 0 }, 'lock', m, frame / FPS, FPS), [0, 0, 1]); return Math.atan2(v[0], v[2]); };

test('arah terkunci melawan putaran kamera, memakai waktu frame yang sebenarnya', () => {
  const turn = 0.2, m = computeMotion(record({ turn, drift: 0.001 }), FRAMES, FPS)!;
  assert.equal(m.length, FRAMES * MOTION_STRIDE);
  // Frame ke-300 direkam 10 ms lebih lambat daripada hitungan fps: kamera sudah berputar lebih jauh.
  near(front(m, 300), -(turn * 10 * 1.001), 2e-3, 'arah depan');
});
test('pencahayaan panjang menggeser saat yang dipakai ke tengah pencahayaan', () => {
  const at = (exposure: number) => { const r = record({ turn: 1, exposure }); r.shots![1] = 0; return front(computeMotion(r, FRAMES, FPS)!, 100); };
  near(at(0.02) - at(0), 0.01, 1e-3, 'selisih arah');
});
test('ayunan langkah terbaca dari accelerometer dan bisa diatur kekuatannya', () => {
  const m = computeMotion(record({ sway: 0.03 }), FRAMES, FPS)!;
  let high = 0;
  for (let i = 90; i < 270; i++) high = Math.max(high, Math.abs(m[i * MOTION_STRIDE + 6]!));
  near(high, 0.03, 0.002, 'ayunan tegak');
  const peak = Array.from({ length: 180 }, (_, i) => i + 90).find((i) => Math.abs(m[i * MOTION_STRIDE + 6]!) > high * 0.99)! / FPS;
  const full = steadyAt('lock', 1, m, peak, FPS), half = steadyAt('lock', 0.5, m, peak, FPS), none = steadyAt('lock', 0, m, peak, FPS);
  near(Math.abs(full[1]!), 0.3 * high, 1e-3, 'geseran di benda 3,3 m'); near(half[1]!, full[1]! / 2, 1e-6); near(none[1]!, 0, 1e-9);
});
test('rolling shutter mengikuti kecepatan putar dan lama pembacaan sensor', () => {
  const a = computeMotion(record({ turn: 1, shutter: 20 }), FRAMES, FPS)!, b = computeMotion(record({ turn: 1, shutter: 10 }), FRAMES, FPS)!, o = 150 * MOTION_STRIDE + 9;
  assert.ok(a[o]! > 0.02 * 0.2 && a[o]! < 0.02 * 0.4, `putaran per radian ${a[o]}`);
  near(b[o]!, a[o]! / 2, 1e-4);
  assert.deepEqual(steadyAt('off', 1, a, 5, FPS), NO_STEADY);
});
test('kamera diam tidak digeser sama sekali', () => {
  const m = computeMotion(record({}), FRAMES, FPS)!;
  for (let i = 0; i < FRAMES; i++) for (const v of steadyAt('lock', 1, m, i / FPS, FPS).filter((_, j) => j < 3 || j > 5)) near(v, 0, 1e-4);
});
test('data gerakan lama tetap terbaca bila file asli sudah tidak ada', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wastra-gerak-'));
  assert.equal(upgradeMotion(dir), null);
  const half = 45 * DEG, old = new Float32Array([1, 0, 0, 0, 0, Math.cos(half / 2), 0, Math.sin(half / 2), 0, 0.7]);
  writeFileSync(join(dir, 'motion.bin'), new Uint8Array(old.buffer));
  const m = upgradeMotion(dir)!;
  assert.equal(m.length, 2 * MOTION_STRIDE);
  near(front(m, 1), -half, 1e-5); near(m[MOTION_STRIDE + 4]!, 0.7, 1e-6);
});
