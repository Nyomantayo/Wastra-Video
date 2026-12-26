/** Penyetelan sambungan dua lensa pada rekaman tiruan: koreksinya harus berlaku di detik yang benar. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, DEG, transpose, type Mat3, type Vec3 } from '../shared/math.ts';
import type { InsvInfo } from '../server/lib/insv.ts';

const TMP = mkdtempSync(join(tmpdir(), 'wastra-sambungan-'));
process.env.EDITOR_WORKSPACE = join(TMP, 'ws');
const { calibrateSeam, retimeSeam, seamAt } = await import('../server/lib/calibrate.ts'), { lensBlock, NEUTRAL_SEAM } = await import('../server/lib/params.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts');

const N = 640, LENS = { xi: 1, fx: 0.4 * N, fy: 0.4 * N, cx: N / 2, cy: N / 2, yaw: 0, pitch: 0, roll: 90, k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 };
const INFO: InsvInfo = { model: 'uji', firmware: '', lenses: [LENS, LENS], calibSize: N, cropSrc: N, cropDst: N, firstFrameTs: 0, rollingShutterMs: 0, accelRangeG: 0, gyroRangeDps: 0, imu: null, shots: null };
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const WAVES = Array.from({ length: 24 }, () => { const z = rnd() * 2 - 1, a = rnd() * 6.283, k = 50 + rnd() * 90, r = Math.sqrt(1 - z * z); return [r * Math.cos(a) * k, r * Math.sin(a) * k, z * k, rnd() * 6.283] as const; });
/** Pemandangan bercorak menurut satu lensa; `shift` = pergeseran karena benda dekat (radian). Hanya sekitar sambungan yang digambar. */
function picture(which: 0 | 1, shift: number): string {
  const l = lensBlock(INFO, which, NEUTRAL_SEAM), back = transpose(l.slice(10) as unknown as Mat3), o = Buffer.alloc(N * N, 128);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = ((x + 0.5) / N - l[3]!) / l[1]!, b = ((y + 0.5) / N - l[4]!) / l[2]!, r2 = a * a + b * b;
    if (r2 < 0.55) continue;
    const z = (1 - r2) / (1 + r2), v = apply(back, [a * (z + 1), b * (z + 1), z] as Vec3), th = Math.acos(Math.max(-1, Math.min(1, v[2]))) - shift, az = Math.atan2(v[1], v[0]);
    let t = 128;
    for (const w of WAVES) t += 18 * Math.sin(w[0] * Math.sin(th) * Math.cos(az) + w[1] * Math.sin(th) * Math.sin(az) + w[2] * Math.cos(th) + w[3]);
    o[y * N + x] = Math.max(0, Math.min(255, t));
  }
  const file = join(TMP, `lensa${which}-${shift ? 'dekat' : 'jauh'}.pgm`);
  writeFileSync(file, Buffer.concat([Buffer.from(`P5 ${N} ${N} 255\n`), o]));
  return file;
}
test('koreksi sambungan berpindah di detik yang benar walau jarak keyframe tidak pas dengan jarak pembacaan', async () => {
  // Dibaca tiap 1 detik, tetapi keyframe-nya tiap 1,6 detik: yang terbaca detik 0; 1,6; 3,2; ... Benda dekat muncul di detik 8.
  const file = join(TMP, 'dua-lensa.mp4'), clock = join(TMP, 'waktu.txt'), still = (f: string, t: number) => ['-loop', '1', '-r', '5', '-t', String(t), '-i', f];
  await ffmpeg({ args: [...still(picture(0, 0), 16), ...still(picture(1, 0), 8), ...still(picture(1, DEG), 8), '-filter_complex', '[0:v]format=yuv420p[a];[1:v][2:v]concat=n=2:v=1,format=yuv420p[b]', '-map', '[a]', '-map', '[b]', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '8', '-keyint_min', '8', '-sc_threshold', '0', file] });
  const seam = await calibrateSeam(file, INFO, 16, clock), mean = (t: number) => seamAt(seam, t).reduce((n, x) => n + x, 0) / 36 / DEG;
  assert.deepEqual(seam.times.map((t) => Math.round(t * 10) / 10), [0, 1.6, 3.2, 4.8, 6.4, 8, 9.6, 11.2, 12.8, 14.4]);
  assert.ok(mean(16) - mean(0) > 0.7, `pergeserannya terbaca: ${mean(0)} -> ${mean(16)}`);
  assert.ok(Math.abs(mean(6) - mean(0)) < 0.1 && Math.abs(mean(10) - mean(16)) < 0.1, `detik 6: ${mean(6)}, detik 10: ${mean(10)}`);
  assert.ok(!existsSync(clock), 'catatan waktunya dibereskan');
  // Rekaman yang disiapkan versi lama mencatat nomor urut sebagai detik: dibetulkan tanpa membaca ulang gambarnya.
  const { timed, ...rest } = seam, old = { ...rest, times: seam.times.map((_, i) => i) };
  assert.ok(timed);
  assert.deepEqual(await retimeSeam(file, old, 16), seam);
  await assert.rejects(retimeSeam(file, { ...old, times: [...old.times, 40] }, 16), /tidak cocok/);
});
