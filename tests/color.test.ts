/** Warna lanjutan (LUT, kurva, roda, per warna), zoom media biasa, dan titik gerak teks. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bakeColor, blendLook, colorFn, curveAt, gradeRgb, parseCube, plainColor, sampleLut, writeCube, type Lut } from '../shared/color.ts';
import { flatToFrame, flatView, frameToFlat } from '../shared/layers.ts';
import { matchColor, skin, whiteFrom } from '../shared/match.ts';
import { cameraMove, FLAT_MOVES, OVERLAY_MOVES, overlayMove } from '../shared/moves.ts';
import { applyOps, createProject, OpError, type OpInput } from '../shared/ops.ts';
import { ColorPlus, Grade, LOOK_GROUPS, LOOKS, type Project } from '../shared/project.ts';
import { overlayPose, overlayState } from '../shared/timeline.ts';

type Rgb = [number, number, number];
const near = (a: number, b: number, e = 1e-4) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const nearAll = (a: readonly number[], b: readonly number[], e = 1e-4) => a.forEach((v, i) => near(v, b[i]!, e));
const color = (c: object) => ColorPlus.parse(c);
/** Warna satu titik setelah semua pengaturan. */
const through = (c: object, v: Rgb, lut: Lut | null = null) => { const t = bakeColor(color(c), lut); return t ? sampleLut(t, v) : v; };
const cube = (n: number, f: (c: Rgb) => Rgb, head = '') => { const L = [`TITLE "uji"\n${head}LUT_3D_SIZE ${n}`]; for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) L.push(f([r / (n - 1), g / (n - 1), b / (n - 1)]).join(' ')); return L.join('\r\n'); };

