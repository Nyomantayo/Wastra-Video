/** Gambar bergerak: urutan dan lama gambarnya, transparansi, wadah WebP, dan hasil ekspornya. Bahan ujinya dibuat sendiri di folder sementara. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { animCell, animFrame, animSeconds, animSheets, type Anim } from '../shared/anim.ts';
import { applyOps, createProject } from '../shared/ops.ts';
import { type Media } from '../shared/project.ts';

const dir = mkdtempSync(join(tmpdir(), 'wastra-anim-'));
process.env.EDITOR_WORKSPACE = dir;
const { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts');
const { animKind, animSheet, readWebp } = await import('../server/lib/anim.ts'), { importFile } = await import('../server/media.ts');
const { findMedia } = await import('../server/lib/store.ts'), { Graph } = await import('../server/lib/graph.ts'), { DIR: DIRS, ROOT } = await import('../server/lib/paths.ts');
const { opencl } = await gpu();

const COLORS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];
/** Kotak 40x40 yang berganti warna dan bergeser di atas dasar tembus pandang 120x80. */
const frame = (i: number) => { const c = createCanvas(120, 80), x = c.getContext('2d'); x.fillStyle = COLORS[i]!; x.fillRect(i * 20, 20, 40, 40); return c; };
for (let i = 0; i < 4; i++) writeFileSync(join(dir, `f${i}.png`), frame(i).toBuffer('image/png'));
const file = (n: string) => join(dir, n);
/** Merangkai WebP bergerak dari gambar-gambar Skia, supaya tes tidak bergantung pada encoder di FFmpeg pemakai. */
function webp(parts: { x: number; y: number; picture: Canvas; delay: number; flags: number }[], width = 120, height = 80): Buffer {
  const chunk = (name: string, body: Buffer) => { const h = Buffer.alloc(8); h.write(name, 0, 'latin1'); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body, Buffer.alloc(body.length & 1)]); };
  const x = Buffer.alloc(10); x[0] = 0x12; x.writeUIntLE(width - 1, 4, 3); x.writeUIntLE(height - 1, 7, 3);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', x), chunk('ANIM', Buffer.alloc(6)), ...parts.map((p) => {
    const h = Buffer.alloc(16); h.writeUIntLE(p.x / 2, 0, 3); h.writeUIntLE(p.y / 2, 3, 3); h.writeUIntLE(p.picture.width - 1, 6, 3); h.writeUIntLE(p.picture.height - 1, 9, 3); h.writeUIntLE(p.delay, 12, 3); h[15] = p.flags;
    const own = p.picture.toBuffer('image/webp', 100), inner: Buffer[] = [];
    for (let at = 12; at + 8 <= own.length;) { const size = own.readUInt32LE(at + 4), end = at + 8 + size + (size & 1); if (['ALPH', 'VP8 ', 'VP8L'].includes(own.toString('latin1', at, at + 4))) inner.push(own.subarray(at, end)); at = end; }
    return chunk('ANMF', Buffer.concat([h, ...inner]));
  })]);
  return Buffer.concat([Buffer.from('RIFF'), (() => { const n = Buffer.alloc(4); n.writeUInt32LE(body.length); return n; })(), body]);
}
const ready = async (path: string): Promise<Media> => { const m = await importFile(path); for (let i = 0; i < 300; i++) { const x = findMedia(m.id)!; if (x.status === 'ready') return x; if (x.status === 'error') throw new Error(x.error); await new Promise((r) => setTimeout(r, 50)); } throw new Error('terlalu lama'); };
/** Warna satu titik pada gambar ke-i di lembarnya. */
async function pixel(m: Media, i: number, x: number, y: number): Promise<number[]> { const a = m.anim!, at = animCell(a, i), c = createCanvas(1, 1), ctx = c.getContext('2d'); ctx.drawImage(await loadImage(animSheet(m.id, at.sheet)), -(at.x + x), -(at.y + y)); return [...ctx.getImageData(0, 0, 1, 1).data]; }
const near = (a: number[], b: number[], eps = 24) => assert.ok(a.every((v, i) => Math.abs(v - b[i]!) <= eps), `${a} != ${b}`);

test('nomor gambar menurut waktu: kecepatan, mengulang, dan berhenti di akhir', () => {
  const a: Anim = { width: 10, height: 10, cols: 3, rows: 1, sheets: 2, delays: [100, 300, 100, 500] }, loop = { speed: 1, repeat: true };
  assert.equal(animSeconds(a), 1);
  assert.deepEqual([0, 0.099, 0.1, 0.399, 0.4, 0.5, 0.999, 1, 1.1].map((t) => animFrame(a, t, loop)), [0, 0, 1, 1, 2, 3, 3, 0, 1]);
  assert.deepEqual([0.05, 0.2, 0.6, 9].map((t) => animFrame(a, t, { speed: 2, repeat: false })), [1, 2, 3, 3]);
  assert.deepEqual(animCell(a, 4), { sheet: 1, x: 13, y: 1 });
  for (const [w, h, n] of [[480, 480, 600], [1920, 1080, 90], [64, 64, 12], [100, 4000, 40]] as const) {
    const s = animSheets(w, h, n);
    assert.ok(s.cols * s.rows * s.sheets >= n && s.cols * (s.width + 2) <= 4096 && s.rows * (s.height + 2) <= 4096, JSON.stringify(s));
    assert.ok(Math.abs(s.width / s.height / (w / h) - 1) < 0.05);
  }
});

