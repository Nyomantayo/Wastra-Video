/** Frame yang dipilih FFmpeg harus sama dengan frame yang dipakai menghitung stabilisasi; selisih satu frame saja membuat gambar bergetar. */
import { FFMPEG } from '../server/lib/ffmpeg.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { Clip } from '../shared/project.ts';
import { sourceAt } from '../shared/timeline.ts';
import { exactFps, retime, shownFrom } from '../server/lib/graph.ts';

const cases: [string, object, number, number, number][] = [
  ['kecepatan tetap 29.97 ke 30', { speed: 1 }, 29.97, 30, 0],
  ['dipercepat 3,7x', { speed: 3.7 }, 29.97, 30, 0],
  ['diperlambat 0,3x', { speed: 0.3 }, 29.97, 60, 0],
  ['kurva naik turun', { speedCurve: [{ t: 0, speed: 1 }, { t: 5, speed: 6 }, { t: 9, speed: 0.4 }, { t: 14, speed: 2 }] }, 29.97, 30, 0],
  ['kurva dari tengah klip, 24 fps', { speedCurve: [{ t: 2, speed: 0.5 }, { t: 6, speed: 8 }, { t: 20, speed: 8 }] }, 59.94, 24, 45],
];
for (const [name, extra, sf, of, first] of cases) test(`frame FFmpeg = frame stabilisasi: ${name}`, () => {
  const clip = Clip.parse({ id: 'c', mediaId: 'm', in: 1, out: 25, ...extra }), src = exactFps(sf), fps = exactFps(of), COUNT = 200;
  const f0 = Math.floor(sourceAt(clip, first / fps) * src + 1e-6), time = retime(clip, src, f0, COUNT / fps + 1);
  const out = execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', `color=s=2x2:r=30:d=400,format=gray,geq=lum='mod(N,251)'`, '-vf', `settb=1/1000000,setpts='${time.expr}+0',fps=${of === 30 ? '30/1' : `${of}/1`}:round=up:start_time=0`, '-frames:v', String(COUNT), '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e8 });
  let cursor = 0;
  for (let j = 0; j < COUNT; j++) {
    while (shownFrom(time.at(cursor + 1), fps) <= j) cursor++;
    assert.equal(out[j * 4], cursor % 251, `frame output ${j}`);
    // dan frame itu memang yang dimaksud kurvanya (toleransi kecil untuk garis patah yang mendekati kurva)
    assert.ok(Math.abs((f0 + cursor) / src - sourceAt({ ...clip, in: f0 / src }, j / fps)) < 1.1 / src + 0.5 / fps, `waktu sumber ${j}`);
  }
});
