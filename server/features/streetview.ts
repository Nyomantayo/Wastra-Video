/** Foto dan video 360 yang siap diunggah sendiri ke Google Street View. Aplikasi ini tidak mengunggah apa pun. */
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeGpx } from '../../shared/gpx.ts';
import { Clip, type Job, type Media, type Project, type RoutePoint } from '../../shared/project.ts';
import { guessOffset } from '../../shared/route.ts';
import { checkTrack, courseAt, framesFor, photoChecks, placeAt, readPlace, trackOf, trackOfRoute, videoChecks, type Check, type Place, type Track, type TrackCheck } from '../../shared/streetview.ts';
import { body, on, oneOf } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { ffmpeg } from '../lib/ffmpeg.ts';
import { encoderArgs } from '../lib/gpu.ts';
import { exactFps, Graph } from '../lib/graph.ts';
import { enqueue } from '../lib/jobs.ts';
import { tagPano } from '../lib/pano-photo.ts';
import { DIR, ROOT } from '../lib/paths.ts';
import { fillTimes, gpsOf } from '../lib/recorded.ts';
import { markSpherical } from '../lib/spherical.ts';
import { findMedia, getMedia, getProject } from '../lib/store.ts';
import { exportInfo, freeName, mediaFrame, requireDisk, slug, stamp } from '../render.ts';

interface Source { id: string; name: string; track: Track; /** detik media + `zero` = jam GPS */ zero: number; zone: number; covered: number }
/** Semua jejak yang bisa dipakai rekaman ini, yang paling cocok lebih dulu. */
async function sources(p: Project, m: Media): Promise<Source[]> {
  await fillTimes(p);
  const at = findMedia(m.id)?.recordedAt, out: Source[] = [], own = trackOf(await gpsOf(m)), add = (id: string, name: string, track: Track, zero: number, zone: number) => { if (track.length > 1) out.push({ id, name, track, zero, zone, covered: checkTrack(track, zero, zero + Math.max(0.1, m.duration)).covered }); };
  if (own.length > 1) {
    const start = own[0]!.t, zone = -new Date(start * 1000).getTimezoneOffset(), ends = [0, own.at(-1)!.t - start].map((s): RoutePoint => [s, 0, 0, null, 0, 0, 0]);
    add('gps', 'GPS di dalam rekaman', own, at === undefined ? start : at + guessOffset({ start, points: ends, zone }, [{ from: at, to: at + m.duration }]).offset, zone);
  }
  if (at !== undefined) for (const r of p.routes) add(r.id, r.name, trackOfRoute(r), at + r.offset, r.zone);
  return out.sort((a, b) => b.covered - a.covered);
}
const pano = (id: string): Media => {
  const m = getMedia(String(id));
  if (!m.is360) throw new UserError('Street View memerlukan rekaman 360. Letakkan playhead di klip 360 dulu.');
  if (m.status !== 'ready') throw new UserError(`Media "${m.name}" belum siap. Tunggu sampai selesai disiapkan.`, 409);
  return m;
};
const widest = (m: Media) => (m.kind === 'insv' ? 7680 : Math.min(7680, Math.floor(m.width / 4) * 4)), finite = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const chosen = (list: Source[], id: unknown) => { const s = id ? list.find((x) => x.id === id) : list.find((x) => x.covered > 0.02) ?? list[0]; if (id && !s) throw new UserError('Jejak GPS yang dipilih tidak ada', 404); return s; };
/** Awalnya digeser ke detik bulat: jam di dalam MP4 tidak menyimpan pecahan detik, padahal Google mencocokkan jejaknya dari sana. */
function cut(m: Media, b: any, s: Source | undefined): { from: number; to: number } {
  const to = finite(b.to, 0, m.duration, m.duration), asked = finite(b.from, 0, Math.max(0, to - 1), 0), clock = s ? s.zero + asked : 0, from = asked + (Math.ceil(clock - 1e-6) - clock);
  if (to - from < 1) throw new UserError('Bagian yang dipilih terlalu pendek.');
  return { from, to };
}

export interface StreetViewInfo { /** rute yang digambar di peta, jadi tidak punya jam dan tidak bisa dipakai */ untimed: string[]; sources: { id: string; name: string; covered: number }[]; source: string | null; width: number; place: Place | null; course: number | null; video: { seconds: number; fps: number; track: TrackCheck | null; checks: Check[] } }
on('POST', '/api/projects/:id/streetview/check', async ({ req, p }): Promise<StreetViewInfo> => {
  const b = await body(req), m = pano(b.mediaId), list = await sources(getProject(p[0]!).project, m), s = chosen(list, b.source), { from, to } = cut(m, b, s), t = finite(b.t, 0, m.duration, 0), track = s ? checkTrack(s.track, s.zero + from, s.zero + to) : null, width = widest(m);
  return { untimed: getProject(p[0]!).project.routes.filter((r) => r.start === null).map((r) => r.name), sources: list.map(({ id, name, covered }) => ({ id, name, covered })), source: s?.id ?? null, width, place: s ? placeAt(s.track, s.zero + t) : null, course: s ? courseAt(s.track, s.zero + t) : null, video: { seconds: to - from, fps: framesFor(track?.top ?? 0, m.fps || 30), track, checks: videoChecks(to - from, finite(b.width, 1920, width, width), track) } };
});

