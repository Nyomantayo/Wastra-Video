/** Timeline ke dan dari aplikasi editing lain (FCPXML dan EDL). */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { foreignOps, fromEdl, fromFcpxml, toEdl, toFcpxml, type Foreign } from '../../shared/interchange.ts';
import type { Media } from '../../shared/project.ts';
import { mediaIds } from '../../shared/replace.ts';
import { withoutEmpty } from '../../shared/slot.ts';
import { body, on } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { DIR } from '../lib/paths.ts';
import { unpackProject } from '../lib/package.ts';
import { scan } from '../lib/relink.ts';
import { addProject, editProject, findMedia, getProject, listMedia } from '../lib/store.ts';
import { valid } from '../lib/valid.ts';
import { importFile, kindOfName } from '../media.ts';
import { exportInfo, freeName, slug, stamp } from '../render.ts';
import { choose } from './media.ts';

on('POST', '/api/projects/:id/timeline', async ({ req, p }) => {
  const { format } = valid(z.object({ format: z.enum(['fcpxml', 'edl']) }), await body(req)), { project, skipped } = withoutEmpty(getProject(p[0]!).project, findMedia);
  if (!project.clips.length) throw new UserError(skipped.length ? 'Semua bagian masih kosong. Isi minimal satu bagian dengan rekaman dulu.' : 'Proyek belum punya klip. Tambahkan minimal satu klip ke timeline.');
  const name = freeName(DIR.exports, `${slug(project.name)}_timeline_${stamp()}`, format);
  writeFileSync(join(DIR.exports, name), format === 'edl' ? toEdl(project, findMedia) : toFcpxml(project, findMedia));
  const left = [project.overlays.some((o) => o.type === 'text' || o.type === 'shape') && 'teks', project.captions.items.length > 0 && 'teks otomatis (ekspor sebagai SRT)', project.clips.some((c) => c.camera.length > 1) && 'gerakan kamera', skipped.length > 0 && `${skipped.length} bagian yang masih kosong`].filter((x): x is string => !!x);
  return { output: exportInfo(name), /** yang tidak ikut */ left, spherical: mediaIds(project).filter((id) => findMedia(id)?.kind === 'insv').length };
});

const Import = z.object({ path: z.string().min(1).optional(), pick: z.boolean().optional(), folder: z.string().min(1).optional(), fps: z.number().min(10).max(120).default(30) }).refine((b) => b.path || b.pick, 'isi path, atau pick');
/** Rekamannya dicari di tempat yang tertulis, lalu di media yang sudah ada, lalu di folder yang sama dengan file timelinenya. */
on('POST', '/api/packages/open', async ({ req }) => {
  const b = valid(Import, await body(req)), path = b.path ?? await choose('file', 'Pilih paket proyek atau timeline', ['.zip', '.fcpxml', '.edl', '.xml']);
  if (path === null) return { cancelled: true };
  return /\.(fcpxml|fcpxmld|edl|xml)$/i.test(path) ? openTimeline(path, b) : unpackProject(path);
});
async function openTimeline(path: string, b: z.infer<typeof Import>) {
  const file = existsSync(path) && statSync(path).isDirectory() ? join(path, 'Info.fcpxml') : path;
  if (!existsSync(file)) throw new UserError(`Tidak ada file di ${path}`, 404);
  if (statSync(file).size > 60e6) throw new UserError('File ini terlalu besar untuk sebuah timeline.');
  const text = readFileSync(file, 'utf8');
  if (/<xmeml/i.test(text)) throw new UserError('Ini XML lama dari Premiere (xmeml), yang belum bisa dibaca. Di Premiere pilih File, Export, EDL, lalu buka file EDL-nya di sini.');
  let f: Foreign;
  try { f = /<fcpxml/i.test(text) ? fromFcpxml(text) : fromEdl(text, b.fps); } catch (e) { throw new UserError(`File ini tidak bisa dibaca sebagai timeline: ${(e as Error).message}. Yang didukung FCPXML dan EDL (CMX3600).`); }
  const wanted = [...new Set([...f.clips, ...f.extras].map((c) => c.file))], found = new Map<string, Media>(), same = (a: string, c: string) => basename(a.replaceAll('\\', '/')).toLowerCase() === basename(c.replaceAll('\\', '/')).toLowerCase();
  const near = await scan(b.folder ?? dirname(file), { depth: b.folder ? 5 : 2 });
  for (const w of wanted) {
    const at = existsSync(w) && statSync(w).isFile() && kindOfName(w) ? w : listMedia().find((m) => same(m.path, w) || same(m.name, w)) ?? near.find((x) => same(x.path, w))?.path;
    if (!at) continue;
    if (typeof at !== 'string') { found.set(w, at); continue; }
    try { found.set(w, await importFile(at)); } catch (e) { console.error('[timeline]', w, (e as Error).message); }
  }
  const { ops, clips, skipped, squeezed } = foreignOps(f, (x) => found.get(x));
  if (!clips) throw new UserError(`Timeline ini memakai ${wanted.length} rekaman, tetapi tidak satu pun ditemukan (mis. ${wanted.slice(0, 3).map((x) => basename(x)).join(', ')}). Taruh rekamannya di folder yang sama dengan file timeline, atau masukkan dulu ke panel Media.`, 409);
  const { id } = addProject(f.name.slice(0, 200) || 'Timeline').project, even = (n: number) => Math.max(2, Math.round(n / 2) * 2), fps = [24, 25, 30, 50, 60].find((x) => Math.abs(x - f.fps) < 0.1) ?? 30;
  const { project } = editProject(id, [{ op: 'project.update', canvas: { width: even(f.width), height: even(f.height), fps: fps as 30 } }, ...ops]);
  return { project, clips, skipped, squeezed };
}
