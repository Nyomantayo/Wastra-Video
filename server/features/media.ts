/** Media: file yang hilang, folder dan favorit, tanda bagian terbaik, rincian, dan memasukkan satu folder sekaligus. */
import { statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { z } from 'zod';
import type { Media } from '../../shared/project.ts';
import { usesOf } from '../../shared/replace.ts';
import { body, on } from '../http.ts';
import { windowsDialog } from '../lib/dialog.ts';
import { UserError } from '../lib/errors.ts';
import { probe } from '../lib/ffmpeg.ts';
import { checkFiles, locate, relink, scan } from '../lib/relink.ts';
import { getMedia, getProject, listMedia, projectSummaries, saveMedia } from '../lib/store.ts';
import { byName, sequences, timelapse } from '../lib/timelapse.ts';
import { valid } from '../lib/valid.ts';
import { depthOf, importFile, kindOfName, SUPPORTED } from '../media.ts';

void checkFiles();
setInterval(() => void checkFiles(), 15_000).unref();

/** Jendela pilih file atau folder; null bila dibatalkan. */
export async function choose(what: 'file' | 'folder', title: string, filter = SUPPORTED): Promise<string | null> {
  const [path] = what === 'folder' ? await windowsDialog('FolderBrowserDialog', { Description: title }, '[Console]::WriteLine($d.SelectedPath)')
    : await windowsDialog('OpenFileDialog', { Title: title, Filter: `File yang cocok|${filter.map((e) => `*${e}`).join(';')}|Semua file|*.*` }, '[Console]::WriteLine($d.FileName)');
  return path ?? null;
}
const Locate = z.object({ id: z.string().optional(), path: z.string().min(1).optional(), pick: z.enum(['file', 'folder']).optional() }).refine((b) => b.path || b.pick, 'isi path, atau pick "file"/"folder"');
/** Mencari saja; menyambungkannya lewat /api/media/relink. */
on('POST', '/api/media/locate', async ({ req }) => {
  const b = valid(Locate, await body(req)), m = b.id ? getMedia(b.id) : null;
  const path = b.path ?? await choose(b.pick!, m ? `Tunjukkan tempat ${basename(m.path)}` : 'Pilih folder tempat rekamannya sekarang', m ? [extname(m.path).toLowerCase(), ...SUPPORTED.filter((e) => e !== extname(m.path).toLowerCase())] : SUPPORTED);
  return path ? locate(b.id, path) : { cancelled: true };
});
on('POST', '/api/media/relink', async ({ req }) => {
  const { items } = valid(z.object({ items: z.array(z.object({ id: z.string(), path: z.string().min(1) })).min(1).max(2000) }), await body(req));
  const media: Media[] = [], failed: { id: string; error: string }[] = [];
  for (const x of items) try { media.push(await relink(x.id, x.path)); } catch (e) { failed.push({ id: x.id, error: (e as Error).message }); }
  if (!media.length) throw new UserError(failed[0]!.error, 409);
  return { media, failed };
});

const Organize = z.object({
  ids: z.array(z.string()).min(1).max(5000),
  folder: z.string().trim().max(60).nullable().optional(),
  favorite: z.boolean().optional(),
  mark: z.object({ from: z.number().min(0), to: z.number().positive() }).nullable().optional(),
});
on('POST', '/api/media/organize', async ({ req }) => {
  const { ids, folder, favorite, mark } = valid(Organize, await body(req)), list = ids.map(getMedia);
  if (mark && mark.to - mark.from < 0.05) throw new UserError('Titik keluar harus sesudah titik masuk.');
  return list.map((m) => {
    if (folder !== undefined) { if (folder) m.folder = folder; else delete m.folder; }
    if (favorite !== undefined) { if (favorite) m.favorite = true; else delete m.favorite; }
    if (mark !== undefined) { if (mark) m.mark = { from: mark.from, to: m.duration ? Math.min(mark.to, m.duration) : mark.to }; else delete m.mark; }
    return saveMedia(m);
  });
});

/** Rincian yang jarang dibutuhkan, jadi filenya baru dibaca saat ditanya. */
on('GET', '/api/media/:id/details', async ({ p }) => {
  const m = getMedia(p[0]!), projects = projectSummaries().flatMap(({ id, name }) => { const { total } = usesOf(getProject(id).project, m.id); return total ? [{ id, name, uses: total }] : []; });
  const base = { path: resolve(m.path), size: m.size, projects }, s = statSync(m.path, { throwIfNoEntry: false });
  if (!s) return { ...base, missing: true };
  const info = await probe(m.path), v = info.streams.find((x: any) => x.codec_type === 'video' && !x.disposition?.attached_pic), a = info.streams.filter((x: any) => x.codec_type === 'audio');
  return {
    ...base, codec: v?.codec_name ?? null, depth: v ? depthOf(v) : null, bitrate: Number(info.format.bit_rate) || null, audio: a[0] ? { codec: a[0].codec_name, channels: a[0].channels, rate: Number(a[0].sample_rate) || null, tracks: a.length } : null,
    recordedAt: info.format.tags?.creation_time ?? v?.tags?.creation_time ?? null, modifiedAt: s.mtime.toISOString(),
  };
});

/** Isi satu folder: apa saja yang bisa dimasukkan, dan deretan foto yang bisa menjadi timelapse. Belum mengimpor apa pun. */
on('POST', '/api/media/folder', async ({ req }) => {
  const b = valid(z.object({ path: z.string().min(1).optional() }), await body(req)), path = b.path ? resolve(b.path) : await choose('folder', 'Pilih folder berisi rekaman atau foto');
  if (!path) return { cancelled: true };
  const s = statSync(path, { throwIfNoEntry: false });
  if (!s?.isDirectory()) throw new UserError(`${path} bukan folder.`, 404);
  const known = new Set(listMedia().map((m) => resolve(m.path).toLowerCase())), files = (await scan(path, { depth: 2, max: 5000 })).sort((x, y) => byName(x.path, y.path));
  return { path, name: basename(path), files: files.map((f) => ({ ...f, name: basename(f.path), kind: kindOfName(f.path), known: known.has(resolve(f.path).toLowerCase()) })), sequences: sequences(files.map((f) => f.path)).map(({ paths: _p, ...x }) => x) };
});
on('POST', '/api/media/import-many', async ({ req }) => {
  const { paths, folder } = valid(z.object({ paths: z.array(z.string().min(1)).min(1).max(5000), folder: z.string().trim().max(60).optional() }), await body(req));
  const media: Media[] = [], failed: { path: string; error: string }[] = [];
  for (const path of paths) try { const m = await importFile(resolve(path), { folder: folder || undefined }); if (folder && !m.folder) saveMedia(Object.assign(m, { folder })); media.push(m); } catch (e) { failed.push({ path, error: (e as Error).message }); }
  return { media, failed };
});
on('POST', '/api/media/timelapse', async ({ req }) => {
  const b = valid(z.object({ paths: z.array(z.string().min(1)).max(20_000).optional(), dir: z.string().optional().describe('folder berisi foto berurutan'), rate: z.number().min(1).max(60).default(30), even: z.boolean().default(false), name: z.string().max(80).optional(), folder: z.string().trim().max(60).optional() }), await body(req));
  let paths = b.paths ?? [];
  if (!paths.length && b.dir) { const files = (await scan(resolve(b.dir), { depth: 0 })).map((f) => f.path); paths = sequences(files, 2)[0]?.paths ?? []; }
  if (!paths.length) throw new UserError('Tidak ada deretan foto di folder itu. Fotonya harus bernomor urut, misalnya IMG_0001.jpg, IMG_0002.jpg.');
  return timelapse(paths, b);
});
