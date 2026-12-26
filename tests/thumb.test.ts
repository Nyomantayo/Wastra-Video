/** Sampul YouTube: tulisannya selalu muat, benda dihapus tanpa bekas, dan hasil server sesuai rancangannya. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { applyOps, createProject } from '../shared/ops.ts';
import { cropOf, THUMB_H, THUMB_PRESETS, THUMB_W, ThumbDesign, thumbFonts, thumbNotes, thumbText } from '../shared/thumb.ts';

const dir = mkdtempSync(join(tmpdir(), 'wastra-sampul-'));
process.env.EDITOR_WORKSPACE = dir;
const { gpu } = await import('../server/lib/gpu.ts'), { useFont } = await import('../server/lib/fonts.ts'), { patchFill, smoothFill } = await import('../server/lib/patch-fill.ts');
const { composeThumb, pictureScore, thumbBase, thumbPicks } = await import('../server/lib/thumb.ts'), { importFile } = await import('../server/media.ts'), { findMedia } = await import('../server/lib/store.ts');
const { opencl } = await gpu(), design = (o: object = {}) => ThumbDesign.parse({ t: 0, ...o }), pen = createCanvas(8, 8).getContext('2d') as never;

test('tulisan pendek maupun panjang selalu muat di dalam gambar, di semua gaya', () => {
  for (const preset of THUMB_PRESETS) {
    for (const f of thumbFonts({ preset })) useFont(f);
    for (const title of ['BALI', 'Pagi di *desa* tersembunyi', 'Perjalanan panjang menyusuri sungai sampai ke air terjun paling tinggi di pulau ini', 'Pertanggungjawabannya']) {
      const t = thumbText(pen, design({ preset, title, sub: 'Bangli, Bali' }));
      if (preset === 'tanpa') { assert.equal(t, null); continue; }
      const b = t!.box; assert.ok(b.x >= -1 && b.y >= -1 && b.x + b.width <= THUMB_W + 1 && b.y + b.height <= THUMB_H + 1, `${preset}: ${title} ${JSON.stringify(b)}`);
      assert.ok(t!.items.length >= 1 && t!.items.every((i) => !i.text.includes('\n\n')));
    }
  }
  const short = thumbText(pen, design({ title: 'BALI' }))!, long = thumbText(pen, design({ title: 'Perjalanan panjang menyusuri sungai sampai ke air terjun' }))!;
  assert.ok(short.size > long.size * 1.5, 'kata yang sedikit memakai huruf yang jauh lebih besar');
  assert.equal(thumbText(pen, design()), null);
});

test('peringatan hanya muncul bila sampulnya memang sulit dibaca', () => {
  const notes = (o: object) => { const d = design(o); return thumbNotes(d, thumbText(pen, d)).join(' '); };
  assert.equal(notes({ title: 'Desa tersembunyi' }), '');
  assert.match(notes({ title: 'satu dua tiga empat lima enam tujuh' }), /Tulisannya panjang/);
  assert.match(notes({ title: 'BALI', scale: 0.4, preset: 'bersih', sub: '' }) + notes({ title: 'Perjalanan panjang menyusuri sungai sampai air terjun tertinggi', scale: 0.4 }), /terlalu kecil/);
  assert.match(notes({ title: 'BALI', move: { x: 0.6, y: 0 } }), /pojok|Pojok|keluar/);
  // Judul yang lebar tidak menutupi pojok bila di bawahnya masih ada tulisan kecil yang pendek.
  assert.equal(notes({ title: 'HUTAN *RAHASIA*', sub: 'di belakang rumah' }), '');
  assert.match(notes({ title: 'HUTAN *RAHASIA*', sub: '' }), /Pojok kanan bawah/);
});

test('potongan gambar tidak pernah keluar dari tepinya, dan rancangan lama tetap dibaca', () => {
  assert.deepEqual(cropOf({ zoom: 1, x: 0.9, y: 0.1 }), { x: 0, y: 0, width: 1, height: 1 });
  assert.deepEqual(cropOf({ zoom: 2, x: 0.9, y: 0.1 }), { x: 0.5, y: 0, width: 0.5, height: 0.5 });
  assert.throws(() => design({ erase: Array.from({ length: 7 }, () => ({ x: 0.5, y: 0.5, w: 0.1, h: 0.1 })) }));
});

test('lubang diisi mengikuti pola sekitarnya, dan bagian lain tidak berubah', () => {
  const w = 220, h = 160, px = new Uint8Array(w * h * 4), stripe = (x: number) => (x % 12 < 6 ? 60 : 200), mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = stripe(x); px[i + 3] = 255; }
  for (let y = 60; y < 100; y++) for (let x = 90; x < 130; x++) { const i = y * w + x; mask[i] = 1; px[i * 4] = 255; px[i * 4 + 1] = px[i * 4 + 2] = 0; }
  const before = px.slice(); patchFill(px, w, h, mask);
  let off = 0, red = 0, n = 0;
  for (let i = 0; i < w * h; i++) { if (!mask[i]) { assert.equal(px[i * 4], before[i * 4]); continue; } n++; off += Math.abs(px[i * 4]! - stripe(i % w)); if (px[i * 4]! - px[i * 4 + 1]! > 25) red++; }
  assert.ok(off / n < 35, `garisnya harus menyambung, beda rata-rata ${off / n}`); assert.equal(red, 0, 'warna bendanya tidak boleh tersisa');
  const flat = new Float32Array(40 * 40 * 3).fill(90), hole = new Uint8Array(1600); for (let i = 600; i < 1000; i++) { hole[i] = 1; flat.fill(0, i * 3, i * 3 + 3); }
  smoothFill(flat, hole, 40, 40); assert.ok(flat.every((v) => Math.abs(v - 90) < 2));
});

test('gambar yang tajam dan berwarna dinilai lebih baik daripada yang gelap atau rata', () => {
  const make = (f: (x: number, y: number) => number[]) => { const px = new Uint8Array(96 * 54 * 4); for (let y = 0; y < 54; y++) for (let x = 0; x < 96; x++) px.set([...f(x, y), 255], (y * 96 + x) * 4); return pictureScore(px, 96, 54).score; };
  const good = make((x, y) => ((x >> 2) + (y >> 2)) % 2 ? [220, 120, 40] : [40, 110, 170]), dark = make((x) => [x % 9, 4, 6]), flat = make(() => [128, 128, 128]), white = make(() => [255, 255, 255]);
  assert.ok(good > flat + 0.3 && flat > dark && flat > white, [good, flat, dark, white].join());
});

test('sampul dari server: ukuran, tulisan, tanda, dan benda yang dihapus', { skip: !opencl && 'butuh OpenCL' }, async () => {
  const c = createCanvas(1920, 1080), x = c.getContext('2d'), sky = x.createLinearGradient(0, 0, 0, 1080); sky.addColorStop(0, '#3c78b4'); sky.addColorStop(1, '#6a9a5a');
  x.fillStyle = sky; x.fillRect(0, 0, 1920, 1080); x.fillStyle = '#ff00ff'; x.beginPath(); x.arc(1440, 400, 70, 0, Math.PI * 2); x.fill();
  writeFileSync(join(dir, 'latar.png'), c.toBuffer('image/png'));
  const m = await importFile(join(dir, 'latar.png')); for (let i = 0; i < 200 && findMedia(m.id)?.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 50));
  const p = applyOps(createProject('x', { width: 1920, height: 1080 }), [{ op: 'clip.add', clip: { mediaId: m.id, in: 0, out: 4 } }], findMedia);
  const read = async (o: object) => { const { jpg, notes } = await composeThumb(p, design(o)), img = await loadImage(jpg), k = createCanvas(img.width, img.height), q = k.getContext('2d'); assert.ok(jpg.length < 2_000_000); q.drawImage(img, 0, 0); return { w: img.width, h: img.height, notes, at: (u: number, v: number) => [...q.getImageData(Math.round(u * 1280), Math.round(v * 720), 1, 1).data].slice(0, 3) }; };
  const plain = await read({ vivid: 0 }); assert.deepEqual([plain.w, plain.h, plain.notes], [1280, 720, []]);
  const [r, g, b] = plain.at(0.75, 0.37); assert.ok(r! > 200 && g! < 60 && b! > 200, `bendanya ada: ${[r, g, b]}`);
  const gone = await read({ vivid: 0, erase: [{ x: 0.75, y: 0.37, w: 0.1, h: 0.18 }], extras: [{ kind: 'panah', x: 0.3, y: 0.3, size: 0.4 }] }), a = gone.at(0.75, 0.37), near = gone.at(0.9, 0.37);
  assert.ok(a.every((v, i) => Math.abs(v - near[i]!) < 25), `bekasnya menyatu dengan langit: ${a} dan ${near}`);
  const tip = gone.at(0.3 + (0.19 * 720) / 1280, 0.3 + 0.06); assert.ok(tip[0]! > 190 && tip[1]! < 80, `ujung panah merah: ${tip}`);
  const zoomed = await read({ vivid: 0, crop: { zoom: 2, x: 0.75, y: 0.37 } }).then((z) => z.at(0.5, 0.5)); assert.ok(zoomed[0]! > 200 && zoomed[1]! < 60, 'potongan berpusat di bendanya');
  const base = await thumbBase(p, { t: 0, view: null, erase: [], model: null }); assert.match(base.frame, /^sampul-[0-9a-f]{20}\.jpg$/); assert.equal(base.subject, null);
  const picks = await thumbPicks(p); assert.ok(picks.length >= 1 && picks.every((k) => k.t >= 0 && k.t < 4));
});

test('sampul memakai warna yang sama dengan videonya, juga dari grup warna dan warna seluruh video', { skip: !opencl && 'butuh OpenCL' }, async () => {
  const c = createCanvas(320, 180), x = c.getContext('2d'); x.fillStyle = '#d02020'; x.fillRect(0, 0, 320, 180);
  writeFileSync(join(dir, 'merah.png'), c.toBuffer('image/png'));
  const m = await importFile(join(dir, 'merah.png'), { wait: true }), gray = { grade: { saturation: 0 } }, clip = { op: 'clip.add' as const, clip: { id: 'k', mediaId: m.id, in: 0, out: 3 } };
  const red = async (ops: object[]) => { const p = applyOps(createProject('w'), [clip, ...ops] as never, findMedia), b = await thumbBase(p, { t: 1, view: null, erase: [], model: null }), y = createCanvas(8, 8).getContext('2d'); y.drawImage(await loadImage(join(dir, 'render-cache', 'img', b.frame)), 0, 0, 8, 8); const d = y.getImageData(4, 4, 1, 1).data; return d[0]! - d[1]!; };
  assert.ok(await red([]) > 120);
  assert.ok(Math.abs(await red([{ op: 'project.update', master: gray }])) < 12, 'warna seluruh video');
  assert.ok(Math.abs(await red([{ op: 'group.add', group: { id: 'g', name: 'g', ...gray }, clipIds: ['k'] }])) < 12, 'grup warna');
});
