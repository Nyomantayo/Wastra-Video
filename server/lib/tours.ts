/** Tur virtual: penyimpanan, foto bertingkat, dan paket HTML yang bisa dibuka tanpa internet. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import { newId } from '../../shared/ops.ts';
import type { Job, Media } from '../../shared/project.ts';
import { inkFor, PAGE_TEXT, type TourPage } from '../../shared/tour-page.ts';
import { Tour, type TourBrief, type TourPlace } from '../../shared/tour.ts';
import { exportInfo, mediaFrame, slug, stamp } from '../render.ts';
import { UserError } from './errors.ts';
import { enqueue } from './jobs.ts';
import { mediaFile } from './mediadata.ts';
import { DIR, RENDER_VERSION } from './paths.ts';
import { findMedia, getMedia, mediaUsers, writeJson } from './store.ts';
import { ZipWriter } from './zip.ts';

// ---------- penyimpanan ----------
const fileOf = (id: string) => { if (!/^tur_[\w-]{1,40}$/.test(id)) throw new UserError('Tur tidak ditemukan', 404); return join(DIR.tours, `${id}.json`); };
export function getTour(id: string): Tour {
  const file = fileOf(id);
  if (!existsSync(file)) throw new UserError('Tur tidak ditemukan', 404);
  const r = Tour.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!r.success) throw new UserError('File tur ini rusak dan tidak bisa dibuka.', 500);
  return r.data;
}
/** Berkas yang rusak dilewati, supaya satu berkas tidak menghilangkan seluruh daftar. */
function all(): Tour[] {
  if (!existsSync(DIR.tours)) return [];
  return readdirSync(DIR.tours).filter((f) => f.endsWith('.json')).flatMap((f) => { try { return [getTour(f.slice(0, -5))]; } catch (e) { console.warn(`Tur ${f} dilewati: ${e instanceof Error ? e.message.slice(0, 200) : e}`); return []; } });
}
export const listTours = (): TourBrief[] => all().map((t) => ({ id: t.id, name: t.name, places: t.places.length, updatedAt: t.updatedAt, cover: t.places[0] ? { place: t.places[0].id, rev: t.rev } : null })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export function addTour(name: string): Tour {
  const now = new Date().toISOString(), t = Tour.parse({ id: newId('tur'), name: name.trim().slice(0, 100) || 'Tur virtual', createdAt: now, updatedAt: now });
  writeJson(fileOf(t.id), t);
  return t;
}
/** `rev` = versi yang sedang dilihat pengirimnya; dua jendela tidak boleh saling menimpa diam-diam. */
export function saveTour(id: string, data: unknown): Tour {
  const now = getTour(id), r = Tour.safeParse({ ...(data as object), id, createdAt: now.createdAt, updatedAt: new Date().toISOString() });
  if (!r.success) throw new UserError(`Isi tur tidak sesuai (${r.error.issues[0]!.path.join('.')}: ${r.error.issues[0]!.message}).`);
  if (r.data.rev !== now.rev) throw new UserError('Tur ini sudah diubah di jendela lain. Muat ulang halaman untuk melihat yang terbaru.', 409);
  const next = { ...r.data, rev: now.rev + 1 };
  writeJson(fileOf(id), next);
  return next;
}
export function removeTour(id: string): void { getTour(id); renameSync(fileOf(id), join(DIR.trash, `${id}-${Date.now()}.json`)); }
mediaUsers.push((id) => all().filter((t) => t.places.some((p) => p.mediaId === id || p.spots.some((s) => s.image === id))).map((t) => `tur “${t.name}”`));

// ---------- foto ----------
const FULL = 7680, dir = () => join(DIR.render, 'img');
function panoOf(p: Pick<TourPlace, 'mediaId'>): Media {
  const m = getMedia(p.mediaId);
  if (!m.is360) throw new UserError(`“${m.name}” bukan foto atau video 360.`);
  if (m.status !== 'ready' || !existsSync(m.path)) throw new UserError(`“${m.name}” belum siap atau filenya tidak ditemukan.`, 409);
  return m;
}
/** Lebar foto yang disediakan: kecil untuk tampil seketika, lalu yang tajam. */
export function widthsOf(p: Pick<TourPlace, 'mediaId'>, sharp: boolean): number[] {
  const m = panoOf(p), own = Math.min(FULL, m.kind === 'insv' ? FULL : Math.floor(m.width / 4) * 4);
  return [...new Set([1024, 4096, ...(sharp ? [FULL] : [])].map((w) => Math.min(w, own)))];
}
const making = new Map<string, Promise<string>>();
/** WebP satu ukuran. Gambarnya dibuat ulang dari piksel, jadi letak GPS dan catatan lain di file asli tidak ikut. */
export async function tourPhoto(p: Pick<TourPlace, 'mediaId' | 't' | 'stab'>, width: number): Promise<string> {
  const m = panoOf(p), st = statSync(m.path), key = createHash('sha1').update(JSON.stringify([RENDER_VERSION, 1, m.id, m.path, st.size, st.mtimeMs, m.log, m.wide, p.t, p.stab])).digest('hex').slice(0, 20), at = (w: number) => join(dir(), `tur-${key}-${w}.webp`), file = at(width);
  if (existsSync(file)) return file;
  let work = making.get(key);
  if (!work) {
    work = (async () => {
      // Satu kali baca dari rekaman untuk semua ukuran, dari yang terbesar yang tersedia.
      const own = widthsOf(p, true).at(-1)!, big = await loadImage(await mediaFrame(m.id, { t: p.t, yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0, stab: m.kind === 'image' ? 'off' : p.stab, w: own, h: own / 2, equirect: true }, true));
      let from: Image | Canvas = big;
      for (const w of widthsOf(p, true).reverse()) {
        const c = createCanvas(w, w / 2), x = c.getContext('2d');
        x.imageSmoothingQuality = 'high'; x.drawImage(from, 0, 0, w, w / 2);
        const to = at(w); writeFileSync(`${to}.tmp`, await c.encode('webp', w <= 1024 ? 68 : 80)); renameSync(`${to}.tmp`, to);
        from = c;
      }
      return key;
    })().finally(() => making.delete(key));
    making.set(key, work);
  }
  await work;
  if (!existsSync(file)) throw new UserError('Ukuran foto itu tidak tersedia', 404);
  return file;
}
/** Gambar biasa untuk titik keterangan. */
async function pictureOf(id: string): Promise<{ data: Buffer; width: number; height: number }> {
  const m = getMedia(id), file = mediaFile(m.id, 'proxy.png');
  if (m.kind !== 'image' || !existsSync(file)) throw new UserError(`“${m.name}” bukan gambar yang bisa ditampilkan di titik keterangan.`);
  const img = await loadImage(file), k = Math.min(1, 1280 / Math.max(img.width, img.height)), width = Math.max(1, Math.round(img.width * k)), height = Math.max(1, Math.round(img.height * k)), c = createCanvas(width, height), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, width, height);
  return { data: await c.encode('webp', 82), width, height };
}

