/** Hapus latar: rumus tepi, bagian yang sudah diproses, dan topeng yang menempel pada frame yang tepat di hasil render. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { remap, remapClip } from '../shared/derive.ts';
import { matteGap, matteRamp } from '../shared/matte.ts';
import { applyOps, createProject } from '../shared/ops.ts';
import { Clip, Overlay, type Media } from '../shared/project.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-matte-'));
const { Graph } = await import('../server/lib/graph.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts');
const { matteFile, mediaFile, mediaDir } = await import('../server/lib/mediadata.ts'), { saveMedia } = await import('../server/lib/store.ts'), { ROOT } = await import('../server/lib/paths.ts');

test('pengatur tepi menggeser ambang topeng, dan bagian yang belum diproses terhitung', () => {
  const at = (a: number, edge: number) => { const { lo, hi } = matteRamp(edge); return Math.max(0, Math.min(1, (a - lo) / (hi - lo))); };
  assert.equal(at(0.5, 0), 0.5);
  assert.ok(at(0.4, 0.5) === 0 && at(1, 0.5) === 1, 'ke dalam: tepi setengah tembus hilang, badannya tetap utuh');
  assert.ok(at(0.6, -0.5) === 1 && at(0, -0.5) === 0, 'ke luar: tepi setengah tembus menjadi penuh, latarnya tetap hilang');
  assert.equal(matteGap({ from: 2, to: 8 }, 3, 7), 0);
  assert.ok(Math.abs(matteGap({ from: 2, to: 8 }, 1, 10) - 2.96) < 1e-9);
});

test('proyek lama tidak berubah, dan topeng dilepas saat klip berpindah ke rekaman turunan', () => {
  const matte = { file: 'orang1x0x90', from: 0, to: 3, background: { type: 'color' as const, color: '#112233' } };
  const media = () => ({ id: 'med_a', kind: 'video', duration: 3 }) as Media;
  let p = applyOps(createProject('Tes'), [{ op: 'clip.add', clip: { id: 'k', mediaId: 'med_a', in: 0, out: 2 } }], media);
  assert.equal(p.clips[0]!.matte, null);
  p = applyOps(p, [{ op: 'clip.update', id: 'k', patch: { matte } }], media);
  assert.deepEqual(p.clips[0]!.matte, { ...matte, model: 'orang', edge: 0.15 });
  const from = { id: 'med_a', duration: 3 }, to = { id: 'med_b', duration: 3, derived: { from: 'med_a', kind: 'reverse' as const, start: 0, end: 3, factor: 1 } };
  assert.equal(remapClip(p.clips[0]!, to, remap(from, to)!).matte, null);
});

const { opencl } = await gpu();
test('latar hilang tepat pada frame yang diproses, di klip dan di video kecil', { skip: !opencl && 'GPU dengan OpenCL tidak ada' }, async () => {
  const W = 320, H = 180, file = join(process.env.EDITOR_WORKSPACE!, 'merah.mp4'), id = 'med_merah', name = 'orang1x10x10';
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `color=0x00ff00:s=${W}x${H}:r=30:d=1`, '-f', 'lavfi', '-i', `color=0xff0000:s=40x${H}:r=30:d=1`, '-filter_complex', "[0][1]overlay=x='(n-11)*10':y=0:shortest=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", '-crf', '4', '-colorspace', 'bt709', '-c:v', 'libx264', file] });
  mkdirSync(mediaDir(id), { recursive: true });
  // Rekaman: kotak merah di latar hijau. Topeng frame 10..19: kotak putih di tempat yang sama. Keduanya bergeser 10 piksel tiap frame, jadi selisih satu frame pun ketahuan.
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=30:d=0.3334`, '-f', 'lavfi', '-i', `color=white:s=40x${H}:r=30:d=0.3334`, '-filter_complex', "[0][1]overlay=x='(n-1)*10':y=0:shortest=1,scale=out_range=tv,format=yuv420p", '-c:v', 'libx264', '-crf', '4', '-frames:v', '10', matteFile(id, name)] });
  writeFileSync(mediaFile(id, 'tech.json'), JSON.stringify({ fullRange: false, colorFix: '', density: 51 }));
  const media = { id, name: 'merah', path: file, kind: 'video', width: W, height: H, fps: 30, frames: 30, duration: 1, size: 1, is360: false, hasMotion: false, createdAt: '2026-01-01', status: 'ready' } as unknown as Media;
  saveMedia(media, false);
  const matte = { file: name, from: 10 / 30, to: 20 / 30, edge: 0 }, canvas = { width: W, height: H, fps: 30 as const, background: { type: 'color' as const, color: '#000000' } }, blue = { type: 'color' as const, color: '#0000ff' };
  type G = Awaited<ReturnType<typeof Graph.create>>;
  /** Letak kotak merah pada frame yang diminta: [kiri, kanan, banyaknya piksel hijau], dari baris tengah. */
  const red = async (make: (g: G) => Promise<string>, frames = 1, pick = 0) => {
    const g = await Graph.create(W, H, 30, frames), out = await make(g), { args, input } = g.build(out, ['-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']), chunks: Buffer[] = [];
    await ffmpeg({ args, input, cwd: ROOT, onStdout: (c) => chunks.push(c) });
    const px = Buffer.concat(chunks).subarray(pick * W * H * 3), row = (c: number) => Array.from({ length: W }, (_, x) => px[((H / 2) * W + x) * 3 + c]! > 128), on = row(0);
    return [on.indexOf(true), on.lastIndexOf(true) + 1, row(1).filter(Boolean).length];
  };
  const base = (more: object, first: number) => (g: G) => g.clip({ canvas } as never, Clip.parse({ id: 'c', mediaId: id, in: 0, out: 1, matte: { ...matte, background: blue }, ...more }), media, first, { mode: 'flat' });
  const near = (got: number[], want: number[], why: string) => assert.ok(got.every((v, i) => Math.abs(v - want[i]!) <= 2), `${why}: ${got}, seharusnya ${want}`);
  near(await red(base({}, 12)), [20, 60, 0], 'frame 12 = topeng ke-2');
  near(await red(base({}, 8), 8, 5), [30, 70, 0], 'potongan yang mulai sebelum topengnya');
  assert.equal((await red(base({}, 8), 8, 0))[2]! > 250, true, 'sebelum bagian yang diproses gambarnya utuh');
  near(await red(base({}, 25)), [150, 190, W - 40], 'sesudahnya juga');
  const fast = await red(base({ speed: 2 }, 7));
  assert.ok(fast[1]! - fast[0]! >= 38 && fast[2] === 0, `dipercepat: topeng tetap menempel pada kotaknya (${fast})`);
  near(await red(base({ camera: [{ t: 0, yaw: -25, pitch: 0, fov: 50 }] }, 12)), [40, 120, 0], 'zoom dua kali ke sisi kiri');
  near(await red(base({ scale: 0.5 }, 12)), [90, 110, 0], 'bingkai setengah layar di tengah');
  // Video kecil selebar setengah layar: yang tampil di luar orangnya adalah klip utama (biru lewat topeng yang sama sekali kosong).
  const pip = Overlay.parse({ id: 'v', type: 'video', mediaId: id, in: 12 / 30, start: 0, duration: 0.2, x: 0.5, y: 0.5, width: 0.5, aspect: W / H, radius: 0, matte, animIn: 'none', animOut: 'none' });
  near(await red(async (g) => g.overlays(await g.blank({ canvas: { ...canvas, background: blue } } as never), { overlays: [pip], captions: { visible: false, items: [] }, clips: [] } as never, 0, { mode: 'flat' })), [90, 110, 0], 'video kecil');
});