export async function streetPhoto(projectId: string, b: any) {
  const m = pano(b.mediaId), t = finite(b.t, 0, Math.max(m.duration, 0), 0), w = widest(m), s = chosen(await sources(getProject(projectId).project, m), b.source);
  const typed = typeof b.place === 'string' && b.place.trim() ? readPlace(b.place) : null;
  if (typeof b.place === 'string' && b.place.trim() && !typed) throw new UserError('Letaknya tidak terbaca. Tempel angka seperti -8.4095, 115.1889, atau tautan Google Maps yang panjang (bukan yang disingkat).');
  const found = s && placeAt(s.track, s.zero + t), place: Place | null = typed ? { ...typed, ele: null } : b.place === null ? null : found ?? null, heading = typeof b.heading === 'number' && Number.isFinite(b.heading) ? ((b.heading % 360) + 360) % 360 : null;
  const picture = await mediaFrame(m.id, { t, yaw: finite(b.yaw, -3600, 3600, 0), pitch: 0, roll: 0, fov: 100, lens: 0, stab: oneOf(b.stab, ['lock', 'follow', 'off'], 'stab', 'lock'), w, h: w / 2, equirect: true }, true);
  // Tanpa jejak GPS jam kamera belum tentu UTC, jadi hanya dicatat sebagai jam setempat.
  const at = findMedia(m.id)?.recordedAt, time = found ? s.zero + t : at === undefined || m.kind === 'image' ? null : at + t, jpg = tagPano(picture, { width: w, height: w / 2, place, heading, time, utc: !!found, zone: found ? s.zone : 0, camera: m.camera });
  const name = freeName(DIR.exports, `${slug(m.name.replace(/\.[^.]+$/, ''))}_streetview_${stamp()}`, 'jpg');
  writeFileSync(join(DIR.exports, name), jpg);
  return { ...exportInfo(name), checks: photoChecks({ width: w, height: w / 2, bytes: jpg.length, place, heading }) };
}
on('POST', '/api/projects/:id/streetview/photo', async ({ req, p }) => streetPhoto(p[0]!, await body(req)));

export async function streetVideo(projectId: string, b: any): Promise<Job> {
  const m = pano(b.mediaId);
  if (m.kind === 'image') throw new UserError('Ini foto, bukan video. Pakai bagian Foto 360.');
  const s = chosen(await sources(getProject(projectId).project, m), b.source);
  if (!s || s.covered < 0.02) throw new UserError(s ? 'Jam jejak GPS tidak bertemu dengan jam rekaman ini. Cocokkan jamnya di pengaturan rute.' : 'Video Street View memerlukan jejak GPS. Tambahkan file GPX dari jam tangan atau aplikasi perekam jalan di HP.');
  const { from, to } = cut(m, b, s), width = Math.floor(finite(b.width, Math.min(3840, widest(m)), widest(m), widest(m)) / 4) * 4, height = width / 2, begin = s.zero + from, facts = checkTrack(s.track, begin, begin + to - from), fps = b.fps === 'own' ? exactFps(m.fps) : framesFor(facts.top, m.fps || 30), frames = Math.max(1, Math.floor((to - from) * fps));
  requireDisk((width * height * 0.12 * frames) / 8);
  const stabilization = oneOf(b.stab, ['lock', 'follow', 'off'], 'stab', 'lock');
  return enqueue('convert', `${m.name} untuk Street View`, { mediaId: m.id }, async ({ signal, progress }) => {
    const clip = Clip.parse({ id: 'c', mediaId: m.id, in: from, out: to, stabilization, fit: 'contain' }), g = await Graph.create(width, height, fps, frames), out = await g.clip({ canvas: { width, height, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, m, 0, { mode: '360' });
    // Google mencocokkan video dengan GPX dari jam mulai di dalam file. Suara sengaja tidak ikut: Street View tidak memakainya, dan percakapan orang tidak perlu terkirim.
    const base = freeName(DIR.exports, `${slug(m.name.replace(/\.[^.]+$/, ''))}_streetview_${stamp()}`, 'mp4').slice(0, -4), part = join(DIR.exports, `${base}.part.mp4`), time = new Date(Math.round(begin) * 1000).toISOString(), { args, input } = g.build(out, [...await encoderArgs(width, height, 'high', fps), '-an', '-metadata', `creation_time=${time}`, '-metadata:s:v', `creation_time=${time}`, part]);
    try {
      await ffmpeg({ args, input, signal, cwd: ROOT, onProgress: (sec) => progress((sec * fps) / frames, 'Menyiapkan video Street View') });
      await markSpherical(part);
      writeFileSync(join(DIR.exports, `${base}.gpx`), writeGpx(m.name, s.track.filter((x) => x.t >= begin - 2 && x.t <= begin + to - from + 2)));
      renameSync(part, join(DIR.exports, `${base}.mp4`));
    } finally { rmSync(part, { force: true }); }
    return { output: exportInfo(`${base}.mp4`), result: { gpx: exportInfo(`${base}.gpx`), checks: videoChecks(to - from, width, facts), fps } };
  });
}
on('POST', '/api/projects/:id/streetview/video', async ({ req, p }) => streetVideo(p[0]!, await body(req)));
