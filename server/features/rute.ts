/** Rute perjalanan dari GPX, KML, atau GPS yang tersimpan di rekaman 360. */
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { makeRoute, readTrail, TrailError, type Trail } from '../../shared/gpx.ts';
import { newId } from '../../shared/ops.ts';
import { guessOffset, routeKm, spansOf } from '../../shared/route.ts';
import { body, on, readBody } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { fillTimes, gpsOf } from '../lib/recorded.ts';
import { editProject, findMedia, getMedia, getProject } from '../lib/store.ts';

export interface RouteReport { id: string; name: string; km: number; seconds: number | null; climb: number | null; start: number | null; places: number; /** bagian rekaman yang jamnya ada di dalam jejak, 0..1; null = tidak bisa dicocokkan */ covered: number | null; /** geseran jam yang dipasang otomatis, detik */ offset: number }

export async function addRoute(projectId: string, trail: Trail, name: string, origin?: string): Promise<RouteReport> {
  await fillTimes(getProject(projectId).project);
  let route;
  try { route = makeRoute(trail, name, -new Date((trail.points[0]?.t ?? Date.now() / 1000) * 1000).getTimezoneOffset()); } catch (e) { if (e instanceof TrailError) throw new UserError(e.message); throw e; }
  const id = newId('rute'), spans = spansOf(getProject(projectId).project.clips, findMedia), guess = guessOffset(route, spans);
  editProject(projectId, [{ op: 'route.add', route: { ...route, id, offset: guess.offset } }], origin);
  const last = route.points.at(-1)!;
  return { id, name: route.name, km: routeKm({ ...route, id }), seconds: route.start === null ? null : last[0], climb: last[3] === null ? null : last[6], start: route.start, places: route.places.length, covered: route.start === null || !spans.length ? null : guess.covered, offset: guess.offset };
}
/** `file` hanya untuk pesan kesalahan. */
export function trailOf(data: Buffer, file: string): Trail {
  const ext = extname(file).toLowerCase();
  if (ext === '.kmz' || (data[0] === 0x50 && data[1] === 0x4b)) throw new UserError('File KMZ dikemas rapat. Di Google My Maps, pilih "Ekspor sebagai KML" (bukan KMZ), lalu pilih file .kml-nya.');
  if (ext === '.fit' || data.subarray(8, 12).toString('latin1') === '.FIT') throw new UserError('File FIT belum didukung. Di Garmin Connect, Strava, atau Komoot, pilih "Ekspor GPX".');
  const text = data[0] === 0xff && data[1] === 0xfe ? data.toString('utf16le') : data.toString('utf8');
  if (!/<(?:[\w.-]+:)?(?:gpx|kml)\b/i.test(text.slice(0, 4000))) throw new UserError('Ini bukan file GPX atau KML.');
  return readTrail(text);
}

on('PUT', '/api/projects/:id/route', async ({ req, p, q }) => { const file = q.get('name') ?? ''; return addRoute(p[0]!, trailOf(await readBody(req, 60e6), file), file.replace(/\.[^.]+$/, ''), q.get('origin') ?? undefined); });
/** File yang sudah ada di komputer ini, untuk AI agent. */
on('POST', '/api/projects/:id/route', async ({ req, p }) => {
  const { path } = await body(req), file = resolve(String(path ?? '')), ext = extname(file).toLowerCase();
  if (!path || !['.gpx', '.kml', '.kmz', '.fit'].includes(ext)) throw new UserError('path harus menunjuk file .gpx atau .kml');
  const size = await stat(file).then((s) => s.size, () => { throw new UserError('File tidak ditemukan', 404); });
  if (size > 60e6) throw new UserError('File terlalu besar (maksimum 60 MB)', 413);
  return addRoute(p[0]!, trailOf(await readFile(file), file), basename(file, extname(file)));
});
on('POST', '/api/projects/:id/route/from/:media', async ({ p, q }) => {
  const m = getMedia(p[1]!), points = await gpsOf(m);
  if (!points.length) throw new UserError('Rekaman ini tidak menyimpan GPS. Insta360 X5 hanya mencatat GPS bila memakai GPS Action Remote atau tersambung ke ponsel yang mengirim lokasinya. Pakai file GPX dari jam tangan atau ponsel.');
  return addRoute(p[0]!, { name: '', points, places: [] }, `GPS ${m.name.replace(/\.[^.]+$/, '')}`, q.get('origin') ?? undefined);
});
/** Rekaman di proyek ini yang menyimpan GPS. */
on('GET', '/api/projects/:id/gps', async ({ p }) => {
  const { project } = getProject(p[0]!), out: { mediaId: string; name: string; points: number }[] = [];
  for (const id of new Set(project.clips.map((c) => c.mediaId))) { const m = findMedia(id), n = m ? (await gpsOf(m)).length : 0; if (n > 1) out.push({ mediaId: id, name: m!.name, points: n }); }
  return { media: out };
});
