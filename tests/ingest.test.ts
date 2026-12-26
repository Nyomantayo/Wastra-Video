/** Rekaman dari HP, layar, dan browser: gambar dan suaranya harus tepat waktu, di preview maupun di hasil ekspor. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Media } from '../shared/project.ts';

const DIR = (process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-ingest-')));
const { Graph } = await import('../server/lib/graph.ts'), { ffmpeg, probe } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts');
const { mediaFile } = await import('../server/lib/mediadata.ts'), { importFile, steadyRate } = await import('../server/media.ts'), { ROOT } = await import('../server/lib/paths.ts');
const { Clip } = await import('../shared/project.ts'), { opencl } = await gpu();

/** Video yang terangnya naik 20 tingkat per detik, jadi waktu tiap frame terbaca dari warnanya. */
const ramp = (seconds: number, size = '64x64') => ['-f', 'lavfi', '-i', `color=black:s=${size}:r=30:d=${seconds},format=yuv420p,geq=lum='20+T*20':cb=128:cr=128`];
const H264 = ['-c:v', 'libx264', '-qp', '4', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709'];
const make = async (name: string, args: string[]) => { const file = join(DIR, name); await ffmpeg({ args: [...args, file] }); return importFile(file, { wait: true }); };
const bytes = async (args: string[], input?: Iterable<Uint8Array>) => { const all: Buffer[] = []; await ffmpeg({ args, input, cwd: ROOT, onStdout: (c) => all.push(c) }); return Buffer.concat(all); };
/** Detik rekaman yang tampil pada hasil, dibaca dari warnanya. */
async function shown(m: Media, start: number, count: number, speed = 1): Promise<number[]> {
  const g = await Graph.create(64, 64, 30, count), clip = Clip.parse({ id: 'c', mediaId: m.id, in: start, out: m.duration, speed });
  const { args, input } = g.build(await g.clip({ canvas: { width: 64, height: 64, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, m, 0, { mode: 'flat' }), ['-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1']);
  const px = await bytes(args, input);
  return Array.from({ length: count }, (_, i) => (px[i * 6144 + 2080]! - 20) / 20);
}

test('laju tetap dipilih untuk rekaman yang jarak framenya berubah-ubah', () => {
  assert.equal(steadyRate(28.7, 30), 30);
  assert.equal(steadyRate(12, 90000), 24); // rekaman layar: waktu dalam 1/90000 detik
  assert.equal(steadyRate(47, 120), 60);
  assert.equal(steadyRate(119.2, 120), 120);
  assert.equal(steadyRate(29.8, 30000 / 1001), 30000 / 1001);
});

test('jarak frame tidak tetap: preview dan ekspor menampilkan detik yang benar', async () => {
  // 30 fps, lalu 10 fps di tengah, lalu diam total satu setengah detik.
  const m = await make('hp.mp4', [...ramp(9), '-vf', "select='if(between(t,2.99,5.99),not(mod(n,3)),not(between(t,7.01,8.49)))'", '-fps_mode', 'vfr', ...H264]);
  assert.ok(Math.abs(m.duration - 9) < 0.1, `durasi ${m.duration}`);
  assert.equal(m.fps, 30);
  const px = await bytes(['-i', mediaFile(m.id, 'proxy.mp4'), '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1']), size = 6144;
  for (const t of [1, 4, 6.5, 8.8]) assert.ok(Math.abs((px[Math.round(t * 30) * size + 2080]! - 20) / 20 - t) < 0.12, `proxy detik ${t}`);
  if (!opencl) return;
  for (const [start, speed] of [[0, 1], [3.4, 1], [6.2, 1], [8.7, 1], [2, 4]] as const) {
    const seen = await shown(m, start, 9, speed);
    // Frame 10 fps tampil sampai 0,1 detik lebih lama; selama layar diam, gambar terakhir ditahan.
    seen.forEach((v, i) => { const want = start + (i / 30) * speed; assert.ok(v <= want + 0.07 && v >= want - 0.17, `mulai ${start} x${speed} frame ${i}: tampil ${v.toFixed(2)}, seharusnya ${want.toFixed(2)}`); });
  }
  const held = await shown(m, 8, 3);
  assert.ok(held.every((v) => Math.abs(v - 7) < 0.1), `layar diam: ${held}`);
});

test('gambar atau suara yang mulai belakangan tetap cocok', async () => {
  const m = await make('telat.mp4', [...ramp(3), '-itsoffset', '0.8', '-f', 'lavfi', '-i', 'sine=f=440:d=2', '-c:a', 'aac', ...H264]);
  const { streams } = await probe(mediaFile(m.id, 'audio.m4a'));
  assert.ok(Number(streams[0].start_time) < 0.03 && Math.abs(Number(streams[0].duration) - 2.8) < 0.1, `suara: ${streams[0].start_time} + ${streams[0].duration}`);
  const pcm = await bytes(['-i', mediaFile(m.id, 'audio.m4a'), '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1']);
  const level = (t: number) => Math.max(...Array.from({ length: 400 }, (_, i) => Math.abs(pcm.readInt16LE((Math.round(t * 8000) + i) * 2))));
  assert.ok(level(0.6) < 200 && level(0.9) > 1000);
  const late = await make('gambar-telat.mkv', ['-itsoffset', '1', ...ramp(2), '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-c:a', 'aac', ...H264]);
  assert.ok(Math.abs(late.duration - 3) < 0.1, `durasi ${late.duration}`);
  if (opencl) assert.ok(Math.abs((await shown(late, 2, 1))[0]! - 1) < 0.1);
});

test('piksel tidak persegi, ukuran ganjil, garis TV, dan WebM dari browser', async () => {
  const wide = await make('dvd.mp4', [...ramp(1, '72x48'), '-vf', 'setsar=2/1', ...H264]);
  assert.deepEqual([wide.width, wide.height], [144, 48]);
  const odd = await make('ganjil.mkv', [...ramp(1, '101x75'), '-c:v', 'libx264', '-qp', '4', '-pix_fmt', 'yuv444p']);
  assert.deepEqual([odd.width, odd.height], [100, 74]);
  const tv = await make('tv.mp4', [...ramp(1), '-vf', 'setfield=tff', '-flags', '+ilme+ildct', '-x264opts', 'tff=1', ...H264]);
  for (const m of [wide, odd, tv]) { assert.equal(m.status, 'ready'); if (opencl) assert.ok(Math.abs((await shown(m, 0.5, 1))[0]! - 0.5) < 0.12, m.name); }
  // Rekaman browser ditulis ke aliran, jadi panjangnya tidak tercatat.
  const live = await make('rekam.webm', [...ramp(2), '-c:v', 'libvpx', '-b:v', '1M', '-live', '1', '-f', 'webm']);
  assert.ok(Math.abs(live.duration - 2) < 0.1, `durasi ${live.duration}`);
  assert.equal(live.fps, 30);
});
