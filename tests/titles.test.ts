/** Judul: teks beranimasi, bentuk, template, grup, dan gabungannya di mesin render. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { palette } from '../shared/groups.ts';
import { countAt, isPlain, layoutText, unitState } from '../shared/letters.ts';
import { applyOps, createProject, type OpInput } from '../shared/ops.ts';
import type { Pen } from '../shared/pen.ts';
import { BLENDS, Letters, CUTOUTS, Overlay, ShapeOverlay, TextOverlay, TRANSITIONS } from '../shared/project.ts';
import { drawShape, maskLines, SHAPE_LABELS, shapeBox, shapeLines, type ShapeName } from '../shared/shapes.ts';
import { builtinTemplates, placeTemplate, Template, TEMPLATE_CATEGORIES } from '../shared/templates.ts';
import { layersOf, overlayLanes } from '../shared/tracks.ts';

const DIR = (process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-judul-')));
const { Graph } = await import('../server/lib/graph.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts'), { ROOT, DIR: DIRS } = await import('../server/lib/paths.ts');
const { findTemplate, listTemplates, removeTemplate, saveTemplate } = await import('../server/lib/templates.ts');
const { opencl } = await gpu();

const text = (o: object = {}) => TextOverlay.parse({ id: 't', type: 'text', text: 'Halo dunia', start: 0, duration: 4, x: 0.5, y: 0.5, ...o });
const shape = (o: object = {}) => ShapeOverlay.parse({ id: 's', type: 'shape', start: 0, duration: 4, x: 0.5, y: 0.5, ...o });
const none = () => undefined;
const pen = () => createCanvas(16, 16).getContext('2d') as unknown as Pen;

test('teks dari proyek lama tetap digambar dengan cara lama', () => {
  assert.ok(isPlain(text()));
  for (const o of [{ glow: { color: '#ffffff', size: 0.3 } }, { spacing: 0.1 }, { uppercase: true }, { gradient: { to: '#ff0000' } }, { letters: { in: 'rise' } }, { text: 'kata *penting*', accent: { color: '#ffcc00' } }, { origin: 'left' }]) assert.ok(!isPlain(text(o)), JSON.stringify(o));
});

test('huruf masuk bergiliran, diam di tengah, dan pergi sebelum teksnya habis', () => {
  for (const kind of ['type', 'fade', 'rise', 'drop', 'pop', 'blur', 'slide', 'flip', 'spin', 'reveal'] as const) {
    const l = Letters.parse({ in: kind, out: kind, inTime: 1, outTime: 1 }), at = (i: number, t: number) => unitState(l, i, 10, t, 4);
    // "reveal" menyembunyikan huruf dengan potongan barisnya, bukan dengan transparansi.
    const unseen = (i: number, t: number) => { const s = at(i, t); return s.a < 0.02 || (s.clip && Math.abs(s.dy) > 1.2); };
    assert.ok(unseen(9, 0.01) && unseen(0, 3.999), kind);
    for (let i = 0; i < 10; i++) assert.deepEqual(at(i, 2), { a: 1, dx: 0, dy: 0, sx: 1, sy: 1, r: 0, blur: 0, clip: false }, kind);
    assert.ok(at(0, 0.4).a >= at(9, 0.4).a, `${kind}: huruf pertama lebih dulu`);
  }
});

test('angka berjalan berhenti tepat di tujuan dan memakai titik ribuan', () => {
  const count = (c: object) => text({ text: '{n}', count: c }).count!;
  assert.equal(countAt(count({ from: 0, to: 10000, time: 2 }), 5), '10.000');
  assert.equal(countAt(count({ from: 0, to: 10000, time: 2 }), 0), '0');
  assert.equal(countAt(count({ from: 0, to: 4.9, decimals: 1, time: 2 }), 2), '4,9');
  assert.equal(countAt(count({ from: 90, to: 0, time: 90, clock: true, ease: false }), 0), '01:30');
  // Hitung mundur 3 detik menampilkan "3" sepanjang detik pertama.
  const down = count({ from: 3, to: 0, time: 3, ease: false });
  assert.deepEqual([0.1, 0.9, 1.1, 2.9, 3].map((t) => countAt(down, t)), ['3', '3', '2', '1', '0']);
});

test('teks yang tepinya dikunci tetap mulai di tempat yang sama berapa pun panjangnya', () => {
  const left = (s: string) => layoutText(pen(), text({ text: s, origin: 'left', align: 'left', x: 0.1, maxWidth: 0.9 }), 1920, 1080).rows[0]!.x, right = layoutText(pen(), text({ origin: 'right', align: 'right', x: 0.9 }), 1920, 1080).rows[0]!;
  assert.ok(Math.abs(left('Ayu') - 192) < 1 && Math.abs(left('Ayu Lestari Wulandari') - 192) < 1);
  assert.ok(Math.abs(right.x + right.width - 1728) < 1);
});

test('semua bentuk dan topeng punya garis yang utuh, dan kotaknya memuat gambarnya', () => {
  const c = createCanvas(400, 400), p = c.getContext('2d');
  for (const name of Object.keys(SHAPE_LABELS) as ShapeName[]) {
    const o = shape({ shape: name, width: 0.4, height: 0.3, bend: 0.3, fill: '#ff0000', stroke: '#00ff00', strokeWidth: 0.01, shadow: false }), b = shapeBox(o, 400);
    for (const l of shapeLines(o, 160, 120)) assert.ok(l.p.length > 1 && l.p.every((q) => q.every(Number.isFinite)), name);
    assert.ok(b.width > 0 && b.height > 0, name);
    p.reset(); p.translate(200, 200);
    drawShape(p as unknown as Pen, o, 400, { drawn: 1, progress: 0.5 });
    const px = p.getImageData(0, 0, 400, 400).data;
    let seen = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i]!) seen++;
    if (name !== 'spotlight') assert.ok(seen > 200, `${name}: ${seen} piksel`);
  }
  for (const m of CUTOUTS) if (m !== 'none') assert.ok(maskLines(m, 100, 80).every(([x, y]) => Math.abs(x) < 51 && Math.abs(y) < 41), m);
});

test('56 template bawaan sah, beragam, dan tetap di dalam layar pada video mendatar, kotak, dan tegak', () => {
  const list = builtinTemplates(), out: string[] = [];
  assert.ok(list.length >= 30, `${list.length} template`);
  assert.equal(new Set(list.map((t) => t.id)).size, list.length);
  for (const c of Object.keys(TEMPLATE_CATEGORIES)) assert.ok(list.some((t) => t.category === c), `kelompok ${c} kosong`);
  for (const t of list) {
    Template.parse(t);
    for (const [width, height] of [[1920, 1080], [1080, 1080], [1080, 1920]] as const) {
      const placed = placeTemplate(t, { width, height }, 10, 4), S = Math.min(width, height);
      assert.equal(new Set(placed.map((o) => o.group)).size, 1);
      for (const o of placed) {
        Overlay.parse(o);
        assert.ok(o.start >= 10 && o.start + o.duration <= 14.01, `${t.id}: waktu`);
        if (o.type !== 'text') continue;
        const b = layoutText(pen(), o, width, height), x0 = Math.min(...b.rows.map((r) => r.x)), x1 = Math.max(...b.rows.map((r) => r.x + r.width));
        if (x0 < 0 || x1 > width || b.y < -0.02 * S || b.y + b.height > height + 0.02 * S) out.push(`${t.id} ${width}x${height} "${o.text}" ${[x0, b.y, x1, b.y + b.height].map(Math.round)}`);
      }
    }
  }
  assert.deepEqual(out, [], 'teks keluar layar');
});

test('satu grup dipindah, diperbesar, diganti warnanya, dan diatur waktunya sebagai satu benda', () => {
  const add = (id: string, o: object): OpInput => ({ op: 'overlay.add', overlay: { id, type: 'text', text: id, start: 1, duration: 4, x: 0.4, y: 0.4, size: 0.1, color: '#ffcc00', group: 'g', groupName: 'Judul', ...o } }) as OpInput;
  const p = applyOps(createProject('t'), [add('a', {}), add('b', { x: 0.6, y: 0.6, start: 2, duration: 3 }), add('lain', { group: null, groupName: '' })], none), of = (q: typeof p, id: string) => q.overlays.find((o) => o.id === id)! as TextOverlay;
  const moved = applyOps(p, [{ op: 'overlays.move', group: 'g', dx: 0.1, dy: 0, scale: 2 }], none);
  assert.deepEqual(['a', 'b'].map((i) => [of(moved, i).x, of(moved, i).y, of(moved, i).size]), [[0.4, 0.3, 0.2], [0.8, 0.7, 0.2]]);
  assert.deepEqual([of(moved, 'lain').x, of(moved, 'lain').size], [0.4, 0.1]);
  const red = applyOps(p, [{ op: 'overlays.color', group: 'g', from: '#FFCC00', to: '#aa0000' }], none);
  assert.deepEqual([of(red, 'a').color, of(red, 'b').color, of(red, 'lain').color], ['#aa0000', '#aa0000', '#ffcc00']);
  assert.ok(palette([of(red, 'a')]).includes('#aa0000'));
  const later = applyOps(p, [{ op: 'overlays.time', group: 'g', start: 10, duration: 8 }], none);
  assert.deepEqual([of(later, 'a').start, of(later, 'a').duration, of(later, 'b').start, of(later, 'b').start + of(later, 'b').duration], [10, 8, 11, 18]);
  assert.equal(applyOps(p, [{ op: 'overlays.remove', group: 'g' }], none).overlays.length, 1);
  assert.throws(() => applyOps(p, [{ op: 'overlays.move', group: 'tidakada', dx: 0.1 }], none));
  const free = applyOps(p, [{ op: 'overlays.group', ids: ['a', 'b'], group: null }], none);
  assert.ok(free.overlays.every((o) => !o.group && !o.groupName));
});

test('grup menempati satu lajur di timeline dan urutannya dipindah bersama', () => {
  const add = (id: string, group: string | null): OpInput => ({ op: 'overlay.add', overlay: { id, type: 'text', text: id, start: 0, duration: 4, x: 0.5, y: 0.5, group } }) as OpInput;
  const p = applyOps(createProject('t'), [add('bawah', null), add('g1', 'g'), add('g2', 'g'), add('atas', null)], none);
  assert.equal(layersOf(p.overlays).length, 3);
  const lanes = overlayLanes(p.overlays);
  assert.equal(lanes.get('g1'), lanes.get('g2'));
  assert.ok(lanes.get('bawah')! < lanes.get('g1')! && lanes.get('g1')! < lanes.get('atas')!);
  assert.deepEqual(applyOps(p, [{ op: 'overlay.order', id: 'g2', to: 'front' }], none).overlays.map((o) => o.id), ['bawah', 'atas', 'g1', 'g2']);
});

test('template buatan sendiri tersimpan di workspace, bisa dipakai lagi, dan masuk tempat sampah saat dihapus', () => {
  const { id: _id, ...plain } = builtinTemplates()[0]!, mine = saveTemplate({ ...plain, name: 'Punyaku' });
  assert.equal(findTemplate(mine.id).name, 'Punyaku');
  writeFileSync(join(DIRS.templates, 'rusak.json'), '{');
  assert.deepEqual(listTemplates().map((t) => t.id), [mine.id], 'satu berkas rusak tidak menghilangkan yang lain');
  assert.throws(() => saveTemplate({ ...plain, id: builtinTemplates()[0]!.id }), /bawaan/);
  assert.throws(() => saveTemplate({ ...plain, id: '../keluar' }));
  removeTemplate(mine.id);
  assert.ok(!existsSync(join(DIRS.templates, `${mine.id}.json`)));
  assert.throws(() => findTemplate(mine.id), /tidak ditemukan/);
});

const W = 320, H = 180;
async function frames(count: number, build: (g: Awaited<ReturnType<typeof Graph.create>>, base: string) => Promise<string> | string, deep = false): Promise<(f: number, x: number, y: number) => [number, number, number]> {
  const g = await Graph.create(W, H, 30, count, deep), src = g.input('-f', 'lavfi', '-i', `color=0x406080:s=${W}x${H}:r=30:d=${count / 30}`), base = g.label('dasar');
  g.add(`[${src}:v]scale=out_color_matrix=bt709:out_range=tv,format=${deep ? 'yuv420p10le' : 'yuv420p'},setparams=range=tv[${base}]`);
  const last = await build(g, base), l = g.label('rgb');
  g.add(`[${last}]scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24[${l}]`);
  const { args, input, pipes } = g.build(l, ['-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']), chunks: Buffer[] = [];
  await ffmpeg({ args, input, pipes, cwd: ROOT, onStdout: (c) => chunks.push(c) });
  const px = Buffer.concat(chunks);
  assert.equal(px.length, W * H * 3 * count, 'jumlah frame');
  return (f, x, y) => { const i = (f * W * H + y * W + x) * 3; return [px[i]!, px[i + 1]!, px[i + 2]!]; };
}
const skip = !opencl && 'GPU dengan OpenCL tidak ada';

test('bentuk dan teks beranimasi digambar mesin render pada frame yang benar', { skip }, async () => {
  const list = [
    // Garis yang digambar dari kiri ke kanan selama 1 detik.
    shape({ id: 'g', shape: 'line', x: 0.5, y: 0.2, width: 1.6, strokeWidth: 0.05, stroke: '#ffffff', animIn: 'draw', animInTime: 1, animOut: 'none', duration: 2 }),
    shape({ id: 'k', shape: 'rect', x: 0.5, y: 0.7, width: 0.5, height: 0.3, fill: '#ff0000', stroke: null, animIn: 'none', animOut: 'none', duration: 1 }),
  ].map((o) => Overlay.parse(o));
  const at = await frames(60, (g, base) => g.overlays(base, { overlays: list, captions: { visible: false, items: [] } as never, clips: [] }, 0, { mode: 'flat' }));
  const white = (c: number[]) => c.every((v) => v > 200), red = (c: number[]) => c[0]! > 180 && c[1]! < 60;
  assert.ok(!white(at(6, 280, 36)) && white(at(45, 280, 36)) && white(at(20, 30, 36)), 'garis belum sampai di kanan pada awalnya');
  assert.ok(red(at(15, 160, 126)) && !red(at(40, 160, 126)), 'kotak hanya tampil satu detik');
});

for (const deep of [false, true]) test(`mode campuran memakai rumus yang benar pada gambar ${deep ? 10 : 8}-bit`, { skip }, async () => {
  // Warna dasarnya dibaca dari hasil tanpa bentuk: FFmpeg sudah membulatkannya saat mengubah ke yuv.
  const none = await frames(2, (_g, b) => b, deep), base = none(1, 160, 90), top = [0xc0, 0x80, 0x40];
  const want: Partial<Record<(typeof BLENDS)[number], (b: number, t: number) => number>> = { multiply: (b, t) => b * t, screen: (b, t) => 1 - (1 - b) * (1 - t), add: (b, t) => Math.min(1, b + t), overlay: (b, t) => (b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t)) };
  want.normal = (_b, t) => t;
  for (const [blend, f] of Object.entries(want)) {
    const o = Overlay.parse(shape({ shape: 'rect', width: 0.6, height: 0.6, fill: '#c08040', stroke: null, animIn: 'none', animOut: 'none', duration: 1, blend }));
    const at = await frames(2, (g, b) => g.overlays(b, { overlays: [o], captions: { visible: false, items: [] } as never, clips: [] }, 0, { mode: 'flat' }), deep), seen = at(1, 160, 90), corner = at(1, 10, 10);
    base.forEach((b, i) => assert.ok(Math.abs(seen[i]! - 255 * f(b / 255, top[i]! / 255)) <= 6, `${blend}: ${seen}`));
    base.forEach((b, i) => assert.ok(Math.abs(corner[i]! - b) <= 1, `${blend}: warna di luar bentuk berubah ${corner}`));
  }
});

test('semua transisi mulai dari gambar pertama dan berakhir di gambar kedua', { skip }, async () => {
  const broken: string[] = [];
  for (const kind of TRANSITIONS.filter((x) => x !== 'none')) {
    const at = await frames(16, (g, base) => {
      const src = g.input('-f', 'lavfi', '-i', `color=0xc0a040:s=${W}x${H}:r=30:d=${16 / 30}`), b = g.label('kedua');
      g.add(`[${src}:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv[${b}]`);
      return g.transition(base, b, kind, false);
    });
    const a = at(0, 200, 60), z = at(15, 200, 60);
    if (Math.abs(a[0] - 0x40) > 60 || Math.abs(z[0] - 0xc0) > 60) broken.push(`${kind}: ${a} -> ${z}`);
  }
  assert.deepEqual(broken, []);
});

test('folder uji berada di luar data pemakai', () => assert.ok(DIR.startsWith(tmpdir())));

test('FFmpeg yang terpasang menerima gambar mentah dari pipa', async () => {
  // Ekspor lengkap butuh kartu grafis, jadi tidak berjalan di CI; opsi masukannya bisa ditolak versi FFmpeg yang lebih baru.
  const { ffmpeg, rawPictures } = await import('../server/lib/ffmpeg.ts'), out: Buffer[] = [];
  await ffmpeg({ args: [...rawPictures(4, 2, '30', 3), '-f', 'rawvideo', 'pipe:1'], pipes: [[new Uint8Array(32).fill(9), new Uint8Array(32).fill(200)]], onStdout: (c) => out.push(c) });
  assert.deepEqual([Buffer.concat(out).length, Buffer.concat(out)[0], Buffer.concat(out)[63]], [64, 9, 200]);
});