test('GIF dan APNG: jumlah, lama, dan warna tiap gambar benar, dasarnya tembus pandang', async () => {
  const input = ['-framerate', '5', '-i', file('f%d.png')];
  await ffmpeg({ args: [...input, '-vf', 'split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse', file('stiker.gif')] });
  await ffmpeg({ args: [...input, '-plays', '0', '-f', 'apng', file('stiker.png')] });
  assert.deepEqual([animKind(file('stiker.gif')), animKind(file('stiker.png')), animKind(file('f0.png'))], ['gif', 'apng', null]);
  for (const n of ['stiker.gif', 'stiker.png']) {
    const m = await ready(file(n));
    assert.deepEqual([m.kind, m.width, m.height, m.anim!.delays], ['image', 120, 80, [200, 200, 200, 200]], n);
    for (let i = 0; i < 4; i++) { const c = COLORS[i]!; near(await pixel(m, i, i * 20 + 20, 40), [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)).concat(255)); assert.equal((await pixel(m, i, 118, 4))[3], 0, `${n}: dasar`); if (i) assert.equal((await pixel(m, i, 4, 40))[3], 0, `${n}: gambar sebelumnya tidak tertinggal`); }
  }
  assert.equal((await ready(file('f0.png'))).anim, undefined);
});

test('WebP bergerak: gambar sebagian, ditumpuk, ditimpa, dan dikosongkan', async () => {
  const dot = (c: string, w = 40, h = 40) => { const k = createCanvas(w, h), x = k.getContext('2d'); if (c) { x.fillStyle = c; x.fillRect(0, 0, w, h); } return k; };
  writeFileSync(file('a.webp'), webp([
    { x: 0, y: 0, picture: dot('#ff0000'), delay: 120, flags: 0 },
    { x: 60, y: 20, picture: dot('#0000ff'), delay: 5, flags: 1 },
    { x: 0, y: 0, picture: dot('', 20, 20), delay: 300, flags: 2 },
  ]));
  const info = readWebp(readFileSync(file('a.webp')));
  assert.deepEqual([info.width, info.height, info.frames.length], [120, 80, 3]);
  const m = await ready(file('a.webp'));
  assert.deepEqual([m.width, m.height, m.anim!.delays], [120, 80, [120, 100, 300]], 'lama 10 ms ke bawah menjadi 100 ms seperti di browser');
  near(await pixel(m, 1, 10, 10), [255, 0, 0, 255]); near(await pixel(m, 1, 80, 40), [0, 0, 255, 255]);
  assert.equal((await pixel(m, 2, 80, 40))[3], 0, 'daerah yang dikosongkan'); assert.equal((await pixel(m, 2, 10, 10))[3], 0, 'daerah yang ditimpa'); near(await pixel(m, 2, 30, 30), [255, 0, 0, 255]);
});

test('ekspor menampilkan gambar yang tepat di setiap frame, juga dengan warna yang diubah dan mode campuran', { skip: !opencl && 'butuh OpenCL' }, async () => {
  const m = await ready(file('stiker.gif')), W = 480, H = 320;
  const render = async (patch = {}) => {
    const p = applyOps(createProject('x', { width: W, height: H }), [{ op: 'overlay.add', overlay: { id: 'o', type: 'image', mediaId: m.id, start: 1, duration: 3, width: 0.5, animIn: 'none', animOut: 'none', ...patch } }], findMedia);
    const count = 100, g = await Graph.create(W, H, 30, count), src = g.input('-f', 'lavfi', '-i', `color=0xc0c0c0:s=${W}x${H}:r=30:d=${count / 30}`), base = g.label('dasar');
    g.add(`[${src}:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,settb=1/30,setpts=N,setparams=range=tv:colorspace=bt709[${base}]`);
    const out = await g.overlays(base, p, 1, { mode: 'flat' }), rgb = g.label('rgb'), size = W * H * 3, chunks: Buffer[] = [];
    g.add(`[${out}]scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24[${rgb}]`);
    const { args, input, pipes } = g.build(rgb, ['-f', 'rawvideo', 'pipe:1']);
    await ffmpeg({ args, input, pipes, cwd: ROOT, onStdout: (c) => chunks.push(c) });
    const all = Buffer.concat(chunks);
    assert.equal(all.length / size, count);
    // t = detik sejak gambarnya muncul, i = kotak keberapa yang diperiksa
    return (t: number, i: number) => { const at = Math.round(t * 30) * size + (160 * W + 120 + (i * 20 + 20) * 2) * 3; return [...all.subarray(at, at + 3)]; };
  };
  const plain = await render(), under = [192, 192, 192];
  near(plain(0.05, 0), [255, 0, 0], 30); near(plain(0.05, 3), under, 8); near(plain(0.25, 1), [0, 255, 0], 30); near(plain(0.65, 3), [255, 255, 0], 30); near(plain(0.65, 0), under, 8);
  near(plain(0.85, 0), [255, 0, 0], 30); near(plain(2.25, 3), [255, 255, 0], 30); near(plain(3.1, 2), under, 8);
  near((await render({ speed: 2 }))(0.25, 2), [0, 0, 255], 30);
  const once = await render({ repeat: false }); near(once(0.45, 2), [0, 0, 255], 30); near(once(2.9, 3), [255, 255, 0], 30);
  const grey = await render({ grade: { saturation: 0 } }); for (const t of [0.05, 0.45]) { const c = grey(t, t < 0.2 ? 0 : 2); assert.ok(Math.max(...c) - Math.min(...c) < 14, `abu-abu: ${c}`); } near(grey(0.05, 3), under, 8);
  near((await render({ blend: 'multiply' }))(0.05, 0), [192, 0, 0], 30);
  near((await render({ flipX: true }))(0.05, 4), [255, 0, 0], 30);
  assert.ok(DIRS.media.startsWith(dir));
});