// ---------- halaman ----------
interface Built { page: TourPage; /** nama berkas gambar -> media */ images: Map<string, string> }
/** Hanya isi yang memang untuk pengunjung; id, nama rekaman, dan jalurnya tinggal di sini. */
export async function buildPage(t: Tour): Promise<Built> {
  const number = new Map(t.places.map((p, i) => [p.id, i])), images = new Map<string, string>(), seen = new Map<string, { file: string; width: number; height: number }>();
  const imageOf = async (id: string) => {
    let f = seen.get(id);
    if (!f) { if (!findMedia(id)) return undefined; const { width, height } = await pictureOf(id); f = { file: `gambar/${seen.size + 1}.webp`, width, height }; seen.set(id, f); images.set(f.file, id); }
    return f;
  };
  const places: TourPage['places'] = [], T = PAGE_TEXT[t.lang];
  for (const [i, p] of t.places.entries()) {
    const spots: TourPage['places'][number]['spots'] = [];
    for (const s of p.spots) {
      const at = { kind: s.kind, yaw: Math.round(s.yaw * 100) / 100, pitch: Math.round(s.pitch * 100) / 100 };
      if (s.kind === 'go') { const to = s.to === null ? undefined : number.get(s.to); if (to !== undefined) spots.push({ ...at, to, label: s.label.trim() || t.places[to]!.name.trim() || `${T.place} ${to + 1}` }); continue; }
      const image = s.image ? await imageOf(s.image) : undefined;
      if (s.label.trim() || s.text.trim() || image) spots.push({ ...at, label: s.label.trim() || T.info, ...(s.text.trim() && { text: s.text.trim() }), ...(image && { image }) });
    }
    places.push({ name: p.name.trim() || `${T.place} ${i + 1}`, text: p.text.trim(), look: p.look, photo: i + 1, widths: widthsOf(p, t.sharp), spots });
  }
  return { page: { lang: t.lang, name: t.name, text: t.text.trim(), accent: t.accent, start: 0, places }, images };
}
const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Skrip biasa, bukan modul: browser menolak modul dan pengambilan data untuk halaman yang dibuka langsung dari folder. */
export function indexHtml(p: TourPage): string {
  return `<!doctype html>
<html lang="${p.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${safe(p.name)}</title>
<meta name="description" content="${safe((p.text || `${PAGE_TEXT[p.lang].summary}: ${p.places.map((x) => x.name).join(', ')}`).slice(0, 200))}">
<meta name="theme-color" content="#101314">
<link rel="icon" href="data:,">
<style>html,body{height:100%;margin:0;background:#101314;color:#fff;font-family:system-ui,sans-serif}:root{--accent:${p.accent};--ink:${inkFor(p.accent)}}</style>
</head>
<body>
<noscript><p style="padding:24px">${PAGE_TEXT[p.lang].script}</p></noscript>
<script src="isi.js"></script>
<script src="tur.js"></script>
</body>
</html>
`;
}
/** \u003c menjaga teks yang memuat "</script>" dan dua pemisah baris yang tidak sah di JavaScript lama. */
export const dataJs = (p: TourPage) => `window.TUR=${JSON.stringify(p).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')};\n`;
/** Foto dikirim sebagai teks di dalam skrip: WebGL menolak gambar yang dibuka langsung dari folder, tetapi menerima yang ini. */
export const photoJs = (name: string, webp: Buffer) => `TUR_FOTO(${JSON.stringify(name)},"data:image/webp;base64,${webp.toString('base64')}");\n`;
export function viewerFile(): string {
  const file = join(DIR.web, 'tur.js');
  if (!existsSync(file)) throw new UserError('Penampil tur belum ada di pemasangan ini. Jalankan: npm run build', 503);
  return file;
}
/** Satu berkas halaman untuk pratinjau, dibuat saat diminta; isinya sama dengan yang ada di paket. */
export async function tourFile(id: string, name: string): Promise<{ type: string; data: Buffer | string }> {
  const t = getTour(id), js = 'text/javascript; charset=utf-8', photo = /^foto\/(\d{1,2})-(\d{3,4})\.js$/.exec(name);
  if (photo) { const p = t.places[Number(photo[1]) - 1]; if (!p) throw new UserError('Foto tidak ditemukan', 404); return { type: js, data: photoJs(`${photo[1]}-${photo[2]}`, readFileSync(await tourPhoto(p, Number(photo[2])))) }; }
  // Diperiksa sejak halaman pertama, supaya pratinjau memberi tahu sebabnya dan bukan tampil kosong.
  if (name === 'index.html') viewerFile();
  if (name === 'tur.js') return { type: js, data: readFileSync(viewerFile()) };
  const { page, images } = await buildPage(t);
  if (name === 'index.html') return { type: 'text/html; charset=utf-8', data: indexHtml(page) };
  if (name === 'isi.js') return { type: js, data: dataJs(page) };
  const image = images.get(name);
  if (image) return { type: 'image/webp', data: (await pictureOf(image)).data };
  throw new UserError('File tidak ditemukan', 404);
}