test('tanpa pengaturan warna tidak ada tabel yang dibuat', () => {
  assert.equal(bakeColor(color({}), null), null);
  assert.ok(plainColor(color({ wheels: { shadows: { hue: 200, amount: 0 } }, hues: { hijau: { hue: 0 } } })));
  assert.equal(plainColor(color({ hues: { hijau: { saturation: -1 } } })), false);
});
test('file .cube: urutan merah paling cepat, tulis lalu baca kembali sama', () => {
  const l = parseCube(cube(5, ([r, g, b]) => [b, r, g]));
  nearAll(sampleLut(l, [0.25, 0.5, 1]), [1, 0.25, 0.5]);
  nearAll([...parseCube(writeCube(l)).data], [...l.data], 1e-5);
});
test('file .cube 1D dan rentang masukan lain diubah menjadi 3D', () => {
  const l = parseCube('LUT_1D_SIZE 3\n0 0 0\n0.25 0.5 0.75\n1 1 1');
  nearAll(sampleLut(l, [0.5, 0.5, 0.5]), [0.25, 0.5, 0.75]);
  const d = parseCube(cube(3, (c) => c, 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n'));
  nearAll(sampleLut(d, [1, 0.5, 0]), [0.5, 0.25, 0]);
});
test('file .cube yang salah ditolak dengan pesan yang jelas', () => {
  assert.throws(() => parseCube('halo'), /bukan file LUT/);
  assert.throws(() => parseCube('LUT_3D_SIZE 3\n0 0 0'), /tidak lengkap/);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0 x'), /rusak/);
});
test('kekuatan LUT mencampur dengan warna asli', () => {
  const l = parseCube(cube(2, ([r, g, b]) => [1 - r, 1 - g, 1 - b]));
  nearAll(through({ lut: { name: 'x', amount: 1 } }, [0.2, 0.5, 0.9], l), [0.8, 0.5, 0.1]);
  nearAll(through({ lut: { name: 'x', amount: 0.5 } }, [0.2, 0.5, 0.9], l), [0.5, 0.5, 0.5]);
  // Filenya hilang: gambar tetap tampil apa adanya.
  nearAll(through({ lut: { name: 'x', amount: 1 } }, [0.2, 0.5, 0.9]), [0.2, 0.5, 0.9]);
});
test('kurva melewati titiknya, tidak melampaui, dan selalu naik', () => {
  const f = curveAt([[0, 0.1], [0.3, 0.6], [0.35, 0.62], [1, 0.9]]);
  near(f(0.3), 0.6); near(f(0), 0.1); near(f(1), 0.9);
  for (let x = 0, last = 0; x <= 1; x += 0.01) { const y = f(x); assert.ok(y >= last - 1e-9 && y <= 0.9 + 1e-9); last = y; }
});
test('satu warna diubah tanpa mengganggu warna lain dan abu-abu', () => {
  const c = { hues: { hijau: { saturation: -1 } } }, green = through(c, [0.25, 0.75, 0.25]);
  assert.ok(Math.max(...green) - Math.min(...green) < 0.08, `hijau masih berwarna: ${green}`);
  nearAll(through(c, [0.75, 0.25, 0.25]), [0.75, 0.25, 0.25], 0.02);
  nearAll(through(c, [0.5, 0.5, 0.5]), [0.5, 0.5, 0.5], 0.005);
});
test('roda warna: bayangan jadi kebiruan, bagian terang hampir tetap', () => {
  const c = { wheels: { shadows: { hue: 240, amount: 0.8 } } }, dark = through(c, [0.15, 0.15, 0.15]), bright = through(c, [0.95, 0.95, 0.95]);
  assert.ok(dark[2] - dark[0] > 0.15); assert.ok(bright[2] - bright[0] < 0.02);
});
test('filter siap pakai bisa dibaca semua', () => { for (const [name, l] of Object.entries(LOOKS)) assert.doesNotThrow(() => bakeColor(color(l.color ?? {}), null), name); });

// ---------- zoom video dan foto biasa ----------
const HD = { width: 1920, height: 1080 };
test('zoom biasa tidak pernah memperlihatkan tepi kosong', () => {
  for (const [yaw, pitch, roll, fov] of [[50, 50, 0, 50], [-50, 20, 30, 100], [10, -50, -45, 80], [0, 0, 90, 100]] as const) {
    const v = flatView({ yaw, pitch, roll, fov }, [1, 1], HD);
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) { const p = frameToFlat(v, HD, x, y); assert.ok(Math.abs(p.yaw) <= 50.001 && Math.abs(p.pitch) <= 50.001, `${yaw},${pitch},${roll},${fov}: ${p.yaw} ${p.pitch}`); }
  }
});
test('zoom biasa: titik gambar ke layar dan kembali', () => {
  const v = flatView({ yaw: 12, pitch: -8, roll: 17, fov: 45 }, [1, 0.8], HD), p = flatToFrame(v, HD, 20, 5), q = frameToFlat(v, HD, p.x, p.y);
  near(q.yaw, 20); near(q.pitch, 5);
  nearAll(Object.values(flatView({ yaw: 0, pitch: 0, roll: 0, fov: 100 }, [1, 1], HD)), [1, 0.5625, 0, 0, 1, 0]);
});

// ---------- lewat proyek ----------
const media = (id: string) => ({ flat: { kind: 'video' as const, duration: 10, is360: false, status: 'ready' as const } })[id];
const run = (p: Project, ...ops: OpInput[]) => applyOps(p, ops, media);
const base = () => run(createProject('uji'), { op: 'clip.add', clip: { id: 'a', mediaId: 'flat', in: 0, out: 10 } }, { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'Halo', start: 2, duration: 4, animIn: 'none', animOut: 'none' } });
test('mengubah satu bagian warna tidak menghapus bagian lain', () => {
  let p = run(base(), { op: 'clip.update', id: 'a', patch: { color: { curves: { r: [[0, 0.1], [1, 1]] }, hues: { biru: { saturation: 0.5 } } }, fx: { glow: 0.4 } } });
  p = run(p, { op: 'clip.update', id: 'a', patch: { color: { wheels: { mids: { hue: 30, amount: 0.2 } }, curves: { b: [[0, 0], [1, 0.9]] } }, fx: { grain: 0.2 } } });
  const c = p.clips[0]!;
  assert.deepEqual(c.color.curves, { all: [], r: [[0, 0.1], [1, 1]], g: [], b: [[0, 0], [1, 0.9]] });
  assert.equal(c.color.wheels.mids.hue, 30); assert.equal(c.color.wheels.shadows.amount, 0); assert.equal(c.color.hues.biru?.saturation, 0.5);
  assert.equal(c.fx.glow, 0.4); assert.equal(c.fx.grain, 0.2);
  assert.deepEqual(run(p, { op: 'clip.update', id: 'a', patch: { color: { hues: {} } } }).clips[0]!.color.hues, {});
  assert.throws(() => run(p, { op: 'clip.update', id: 'a', patch: { fx: { glow: 9 } } }), OpError);
});
test('gerakan zoom untuk video biasa memakai keyframe kamera', () => {
  const p = run(base(), { op: 'camera.set', id: 'a', key: { t: 3, yaw: 20, pitch: 0, roll: 0, fov: 50, lens: 0, ease: 'smooth' } });
  assert.ok(p.clips[0]!.camera.some((k) => k.t === 3 && k.fov === 50));
  for (const name of Object.keys(FLAT_MOVES)) { const keys = cameraMove(name, p.clips[0]!, undefined, FLAT_MOVES); assert.ok(keys.every((k) => k.fov <= 100), name); run(p, { op: 'clip.update', id: 'a', patch: { camera: keys } }); }
});
test('titik gerak teks: letak mengikuti waktu, ukuran dan kejelasan ikut', () => {
  const at = (t: number, x: number, scale: number, opacity: number) => ({ t, x, y: 0.5, scale, rotation: 0, opacity, ease: 'linear' as const });
  const p = run(base(), { op: 'overlay.update', id: 't', patch: { keys: [at(2, 0.8, 3, 1), at(0, 0.2, 1, 0)] } }), o = p.overlays[0]!;
  assert.deepEqual(o.keys.map((k) => k.t), [0, 2]);
  const s = overlayState(o, 3);
  near(s.pose.x, 0.5); near(s.scale, 2); near(s.alpha, 0.5);
  near(overlayPose(o, 9).x, 0.8);
  for (const name of Object.keys(OVERLAY_MOVES)) assert.ok(run(p, { op: 'overlay.update', id: 't', patch: { keys: overlayMove(name, overlayPose(o, 0), o.duration) } }).overlays[0]!.keys.length > 1, name);
});
test('layar hijau hanya untuk video kecil', () => {
  const p = run(base(), { op: 'overlay.add', overlay: { id: 'v', type: 'video', mediaId: 'flat', start: 0, duration: 3, chroma: { color: '#00ff00' } } }), v = p.overlays.find((o) => o.id === 'v');
  assert.ok(v?.type === 'video' && v.chroma!.similarity > 0);
  assert.throws(() => run(p, { op: 'overlay.update', id: 't', patch: { chroma: { color: '#00ff00' } } } as OpInput), OpError);
});

