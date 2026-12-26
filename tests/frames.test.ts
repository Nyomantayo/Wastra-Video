/** Pratinjau, frame cek, dan hasil ekspor harus memperlihatkan frame sumber yang sama. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const DIR = (process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-frames-')));
const { exactFps, Graph } = await import('../server/lib/graph.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts');
const { importFile } = await import('../server/media.ts'), { ROOT } = await import('../server/lib/paths.ts'), { pieces } = await import('../server/render.ts');
const { applyOps, createProject } = await import('../shared/ops.ts'), { Clip } = await import('../shared/project.ts'), { onFrames } = await import('../shared/sound.ts');
const { clipsAt, layoutClips, sourceAt, toSourceTime } = await import('../shared/timeline.ts'), { opencl } = await gpu();

const FPS = [24, 25, 29.97, 30, 59.94, 60] as const, media = () => ({ kind: 'video' as const, duration: 60, width: 1920, height: 1080, fps: 30, is360: false, hasAudio: true });
const project = (fps: (typeof FPS)[number], ops: object[]) => applyOps(createProject('uji'), [{ op: 'project.update', canvas: { fps } }, ...ops] as never, media as never);

test('membelah klip di antara dua frame tidak mengulang atau melewatkan gambar', () => {
  for (const fps of FPS) {
    const one = { op: 'clip.add', clip: { id: 'a', mediaId: 'm', in: 3.013, out: 23.4, speed: 1.3 } }, whole = project(fps, [one]);
    const cut = project(fps, [one, ...[2.217, 5.5009, 5.77, 9.991].map((at, i) => ({ op: 'clip.split', id: i ? `b${i - 1}` : 'a', at, newId: `b${i}` }))]);
    const a = onFrames(layoutClips(whole.clips), fps), b = onFrames(layoutClips(cut.clips), fps), rate = exactFps(fps);
    assert.equal(b.length, 5);
    for (let f = 0; f < a[0]!.last; f++) {
      const x = clipsAt(a, f / rate).to!, y = clipsAt(b, f / rate).to!;
      assert.ok(Math.abs(toSourceTime(x, f / rate) - toSourceTime(y, f / rate)) < 1e-3, `${fps} fps frame ${f}`);
    }
  }
});

test('potongan ekspor dan pratinjau menghitung isi klip dari titik yang sama', () => {
  for (const fps of FPS) {
    const p = project(fps, [0.71, 1.337, 2.05, 0.9, 3.123].map((d, i) => ({ op: 'clip.add', clip: { id: `k${i}`, mediaId: 'm', in: 4 + i, out: 4 + i + d, speed: i === 2 ? 1.7 : 1, transition: { type: i === 3 ? 'dissolve' : 'none', duration: 0.41 } } })));
    const grid = onFrames(layoutClips(p.clips), fps), rate = exactFps(fps), { list, frames } = pieces(p);
    assert.equal(list.reduce((s, x) => s + x.count, 0), frames);
    for (const x of list) for (const j of [0, x.count - 1]) {
      const t = (x.from + j) / rate, at = clipsAt(grid, t);
      assert.equal(at.to!.clip.id, x.b.clip.id, `${fps} fps detik ${t}`);
      assert.equal(at.from?.clip.id, x.a?.clip.id);
      assert.ok(Math.abs(toSourceTime(at.to!, t) - sourceAt(x.b.clip, (x.bFirst + j) / rate)) < 1e-4);
      if (x.a) {
        assert.ok(Math.abs(toSourceTime(at.from!, t) - sourceAt(x.a.clip, (x.aFirst + j) / rate)) < 1e-4);
        assert.ok(Math.abs(at.mix - j / x.count) < 1e-6);
      }
    }
  }
});

test('ekspor memilih frame sumber yang tepat pada kecepatan dan titik mulai apa pun', { skip: !opencl }, async () => {
  // Setiap frame membawa nomornya sendiri sebagai delapan bilah hitam dan putih.
  const file = join(DIR, 'nomor.mp4');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', "color=black:s=256x64:r=60:d=4,format=yuv420p,geq=lum='if(mod(floor(N/pow(2,floor(X/32))),2),235,16)':cb=128:cr=128", '-c:v', 'libx264', '-qp', '10', '-pix_fmt', 'yuv420p', file] });
  const m = await importFile(file, { wait: true }), COUNT = 24;
  const cases = [
    { fps: 30, first: 0, speed: 2, in: 0.507 }, { fps: 25, first: 0, speed: 1, in: 0.31 }, { fps: 60, first: 0.37, speed: 0.5, in: 1.004 }, { fps: 59.94, first: -0.4, speed: 1, in: 0.7 }, { fps: 30, first: 11.62, speed: 0.51, in: 0.2 },
    { fps: 24, first: 5, speed: 1, in: 0.1, speedCurve: [{ t: 0.1, speed: 0.5 }, { t: 1.2, speed: 3 }] },
  ];
  await Promise.all(cases.map(async ({ fps, first, ...c }) => {
    const g = await Graph.create(256, 64, fps, COUNT), clip = Clip.parse({ id: 'c', mediaId: m.id, out: 4, ...c }), all: Buffer[] = [];
    const { args, input } = g.build(await g.clip({ canvas: { width: 256, height: 64, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, m, first, { mode: 'flat' }), ['-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1']);
    await ffmpeg({ args, input, cwd: ROOT, onStdout: (b) => all.push(b) });
    const px = Buffer.concat(all);
    for (let j = 0; j < COUNT; j++) {
      const seen = Array.from({ length: 8 }, (_, b) => (px[j * 16384 + 32 * 256 + b * 32 + 16]! > 128 ? 2 ** b : 0)).reduce((s, v) => s + v, 0);
      const exact = sourceAt(clip, (first + j) / exactFps(fps)) * 60;
      assert.ok(seen <= exact + 0.06 && seen > exact - 1.001, `${JSON.stringify({ fps, first, ...c })} frame ${j}: tampil ${seen}, seharusnya ${exact.toFixed(3)}`);
    }
  }));
});