const README = (name: string, folder: string) => `${name}
Tur virtual 360 derajat, dibuat dengan Wastra Video.

MEMBUKA DI KOMPUTER
Klik dua kali index.html. Tidak perlu internet.
Kalau masih berupa file ZIP, ekstrak dulu semuanya.

MENARUH DI WEBSITE
Unggah seluruh isi folder ini, jangan index.html saja.
Misalnya folder "${folder}" di website desa, lalu alamatnya menjadi:
https://alamat-website/${folder}/

MENAMPILKAN DI DALAM HALAMAN LAIN
<iframe src="https://alamat-website/${folder}/" width="100%" height="520" style="border:0" allowfullscreen title="${safe(name)}"></iframe>

MEMBUKA LANGSUNG DI TEMPAT TERTENTU
Tambahkan nomor tempatnya di belakang alamat, misalnya #3 untuk tempat ketiga.
`.replace(/\n/g, '\r\n');

export function exportTour(id: string): Job {
  const t = getTour(id);
  if (!t.places.length) throw new UserError('Tur ini belum punya tempat. Tambahkan minimal satu foto 360 dulu.');
  t.places.forEach(panoOf); viewerFile();
  const name = slug(t.name).toLowerCase(), folder = /^tur(-|$)/.test(name) ? name : `tur-${name}`, base = `${folder}_${stamp()}`, to = join(DIR.exports, base), part = `${to}.part`, zip = `${to}.zip`;
  return enqueue('convert', `Tur ${t.name}`, {}, async ({ signal, progress }) => {
    let made: ZipWriter | null = null;
    try {
      const { page, images } = await buildPage(t), files: [string, Buffer][] = [['index.html', Buffer.from(indexHtml(page))], ['isi.js', Buffer.from(dataJs(page))], ['tur.js', readFileSync(viewerFile())], ['BACA-DULU.txt', Buffer.from(README(t.name, folder))]];
      mkdirSync(join(part, 'foto'), { recursive: true });
      if (images.size) mkdirSync(join(part, 'gambar'));
      made = await ZipWriter.create(`${zip}.part`);
      const put = async (name: string, data: Buffer) => { writeFileSync(join(part, name), data); await made!.add(`${folder}/${name}`, data); };
      for (const [name, data] of files) await put(name, data);
      for (const [name, media] of images) await put(name, (await pictureOf(media)).data);
      for (const [i, p] of t.places.entries()) {
        progress(i / t.places.length, `Menyiapkan foto ${i + 1} dari ${t.places.length}`);
        for (const w of page.places[i]!.widths) { signal.throwIfAborted(); await put(`foto/${i + 1}-${w}.js`, Buffer.from(photoJs(`${i + 1}-${w}`, readFileSync(await tourPhoto(p, w))))); }
      }
      await made.close(); made = null;
      renameSync(part, to); renameSync(`${zip}.part`, zip);
      const { createdAt: _c, ...output } = exportInfo(`${base}.zip`);
      return { output, result: { folder: to } };
    } catch (e) {
      // Hanya folder dan ZIP setengah jadi milik pekerjaan ini.
      await made?.close().catch(() => {});
      rmSync(part, { recursive: true, force: true }); rmSync(`${zip}.part`, { force: true });
      throw e;
    }
  });
}
