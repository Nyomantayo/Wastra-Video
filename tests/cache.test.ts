/** Potongan ekspor yang tersimpan hanya boleh dipakai lagi bila gambarnya memang masih sama. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { OpInput } from '../shared/ops.ts';
import { ImageOverlay, type Media } from '../shared/project.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-cache-'));
const { makeFolders } = await import('../server/lib/paths.ts');
makeFolders();
const store = await import('../server/lib/store.ts'), { pieceFile, pieces, assertFiles } = await import('../server/render.ts'), { coverImage, imageSprite, makeOnce } = await import('../server/lib/raster.ts');
const TMP = mkdtempSync(join(tmpdir(), 'wastra-cache-file-'));

const paint = (file: string, color: string) => { const c = createCanvas(64, 64), x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 64, 64); writeFileSync(file, c.toBuffer('image/png')); };
const add = (id: string, kind: Media['kind'], path: string, more: Partial<Media> = {}) => store.saveMedia({ id, kind, name: id, path, is360: false, size: 1, duration: kind === 'image' ? 0 : 10, width: 64, height: 64, fps: 30, frames: 300, hasAudio: false, hasMotion: false, camera: '', createdAt: '2026-01-01', status: 'ready', progress: 1, ...more });
const film = join(TMP, 'film.mp4'), logo = join(TMP, 'logo.png');
writeFileSync(film, 'x'); paint(logo, '#ff0000');
add('film', 'video', film); add('logo', 'image', logo); add('bola', 'video', film, { is360: true });
const scene = (ops: OpInput[], mediaId = 'film') => { const { project: { id } } = store.addProject('x'); return store.editProject(id, [{ op: 'clip.add', clip: { id: 'a', mediaId, in: 0, out: 5 } }, ...ops]).project; };
const key = (p: ReturnType<typeof scene>) => pieceFile(p, pieces(p).list[0]!, { width: 640, height: 360, mode: 'flat' }, []);
const wait = () => new Promise((r) => setTimeout(r, 20));

test('gambar yang isinya diganti di alamat yang sama membuat potongannya dirender ulang', async () => {
  const uses: Record<string, OpInput[]> = {
    tempelan: [{ op: 'overlay.add', overlay: { id: 'g', type: 'image', mediaId: 'logo', start: 0, duration: 5 } }],
    latar: [{ op: 'project.update', canvas: { background: { type: 'image', mediaId: 'logo' } } }, { op: 'clip.update', id: 'a', patch: { scale: 0.5 } }],
    'latar pengganti': [{ op: 'clip.update', id: 'a', patch: { matte: { file: 'abcdef0123456789', model: 'orang', from: 0, to: 10, background: { type: 'image', mediaId: 'logo' } } } }],
  };
  for (const [name, ops] of Object.entries(uses)) {
    const p = scene(ops), before = key(p);
    assert.equal(key(p), before);
    await wait(); paint(logo, '#0000ff');
    assert.notEqual(key(p), before, name);
  }
});
test('gambar bantu tidak memakai isi lama dari alamat yang sama', async () => {
  const at = async (file: string) => { const c = createCanvas(64, 64), x = c.getContext('2d'); x.drawImage(await loadImage(file), 0, 0, 64, 64); return [...x.getImageData(32, 32, 1, 1).data.slice(0, 3)]; };
  const o = ImageOverlay.parse({ id: 'g', type: 'image', mediaId: 'logo', start: 0, duration: 5 });
  for (const color of ['#ff0000', '#0000ff']) {
    await wait(); paint(logo, color);
    const want = color === '#ff0000' ? [255, 0, 0] : [0, 0, 255];
    assert.deepEqual(await at((await imageSprite(o, logo, 640, 360)).file), want, 'tempelan');
    assert.deepEqual(await at(await coverImage(logo, 640, 360)), want, 'latar');
  }
});
test('teks yang menempel pada pemandangan 360 ikut arah kamera walau gambar jalur video disembunyikan', () => {
  const p = (yaw: number) => scene([{ op: 'clip.update', id: 'a', patch: { camera: [{ t: 0, yaw, pitch: 0 }] } }, { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'Halo', start: 0, duration: 5, anchor: { clipId: 'a', keys: [{ t: 0, yaw: 0, pitch: 0 }] } } }, { op: 'track.update', track: 'video', patch: { hidden: true } }] as OpInput[], 'bola');
  const [a, b] = [p(0), p(30)];
  assert.notEqual(key(a), key(b));
});
test('satu gambar tempelan yang filenya hilang disebut namanya sebelum ekspor dimulai', () => {
  add('hilang', 'image', join(TMP, 'tidak-ada.png'));
  const { project: { id } } = store.addProject('x'), p = store.editProject(id, [{ op: 'overlay.add', overlay: { id: 'g', type: 'image', mediaId: 'hilang', start: 0, duration: 5 } }]).project;
  assert.throws(() => assertFiles(p), /"hilang" tidak ada lagi/);
});
test('gambar bantu yang diminta beberapa render bersamaan dibuat satu kali', async () => {
  const file = join(TMP, 'sekali.txt');
  let made = 0;
  const ask = () => makeOnce(file, async () => { made++; await wait(); writeFileSync(file, 'isi'); });
  assert.deepEqual(await Promise.all([ask(), ask(), ask()]), [file, file, file]);
  assert.equal(await ask(), file);
  assert.equal(made, 1);
  const bad = join(TMP, 'gagal.txt');
  await assert.rejects(makeOnce(bad, async () => { throw new Error('gagal'); }), /gagal/);
  assert.equal(await makeOnce(bad, async () => writeFileSync(bad, 'isi')), bad, 'yang gagal boleh dicoba lagi');
});
