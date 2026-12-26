/** Langkah warna lengkap: log, area, warna grup dan seluruh video. Kernel dibandingkan dengan rumus di shared/, tanpa GPU bagian itu dilewati. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Media } from '../shared/project.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-grading-'));
const { bakeColor, bakeLayers, gradeRgb, layered, logTable, sampleLut, toningOf, toRgb, toYuv } = await import('../shared/color.ts');
const { applyMasks, maskBlock, maskWeight, pickFrom } = await import('../shared/mask.ts'), { logToLinear } = await import('../shared/log.ts');
const { flatLook, flatView } = await import('../shared/layers.ts'), { bend } = await import('../shared/warp.ts'), { cameraAt, projectionRadius, viewRotation } = await import('../shared/camera.ts');
const { applyOps, createProject } = await import('../shared/ops.ts'), { Clip, ClipGroup, Master, Overlay, Project } = await import('../shared/project.ts');
const { logIn } = await import('../server/lib/logguess.ts');
type Rgb = [number, number, number];
const near = (a: number, b: number, e: number, note = '') => assert.ok(Math.abs(a - b) <= e, `${note} ${a} seharusnya ${b}`);

test('rumus log cocok dengan angka abu-abu 18% dan putih 90% yang diterbitkan pembuat kamera', () => {
  // Kode 10-bit resmi: S-Log3 420 dan 598, V-Log 433 dan 602, C-Log3 0,343; Apple Log dan D-Log dari rumusnya.
  near(logToLinear('slog3', (420 / 1023 * 1023 - 64) / 876, false), 0.18, 0.001, 'S-Log3 abu-abu');
  near(logToLinear('slog3', (598 - 64) / 876, false), 0.9, 0.006, 'S-Log3 putih');
  near(logToLinear('vlog', (433 - 64) / 876, false), 0.18, 0.001, 'V-Log abu-abu');
  near(logToLinear('vlog', (602 - 64) / 876, false), 0.9, 0.006, 'V-Log putih');
  near(logToLinear('applelog', 0.48827, false), 0.18, 0.001, 'Apple Log abu-abu');
  near(logToLinear('dlog', (0.39876 * 1023 - 64) / 876, false), 0.18, 0.001, 'D-Log abu-abu');
  for (const k of ['slog3', 'clog3', 'vlog', 'applelog', 'dlog'] as const) for (const wide of [false, true]) {
    let last = -1;
    for (let v = 0; v <= 1; v += 0.05) { const [r, g, b] = sampleLut(logTable(k, wide), [v, v, v]); assert.ok(Math.abs(r - g) < 0.004 && Math.abs(g - b) < 0.004, `${k}: abu-abu tetap abu-abu`); assert.ok(g >= last - 1e-6, `${k}: terang selalu naik`); last = g; }
  }
});

test('nama lengkung log dikenali dari catatan kamera, tanpa tertipu judul file', () => {
  assert.equal(logIn('<CaptureGammaEquation value="s-log3-cine"/>'), 'slog3');
  assert.equal(logIn('Gamma: V-Log'), 'vlog');
  assert.equal(logIn('Canon Log 3'), 'clog3');
  assert.equal(logIn('[color_md : d_log]'), 'dlog');
  for (const s of ['[color_md : dlog_m]', 'd-log m', 'vlog liburan ke Bali', 'V-Logs', 'catalog 3', 'blog']) assert.equal(logIn(s), undefined, s);
});

const grade = { exposure: 1.15, contrast: 1.1, saturation: 1.3, temperature: 0.3, tint: -0.1, highlights: -0.3, shadows: 0.3 };
const mask = (o: object) => ({ id: 'm', ...o });
test('area: tengahnya penuh, luarnya nol, dibalik berlawanan, dan pilihan warna hanya mengenai warnanya', () => {
  const at = (o: object, v: number[], c: Rgb = [0.2, 0.4, 0.8]) => maskWeight(maskBlock(Clip.parse({ id: 'c', mediaId: 'm', in: 0, out: 1, masks: [mask(o)] }).masks, 0, null, 0.5625), 0, c, v, true);
  const oval = { shape: 'ellipse', width: 40, height: 20, soft: 0.5 };
  near(at(oval, [0, 0, 1]), 1, 1e-6); near(at(oval, [0.25, 0, 1]), 0, 1e-6); near(at({ ...oval, invert: true }, [0.25, 0, 1]), 1, 1e-6);
  near(at({ ...oval, turn: 90 }, [0, 0.09, 1]), 1, 1e-6, 'elips yang diputar'); near(at(oval, [0, 0.09, 1]), 0.1, 0.1, 'elips tegak lurus');
  near(at({ shape: 'line', height: 20 }, [0.3, -0.3, 1]), 1, 1e-6, 'atas garis'); near(at({ shape: 'line', height: 20 }, [0.3, 0.3, 1]), 0, 1e-6, 'bawah garis');
  const sky = { shape: 'all', pick: pickFrom([0.35, 0.55, 0.9]) };
  assert.ok(at(sky, [0, 0, 1], [0.35, 0.55, 0.9]) > 0.99); assert.ok(at(sky, [0, 0, 1], [0.8, 0.5, 0.35]) < 0.01); assert.ok(at(sky, [0, 0, 1], [0.5, 0.5, 0.5]) < 0.01);
});

test('warna seluruh video dan grup lewat ops: satu langkah undo, tidak menyentuh warna klip', () => {
  let p = createProject('uji');
  const run = (...ops: object[]) => { p = applyOps(p, ops as never, () => ({ id: 'm', kind: 'video', duration: 10, is360: false }) as never); return p; };
  run({ op: 'clip.add', clip: { id: 'a', mediaId: 'm', in: 0, out: 2, grade } }, { op: 'clip.add', clip: { id: 'b', mediaId: 'm', in: 0, out: 2 } });
  const before = JSON.stringify(p.clips.map((c) => [c.grade, c.color]));
  run({ op: 'project.update', master: { grade: { exposure: 1.2 }, amount: 0.5 } });
  assert.equal(p.master.grade.exposure, 1.2); assert.equal(p.master.amount, 0.5); assert.equal(p.master.small, true);
  run({ op: 'group.add', group: { id: 'g', name: 'Pantai', grade: { saturation: 1.4 } }, clipIds: ['a'] });
  assert.equal(p.clips[0]!.group, 'g'); assert.equal(p.clips[1]!.group, null);
  assert.equal(JSON.stringify(p.clips.map((c) => [c.grade, c.color])), before);
  assert.equal(toningOf(p, p.clips[0]!, undefined).after.length, 2); assert.equal(toningOf(p, p.clips[1]!, undefined).after.length, 1);
  assert.equal(toningOf(p, { color: p.clips[0]!.color }, undefined, true).after.length, 1);
  run({ op: 'project.update', master: { small: false } });
  assert.equal(toningOf(p, { color: p.clips[0]!.color }, undefined, true).after.length, 0);
  run({ op: 'group.remove', id: 'g' });
  assert.equal(p.clips[0]!.group, null);
  assert.throws(() => applyOps(p, [{ op: 'clip.update', id: 'a', patch: { group: 'tidak-ada' } }] as never, () => ({ id: 'm', kind: 'video', duration: 10 }) as never));
});
test('proyek lama tanpa pengaturan baru tidak butuh langkah warna tambahan', () => {
  const p = Project.parse(JSON.parse(JSON.stringify({ ...createProject('lama'), master: undefined, groups: undefined, clips: [{ id: 'a', mediaId: 'm', in: 0, out: 1, grade }] })));
  assert.equal(layered(toningOf(p, p.clips[0]!, undefined)), false);
  assert.equal(bakeLayers([p.master], () => null), null);
});

// ---------- kernel ----------
const { Graph } = await import('../server/lib/graph.ts'), { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts');
const { mediaFile, mediaDir } = await import('../server/lib/mediadata.ts'), { saveMedia } = await import('../server/lib/store.ts'), { ROOT } = await import('../server/lib/paths.ts');
const { opencl } = await gpu(), skip = !opencl && 'GPU dengan OpenCL tidak ada';
const W = 320, H = 180;
async function source(id: string, args: string[], w: number, h: number, extra: Partial<Media> = {}, depth = 8): Promise<Media> {
  const file = join(process.env.EDITOR_WORKSPACE!, `${id}.mkv`);
  await ffmpeg({ args: [...args, '-c:v', 'ffv1', '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709', file] });
  const media = { id, name: id, path: file, kind: 'video', width: w, height: h, fps: 30, frames: 30, duration: 1, size: 1, is360: false, hasMotion: false, createdAt: '2026-01-01', status: 'ready', ...extra } as unknown as Media;
  mkdirSync(mediaDir(id), { recursive: true });
  writeFileSync(mediaFile(id, 'tech.json'), JSON.stringify({ fullRange: false, colorFix: '', density: w / (2 * Math.PI), depth }));
  saveMedia(media, false);
  return media;
}
interface Yuv { y: number[]; u: number[]; v: number[]; w: number; h: number }
/** Satu bingkai, skala 8-bit (0..255) apa pun kedalamannya. */
async function render(media: Media, clip: object, o: { master?: object; groups?: object[]; deep?: boolean; w?: number; h?: number; overlays?: object[] } = {}): Promise<Yuv> {
  const w = o.w ?? W, h = o.h ?? H, g = await Graph.create(w, h, 30, 1, o.deep), c = Clip.parse({ id: 'c', mediaId: media.id, in: 0, out: 1, ...clip });
  const project = { canvas: { width: w, height: h, fps: 30 as const, background: { type: 'color' as const, color: '#000000' } }, master: Master.parse(o.master ?? {}), groups: (o.groups ?? []).map((x) => ClipGroup.parse(x)) };
  let out = await g.clip(project, c, media, 0, { mode: 'flat' });
  if (o.overlays) out = await g.overlays(out, { ...project, overlays: o.overlays.map((x) => Overlay.parse(x)), captions: { visible: false, items: [] } as never, clips: [c] }, 0, { mode: 'flat' });
  const { args, input } = g.build(out, ['-pix_fmt', o.deep ? 'yuv420p10le' : 'yuv420p', '-f', 'rawvideo', 'pipe:1']), chunks: Buffer[] = [];
  await ffmpeg({ args, input, cwd: ROOT, onStdout: (b) => chunks.push(b) });
  const b = Buffer.concat(chunks), px = o.deep ? Array.from({ length: b.length / 2 }, (_, i) => b.readUInt16LE(i * 2) / 4) : [...b], n = w * h;
  assert.equal(px.length, n * 1.5);
  return { y: px.slice(0, n), u: px.slice(n, n * 1.25), v: px.slice(n * 1.25), w, h };
}
/** Warna di titik pecahan 0..1, dibaca seperti kernel: tiap bidang bilinear. */
function at(p: Yuv, s: number, t: number): Rgb {
  const pick = (a: number[], w: number, h: number) => {
    const x = Math.min(w - 1, Math.max(0, s * w - 0.5)), y = Math.min(h - 1, Math.max(0, t * h - 0.5)), i = Math.min(w - 2, Math.floor(x)), j = Math.min(h - 2, Math.floor(y)), f = x - i, g = y - j;
    return (a[j * w + i]! * (1 - f) + a[j * w + i + 1]! * f) * (1 - g) + (a[(j + 1) * w + i]! * (1 - f) + a[(j + 1) * w + i + 1]! * f) * g;
  };
  return toRgb([(pick(p.y, p.w, p.h) - 16) / 219, (pick(p.u, p.w / 2, p.h / 2) - 128) / 224, (pick(p.v, p.w / 2, p.h / 2) - 128) / 224]);
}
/** Selisih rata-rata antara hasil kernel dan rumus `f` yang dikenakan pada gambar polosnya. */
function gap(plain: Yuv, got: Yuv, f: (c: Rgb, s: number, t: number) => Rgb): { y: number; c: number } {
  let y = 0, c = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const s = (i + 0.5) / W, t = (j + 0.5) / H; y += Math.abs(toYuv(f(at(plain, s, t), s, t))[0] * 219 + 16 - got.y[j * W + i]!); }
  for (let j = 0; j < H / 2; j++) for (let i = 0; i < W / 2; i++) { const s = (i + 0.5) / (W / 2), t = (j + 0.5) / (H / 2), k = toYuv(f(at(plain, s, t), s, t)); c += Math.abs(k[1] * 224 + 128 - got.u[j * W / 2 + i]!) + Math.abs(k[2] * 224 + 128 - got.v[j * W / 2 + i]!); }
  return { y: y / (W * H), c: c / (W * H / 2) };
}
const small = (g: { y: number; c: number }, name: string) => assert.ok(g.y < 0.7 && g.c < 0.7, `${name}: selisih terang ${g.y.toFixed(3)}, warna ${g.c.toFixed(3)} dari 255`);