// ---------- menyamakan warna ----------
/** Gambar buatan: abu-abu, kulit, daun, langit, dan benda merah dalam beberapa tingkat terang. */
const scene = (f: (c: Rgb) => Rgb = (c) => c) => {
  const base: Rgb[] = [[0.35, 0.35, 0.35], [0.6, 0.6, 0.6], [0.8, 0.63, 0.53], [0.27, 0.43, 0.2], [0.47, 0.65, 0.84], [0.8, 0.8, 0.8], [0.2, 0.2, 0.2], [0.6, 0.2, 0.18]], px = new Uint8ClampedArray(8 * 100 * 4);
  for (let y = 0; y < 100; y++) base.forEach((c, x) => { const v = f(c.map((k) => Math.min(1, k * (0.5 + y / 120))) as Rgb); px.set([...v.map((k) => Math.round(k * 255)), 255], (y * 8 + x) * 4); });
  return px;
};
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((s, v, i) => s + (i % 4 < 3 ? Math.abs(v - b[i]!) : 0), 0) / (a.length * 0.75);
test('menyamakan warna: selisih dengan acuan jauh mengecil, dan kekuatan nol tidak mengubah apa pun', () => {
  for (const g of [{ temperature: 0.5, exposure: 1.1 }, { temperature: -0.5, contrast: 1.15 }, { exposure: 0.75, saturation: 1.2 }, { contrast: 0.8, saturation: 0.7 }]) {
    const want = scene((c) => gradeRgb(c, Grade.parse(g))), m = matchColor(scene(), want), fn = colorFn(m.color, null), got = scene((c) => fn(gradeRgb(c, m.grade)));
    assert.ok(apart(got, want) < apart(scene(), want) * 0.4, `${JSON.stringify(g)}: ${apart(scene(), want).toFixed(1)} -> ${apart(got, want).toFixed(1)}`);
    const face = fn(gradeRgb([0.72, 0.52, 0.42], m.grade));
    assert.ok(face[0] > face[1] && face[1] > face[2], `kulit tetap berwarna kulit: ${face}`);
  }
  const none = matchColor(scene(), scene((c) => gradeRgb(c, Grade.parse({ temperature: 0.8 }))), 0);
  assert.deepEqual([none.grade, plainColor(none.color)], [Grade.parse({}), true]);
});
test('kulit dikenali, langit dan daun tidak', () => {
  for (const c of [[0.86, 0.68, 0.58], [0.72, 0.52, 0.42], [0.45, 0.31, 0.24]] as Rgb[]) assert.ok(skin(c) > 0.5, `${c}`);
  for (const c of [[0.4, 0.6, 0.9], [0.3, 0.5, 0.2], [0.5, 0.5, 0.5], [0.8, 0.1, 0.5]] as Rgb[]) assert.ok(skin(c) < 0.1, `${c}`);
});
test('pipet putih menetralkan warna yang diklik tanpa mengubah terangnya', () => {
  const c: Rgb = [0.7, 0.55, 0.4], w = whiteFrom(c)!, out = colorFn(color({ white: w }), null)(c), y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  nearAll(out, [y, y, y], 0.002);
  assert.equal(whiteFrom([1, 1, 1]), null); assert.equal(whiteFrom([0.02, 0.02, 0.02]), null);
});
test('gaya diencerkan: nol netral, penuh sama, dan semua gaya punya kelompok', () => {
  for (const [id, l] of Object.entries(LOOKS)) {
    const g = Grade.parse(l.grade), c = color(l.color ?? {}), none = blendLook(g, c, 0);
    assert.ok(l.group in LOOK_GROUPS, id); assert.ok(plainColor(none.color), id); assert.deepEqual(none.grade, Grade.parse({}), id);
    const all = blendLook(g, c, 1); assert.deepEqual(all.grade, g, id); assert.deepEqual(ColorPlus.parse(all.color), c, id);
  }
});
