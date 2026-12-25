/** Warna gambar dasar tidak boleh berubah saat ada teks, gambar, atau video kecil di atasnya. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Media } from '../shared/project.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-graph-'));
const { Graph } = await import('../server/lib/graph.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts');
const { mediaFile, mediaDir } = await import('../server/lib/mediadata.ts'), { saveMedia } = await import('../server/lib/store.ts'), { ROOT } = await import('../server/lib/paths.ts');
const { Clip, Overlay } = await import('../shared/project.ts');

test('semua gambar yuv masuk ke GPU dengan tanda rentang yang sama', () => {
  const g = Reflect.construct(Graph, [320, 180, 30, 1, false]) as Awaited<ReturnType<typeof Graph.create>>;
  g.transition('a', 'b', 'blur', false);
  const ups = g.filters.filter((f) => f.includes('hwupload'));
  assert.equal(ups.length, 2);
  for (const f of ups) assert.match(f, /setparams=range=tv:[^,]*,hwupload/);
});

const { opencl } = await gpu();
test('rekaman rentang penuh tetap sama terang dengan teks dan video kecil di atasnya, dan tepi lembut memudar rata', { skip: !opencl && 'GPU dengan OpenCL tidak ada' }, async () => {
  const file = join(process.env.EDITOR_WORKSPACE!, 'abu.mp4');
  // Setengah gelap, setengah terang; ditandai rentang penuh seperti rekaman kamera 360.
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=0x202020:s=320x180:r=30:d=1', '-vf', 'drawbox=x=160:w=160:h=180:t=fill:c=0xd0d0d0,scale=out_range=pc,format=yuvj420p', '-c:v', 'libx264', '-color_range', 'pc', file] });
  const media = { id: 'med_abu', name: 'abu', path: file, kind: 'video', width: 320, height: 180, fps: 30, frames: 30, duration: 1, size: 1, is360: false, hasMotion: false, createdAt: '2026-01-01', status: 'ready' } as unknown as Media;
  mkdirSync(mediaDir(media.id), { recursive: true });
  writeFileSync(mediaFile(media.id, 'tech.json'), JSON.stringify({ fullRange: true, colorFix: '', density: 51 }));
  saveMedia(media, false);
  const canvas = { width: 320, height: 180, fps: 30 as const, background: { type: 'color' as const, color: '#000000' } }, clip = Clip.parse({ id: 'c', mediaId: media.id, in: 0, out: 1 });
  const draw = async (overlays: unknown[]) => {
    const g = await Graph.create(320, 180, 30, 1), base = await g.clip({ canvas }, clip, media, 0, { mode: 'flat' });
    const out = await g.overlays(base, { overlays: overlays.map((o) => Overlay.parse(o)), captions: { visible: false, items: [] } as never, clips: [clip] }, 0.5, { mode: 'flat' });
    const { args, input } = g.build(out, ['-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1']), chunks: Buffer[] = [];
    await ffmpeg({ args, input, cwd: ROOT, onStdout: (c) => chunks.push(c) });
    const px = Buffer.concat(chunks);
    return (x: number, y: number) => px[y * 320 + x]!;
  };
  const look = async (overlays: unknown[]) => { const at = await draw(overlays); return [at(20, 160), at(300, 160)]; }; // jauh dari teks dan video kecil di tengah
  const plain = await look([]), common = { start: 0, duration: 1, x: 0.5, y: 0.3, width: 0.2 };
  assert.ok(plain[0]! < 60 && plain[1]! > 180, `gambar uji salah: ${plain}`);
  for (const [name, o] of Object.entries({ teks: { id: 't', type: 'text', text: 'Halo', size: 0.1, start: 0, duration: 1, x: 0.5, y: 0.3 }, 'video kecil': { id: 'v', type: 'video', mediaId: media.id, in: 0, aspect: 1.78, ...common } })) {
    const seen = await look([o]);
    seen.forEach((v, i) => assert.ok(Math.abs(v - plain[i]!) <= 1, `${name}: ${plain} menjadi ${seen}`));
  }
  // Bagian terang dilihat lewat video kecil 80x80 di atas bagian gelap.
  const bright = (softness: number) => draw([{ id: 'v', type: 'video', mediaId: media.id, in: 0, start: 0, duration: 1, x: 0.25, y: 0.5, width: 0.25, aspect: 1, radius: 0, softness, animIn: 'none', animOut: 'none', camera: [{ t: 0, yaw: 25, pitch: 0, fov: 30 }] }]);
  const [crisp, soft] = [await bright(0), await bright(1)], [dark, light] = plain as [number, number], part = (at: typeof soft, x: number) => (at(x, 90) - dark) / (light - dark);
  assert.ok(part(crisp, 43) > 0.97 && part(crisp, 80) > 0.97 && part(crisp, 36) < 0.03, 'tepi tegas');
  for (const [x, want] of [[80, 1], [60, 0.5], [50, 0.16], [42, 0.01], [100, 0.5]] as const) assert.ok(Math.abs(part(soft, x) - want) < 0.05, `tepi lembut di x=${x}: ${part(soft, x).toFixed(3)}, seharusnya ${want}`);
});

test('potongan render dibagi di awal dan akhir video kecil tanpa celah', async () => {
  const { pieces } = await import('../server/render.ts'), { createProject } = await import('../shared/ops.ts');
  const small = (id: string, start: number, duration: number) => Overlay.parse({ id, type: 'video', mediaId: 'm', in: 0, start, duration, x: 0.5, y: 0.5, width: 0.1, aspect: 1.5 });
  const clip = Clip.parse({ id: 'c', mediaId: 'm', in: 0, out: 30 }), base = createProject('uji'), fps = base.canvas.fps;
  const cut = (c: typeof clip) => pieces({ ...base, clips: [c], overlays: [small('a', 2, 5), small('b', 6.01, 4)] }).list;
  const list = cut(clip);
  assert.deepEqual(list.map((x) => x.from), [0, 2, 6.01, 7, 10.01].map((t, i) => (i === 4 ? Math.ceil(t * fps - 1e-6) : Math.round(t * fps))));
  list.forEach((x, i) => assert.equal(x.from + x.count, list[i + 1]?.from ?? 30 * fps));
  assert.ok(list.every((x) => x.bFirst === x.from && x.count <= 20 * fps));
  assert.equal(cut({ ...clip, denoise: 0.5 }).length, 1); // pengurang bintik butuh klip utuh
});