const soft = `gradients=seed=7:s=${W}x${H}:c0=0x2040c0:c1=0xe0a060:c2=0x30a050:n=3:x0=0:y0=0:x1=${W}:y1=${H}:d=1:speed=0.00001,format=yuv420p`;
const color = { curves: { all: [[0, 0.05], [0.5, 0.42], [1, 0.95]] }, wheels: { shadows: { hue: 220, amount: 0.4 } }, hues: { biru: { saturation: 0.3 } }, white: [1.1, 1, 0.9] };
const masks = [mask({ shape: 'ellipse', width: 50, height: 30, turn: 20, keys: [{ t: 0, yaw: -10, pitch: 5 }], grade: { exposure: 1.3 } }), { id: 'l', shape: 'line', height: 30, turn: 10, grade: { temperature: -0.6, highlights: -0.4 } }, { id: 'w', shape: 'all', pick: pickFrom([0.8, 0.6, 0.4]), hue: 40, grade: { saturation: 1.5 }, amount: 0.8 }];
const after = { grade: { contrast: 1.15, temperature: 0.2 }, color: { hues: { hijau: { hue: 0.4 } } }, amount: 0.7 };
test('kernel sama dengan rumus bersama: tabel klip, area, grup, warna seluruh video, dan rekaman log', { skip }, async () => {
  const m = await source('med_a', ['-f', 'lavfi', '-i', soft], W, H), plain = await render(m, {}), c = Clip.parse({ id: 'c', mediaId: 'm', in: 0, out: 1, color, masks }), view = flatView(cameraAt([], 0), [1, 1], m);
  const lut = bakeColor(c.color, null)!, block = maskBlock(c.masks, 0, null, H / W), top = bakeLayers([ClipGroup.parse({ id: 'g', name: 'g', grade: { exposure: 0.9 } }), Master.parse(after)], () => null)!;
  const spot = (s: number, t: number) => [(s - 0.5) * view.w + view.x, (t - 0.5) * view.h + view.y, 1];
  small(gap(plain, await render(m, { grade }), (v) => gradeRgb(v, grade)), 'grade');
  small(gap(plain, await render(m, { grade, color }), (v) => sampleLut(lut, gradeRgb(v, grade))), 'tabel');
  small(gap(plain, await render(m, { masks }), (v, s, t) => applyMasks(block, v, spot(s, t), true)), 'area');
  const all = (v: Rgb, s: number, t: number) => sampleLut(top, applyMasks(block, sampleLut(lut, gradeRgb(v, grade)), spot(s, t), true));
  const o = { master: after, groups: [{ id: 'g', name: 'g', grade: { exposure: 0.9 } }] };
  small(gap(plain, await render(m, { grade, color, masks, group: 'g' }, o), all), 'semuanya');
  small(gap(plain, await render(m, { grade, color, masks, group: 'g' }, { ...o, deep: true }), all), 'semuanya 10-bit');
  small(gap(plain, await render({ ...m, log: 'slog3' }, { grade, color, masks, group: 'g' }, o), (v, s, t) => { const x = sampleLut(logTable('slog3'), v); return all(x, s, t); }), 'log');
  // Buram gerak menempuh jalan dua langkah; pada gambar diam hasilnya harus tetap sama.
  small(gap(plain, await render(m, { grade, color, masks, group: 'g', motionBlur: 0.5 }, o), all), 'dua langkah');
});
test('area menempel pada isi rekaman saat lensanya diluruskan dan gambarnya dimiringkan', { skip }, async () => {
  const m = await source('med_o', ['-f', 'lavfi', '-i', soft], W, H), optics = { barrel: 0.6, tiltX: 0.3, tiltY: -0.2 }, camera = [{ t: 0, yaw: 6, pitch: -4, roll: 8, fov: 80, lens: 0 }];
  const c = Clip.parse({ id: 'c', mediaId: 'm', in: 0, out: 1, optics, camera, masks }), view = flatLook(c, [1, 1], m, 0), block = maskBlock(c.masks, 0, null, H / W), plain = await render(m, { optics, camera });
  const spot = (s: number, t: number) => { const x = (s - 0.5) * view.w, y = (t - 0.5) * view.h; return [...bend(view.warp!, view.cos * x - view.sin * y + view.x, view.sin * x + view.cos * y + view.y), 1]; };
  const want = (v: Rgb, s: number, t: number) => applyMasks(block, v, spot(s, t), true);
  small(gap(plain, await render(m, { optics, camera, masks }), want), 'satu langkah');
  small(gap(plain, await render(m, { optics, camera, masks, motionBlur: 0.5 }), want), 'dua langkah');
});
test('area di video 360 menempel pada arah dunia, bukan pada bingkai', { skip }, async () => {
  const m = await source('med_p', ['-f', 'lavfi', '-i', 'color=0x808080:s=1024x512:r=30:d=1,format=yuv420p'], 1024, 512, { kind: 'equirect', is360: true } as never);
  const spot = [mask({ shape: 'ellipse', width: 30, height: 30, soft: 0.2, keys: [{ t: 0, yaw: 60, pitch: 10 }], grade: { exposure: 1.5 } })];
  for (const [yaw, pitch] of [[60, 10], [40, 0], [75, 25]] as const) {
    const cam = { t: 0, yaw, pitch, roll: 0, fov: 90, lens: 0 }, img = await render(m, { masks: spot, camera: [cam], stabilization: 'off' }), rot = viewRotation(cameraAt([cam] as never, 0), 'off', null, 0, 1);
    const y = 60 * Math.PI / 180, p = 10 * Math.PI / 180, d = [Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)], v = [0, 1, 2].map((i) => rot[i]! * d[0]! + rot[i + 3]! * d[1]! + rot[i + 6]! * d[2]!), k = (W / 2) / projectionRadius(90, 0);
    const x = Math.round(W / 2 + (v[0]! / v[2]!) * k), z = Math.round(H / 2 + (v[1]! / v[2]!) * k);
    assert.ok(img.y[Math.min(H - 1, z) * W + x]! > 160, `terang di arah areanya saat kamera ke ${yaw},${pitch}`);
    near(img.y[((z + H / 2) % H) * W + ((x + W / 2) % W)]!, 126, 3, 'di luar area tetap');
  }
});
test('video kecil dan gambar tempelan memakai warnanya sendiri, dan ikut warna seluruh video hanya bila dipilih', { skip }, async () => {
  const m = await source('med_g', ['-f', 'lavfi', '-i', `nullsrc=s=${W}x${H}:r=30:d=1,format=yuv420p,geq=lum=126:cb=128:cr=128`], W, H), png = join(process.env.EDITOR_WORKSPACE!, 'abu.png');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=0x808080:s=64x64', '-frames:v', '1', png] });
  saveMedia({ id: 'med_i', name: 'abu', path: png, kind: 'image', width: 64, height: 64, fps: 0, frames: 0, duration: 0, size: 1, is360: false, hasMotion: false, createdAt: '2026-01-01', status: 'ready' } as unknown as Media, false);
  const red = { white: [1.5, 1, 1] }, pip = { id: 'v', type: 'video', mediaId: m.id, in: 0, start: 0, duration: 1, x: 0.25, y: 0.5, width: 0.3, aspect: 1, animIn: 'none', animOut: 'none' }, pic = { id: 'i', type: 'image', mediaId: 'med_i', start: 0, duration: 1, x: 0.75, y: 0.5, width: 0.3, animIn: 'none', animOut: 'none' };
  const v = (p: Yuv, s: number) => p.v[(H / 4) * (W / 2) + Math.round(s * W / 2)]!;
  const own = await render(m, {}, { overlays: [{ ...pip, tone: red }, { ...pic, tone: red }] });
  // Penyandian videonya bisa membulatkan abu-abu satu tingkat, jadi patokannya warna yang benar-benar tersimpan.
  const plain = await render(m, {}), dyed = ([r, g, b]: Rgb) => toYuv([r * 1.5, g, b])[2] * 224 + 128, want = dyed(at(plain, 0.5, 0.5)), rest = plain.v[0]!;
  near(v(own, 0.25), want, 1.5, 'video kecil'); near(v(own, 0.75), dyed([0.502, 0.502, 0.502]), 1.5, 'gambar'); near(v(own, 0.5), rest, 1, 'dasar');
  const master = { color: red };
  const follow = await render(m, {}, { master, overlays: [pip] }), stay = await render(m, {}, { master: { ...master, small: false }, overlays: [pip] });
  near(v(follow, 0.25), want, 1.5, 'ikut'); near(v(stay, 0.25), rest, 1, 'tidak ikut'); near(v(stay, 0.5), want, 1.5, 'klip utama');
});
test('langit halus dari rekaman 10-bit tetap halus: lebih banyak tingkat terang, tanpa anak tangga', { skip }, async () => {
  // Gradasi 10-bit sangat landai, lalu dikontraskan kuat. Dibandingkan rata-rata lokalnya, seperti yang dilihat mata.
  const m = await source('med_l', ['-f', 'lavfi', '-i', `nullsrc=s=${W}x${H}:r=30:d=1,format=yuv420p10le,geq=lum='400+X*80/${W}':cb=512:cr=512`], W, H, {}, 10);
  const look = { grade: { contrast: 1.6 }, color: { curves: { all: [[0, 0], [0.4, 0.3], [0.6, 0.75], [1, 1]] } } };
  const wave = async (deep: boolean, x: Media) => { const p = await render(x, look, { deep }); return Array.from({ length: W }, (_, i) => { let s = 0; for (let j = 0; j < H; j++) s += p.y[j * W + i]!; return s / H; }); };
  const jump = (v: number[]) => Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]!)));
  const fine = await wave(false, m), deep = await wave(true, m);
  writeFileSync(mediaFile('med_l', 'tech.json'), JSON.stringify({ fullRange: false, colorFix: '', density: 51, depth: 8 }));
  const coarse = await wave(false, { ...m, createdAt: '2026-01-02' });
  assert.ok(jump(fine) < jump(coarse) * 0.7, `loncatan terbesar: 10-bit ${jump(fine).toFixed(2)}, dibaca 8-bit ${jump(coarse).toFixed(2)}`);
  assert.ok(jump(deep) <= jump(fine) + 0.1, `hasil 10-bit ${jump(deep).toFixed(2)}`);
});
test('semua jalan warna mengeluarkan jumlah bingkai yang diminta', { skip }, async () => {
  const m = await source('med_n', ['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=1,format=yuv420p`], W, H), canvas = { width: W, height: H, fps: 30 as const, background: { type: 'color' as const, color: '#000000' } };
  for (const [name, c] of Object.entries({ polos: {}, satu: { color, masks }, dua: { color, masks, fx: { glow: 0.3 } }, buram: { color, motionBlur: 0.5 } })) for (const deep of [false, true]) {
    const g = await Graph.create(W, H, 30, 12, deep), out = await g.clip({ canvas }, Clip.parse({ id: 'c', mediaId: m.id, in: 0, out: 1, ...c }), m, 0, { mode: 'flat' });
    let bytes = 0;
    const { args, input } = g.build(out, ['-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1']);
    await ffmpeg({ args, input, cwd: ROOT, onStdout: (b) => { bytes += b.length; } });
    assert.equal(bytes / (W * H * 1.5), 12, `${name}${deep ? ' 10-bit' : ''}`);
  }
});
