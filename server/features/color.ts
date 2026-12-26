/** Warna: gambar per klip untuk papan klip, menyamakan warna dengan acuan, dan gaya milik pengguna. */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { bakeStyle, writeCube } from '../../shared/color.ts';
import { matchColor, type ColorMatch } from '../../shared/match.ts';
import { ColorPlus, Grade } from '../../shared/project.ts';
import { body, jpeg, num, on } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { readLut } from '../lib/luts.ts';
import { getMedia, getProject } from '../lib/store.ts';
import { listStyles, saveStyle, trashStyle } from '../lib/styles.ts';
import { clipFrame, mediaFrame } from '../render.ts';

on('GET', '/api/projects/:id/clips/:clip/frame', async ({ res, p, q }) => jpeg(res, await clipFrame(p[0]!, p[1]!, { at: num(q, 'at', 0.5, 0, 1), w: num(q, 'w', 320, 64, 1280), bare: q.get('bare') === '1' })));

/** Beberapa gambar digabung menjadi satu deret piksel, supaya satu saat yang aneh tidak menentukan. */
async function pixels(list: Buffer[]): Promise<Uint8ClampedArray> {
  const all: Uint8ClampedArray[] = [];
  for (const b of list) {
    const img = await loadImage(b), c = createCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    all.push(c.getImageData(0, 0, img.width, img.height).data);
  }
  const out = new Uint8ClampedArray(all.reduce((s, x) => s + x.length, 0));
  let at = 0;
  for (const x of all) { out.set(x, at); at += x.length; }
  return out;
}
const MOMENTS = [0.15, 0.5, 0.85];
const shots = async (project: string, clip: string, bare: boolean) => { const list: Buffer[] = []; for (const at of MOMENTS) list.push(await clipFrame(project, clip, { at, w: 256, bare })); return pixels(list); };

/**
 * Hitung pengaturan warna supaya klip-klip mirip acuannya. Proyek belum diubah: hasilnya dikirim sebagai pengaturan biasa,
 * lalu pemanggil memasangnya lewat clip.update.
 */
on('POST', '/api/projects/:id/match-color', async ({ req, p }) => {
  const b = await body(req), { project } = getProject(p[0]!), ids = (Array.isArray(b.clipIds) ? b.clipIds : []).map(String).filter((x: string) => x !== b.clipId);
  if (!ids.length) throw new UserError('Pilih minimal satu klip yang akan disamakan warnanya.');
  for (const id of ids) if (!project.clips.some((c) => c.id === id)) throw new UserError(`Klip "${id}" tidak ada di proyek ini`, 404);
  const strength = Math.min(1, Math.max(0, Number(b.strength ?? 1) || 0));
  let goal: Uint8ClampedArray;
  if (b.clipId) goal = await shots(p[0]!, String(b.clipId), false);
  else if (b.mediaId) {
    const m = getMedia(String(b.mediaId));
    if (m.kind === 'audio') throw new UserError('Pilih gambar atau video sebagai acuan warna.');
    const at = m.kind === 'image' ? [0] : MOMENTS.map((k) => k * m.duration), list: Buffer[] = [];
    for (const t of at) list.push(await mediaFrame(m.id, { t, yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0, stab: 'lock', w: 256, h: 2 * Math.max(32, Math.round((128 * (m.is360 ? 9 : m.height)) / (m.is360 ? 16 : Math.max(1, m.width)))), equirect: false }));
    goal = await pixels(list);
  } else throw new UserError('Pilih klip (clipId) atau gambar (mediaId) sebagai acuan warna.');
  const clips: ({ id: string } & ColorMatch)[] = [];
  for (const id of ids) {
    const m = matchColor(await shots(p[0]!, id, true), goal, strength);
    // LUT pilihan pemakai tetap dipakai: warnanya sudah diukur sesudah LUT itu.
    clips.push({ id, grade: m.grade, color: { ...m.color, lut: project.clips.find((c) => c.id === id)!.color.lut } });
  }
  return { clips };
});

on('GET', '/api/styles', () => ({ styles: listStyles() }));
on('PUT', '/api/styles', async ({ req, q }) => saveStyle(await body(req), q.get('replace') === '1'));
on('DELETE', '/api/styles/:name', ({ p }) => { trashStyle(p[0]!); return { ok: true }; });
/** Gaya apa pun sebagai isi file .cube untuk aplikasi lain. Tepi gelap dan ketajaman tidak bisa disimpan di dalam tabel warna. */
on('POST', '/api/styles/cube', async ({ req }) => { const b = await body(req), g = Grade.safeParse(b.grade ?? {}), c = ColorPlus.safeParse(b.color ?? {}); if (!g.success || !c.success) throw new UserError('Pengaturan warnanya tidak lengkap'); return { cube: writeCube(bakeStyle(g.data, c.data, readLut)) }; });
