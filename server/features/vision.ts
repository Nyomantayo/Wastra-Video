/** Rute penglihatan: ikuti objek, deteksi, dan sensor wajah otomatis. Kontraknya di docs/FITUR-V2.md. */
import { existsSync, readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { newId, type OpInput } from '../../shared/ops.ts';
import { Censor, Grade, MAX_CENSOR, type CameraKeyframe, type Media } from '../../shared/project.ts';
import { layoutClips } from '../../shared/timeline.ts';
import { body, on, oneOf } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { enqueue, type JobContext } from '../lib/jobs.ts';
import { mediaFile } from '../lib/mediadata.ts';
import { editProject, getMedia, getProject } from '../lib/store.ts';
import { camera, dropSubject, plan, type Footage, type Sample, type Shot, type Style } from '../lib/vision/autoedit.ts';
import { autoGrade, combine, measure, type AutoGrade } from '../lib/vision/grade.ts';
import { requireVision } from '../lib/vision/models.ts';
import { askVision, source } from '../lib/vision/worker.ts';
import { mediaFrame } from '../render.ts';
import { beatsOf } from './sound.ts';

const STAB = ['lock', 'follow', 'off'] as const;

function videoOf(id: string): Media {
  const m = getMedia(id);
  if (m.kind === 'audio' || m.kind === 'image') throw new UserError('Fitur ini hanya untuk video.');
  if (m.status !== 'ready' || !existsSync(mediaFile(m.id, 'proxy.mp4'))) throw new UserError(`Media "${m.name}" belum siap. Tunggu sampai selesai disiapkan.`, 409);
  return m;
}
function number(b: Record<string, unknown>, k: string, lo: number, hi: number, dflt?: number): number {
  const v = b[k] ?? dflt;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new UserError(`${k} harus berupa angka`);
  return Math.max(lo, Math.min(hi, v));
}
function range(b: Record<string, unknown>, m: Media) {
  const from = number(b, 'from', 0, m.duration, 0), to = number(b, 'to', 0, m.duration, m.duration);
  if (to - from < 0.1) throw new UserError('Rentang waktu terlalu pendek: "to" harus lebih besar dari "from".');
  return { from, to };
}

export interface TrackKey { t: number; yaw: number; pitch: number; size: number; score: number }
export interface TrackResult { keys: TrackKey[]; camera: { t: number; yaw: number; pitch: number }[]; lost: [number, number] | null; lostRanges: [number, number][] }

on('POST', '/api/media/:id/track', async ({ req, p }) => {
  requireVision();
  const b = await body(req), m = videoOf(p[0]!), flat = !m.is360;
  const ask = {
    t: number(b, 't', 0, m.duration), yaw: flat ? number(b, 'yaw', -50, 50) : number(b, 'yaw', -3600, 3600), pitch: flat ? number(b, 'pitch', -50, 50) : number(b, 'pitch', -90, 90),
    size: number(b, 'size', 0.3, flat ? 100 : 150), ...range(b, m), stabilization: oneOf(b.stabilization, STAB, 'stabilization', 'lock'),
  };
  return enqueue('analyze', `Ikuti objek: ${m.name}`, { mediaId: m.id }, async (ctx) => ({ result: await askVision<TrackResult>({ do: 'track', media: source(m), ...ask }, ctx) }));
});

export interface Detected { kind: 'face' | 'person'; yaw: number; pitch: number; size: number; score: number }
on('POST', '/api/media/:id/detect', async ({ req, p }) => {
  requireVision();
  const b = await body(req), m = videoOf(p[0]!);
  const kinds = Array.isArray(b.kinds) && b.kinds.length ? b.kinds.map((k: unknown) => oneOf(k, ['face', 'person'], 'kinds')) : ['face', 'person'];
  return askVision<{ items: Detected[] }>({ do: 'detect', media: source(m), t: number(b, 't', 0, m.duration), kinds, stabilization: oneOf(b.stabilization, STAB, 'stabilization', 'lock') });
});

on('POST', '/api/media/:id/auto-censor', async ({ req, p }) => {
  requireVision();
  const b = await body(req), m = videoOf(p[0]!), ask = { ...range(b, m), stabilization: oneOf(b.stabilization, STAB, 'stabilization', 'lock') };
  return enqueue('analyze', `Cari wajah: ${m.name}`, { mediaId: m.id }, async (ctx) => {
    const { tracks, found } = await askVision<{ tracks: Pick<Censor, 'size' | 'from' | 'to' | 'keys'>[]; found: number }>({ do: 'faces', media: source(m), ...ask, limit: MAX_CENSOR }, ctx);
    return { result: { censors: tracks.map((x, i) => Censor.parse({ id: newId('sen'), name: `Wajah ${i + 1}`, shape: 'circle', ...x })), found } };
  });
});

/** Nilai warna dari gambar asli (bukan proxy), pada sudut yang sedang terlihat. Tanpa `t`, tiga saat dirata-ratakan. */
export async function gradeFor(m: Media, times: number[], view: { yaw: number; pitch: number; fov: number }): Promise<{ grade: Omit<AutoGrade, 'white'>; color: { white: AutoGrade['white'] } }> {
  const stats = [];
  for (const t of times) {
    const img = await loadImage(await mediaFrame(m.id, { t, ...view, roll: 0, lens: 0, stab: 'lock', w: 320, h: 180, equirect: false }));
    const c = createCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    stats.push(measure(c.getImageData(0, 0, img.width, img.height).data));
  }
  const { white, ...grade } = autoGrade(combine(stats));
  return { grade, color: { white } };
}
on('POST', '/api/media/:id/auto-grade', async ({ req, p }) => {
  const b = await body(req), m = getMedia(p[0]!);
  if (m.kind === 'audio') throw new UserError('File suara tidak punya warna untuk diperbaiki.');
  const times = b.t === undefined || b.t === null ? [0.2, 0.5, 0.8].map((k) => k * m.duration).slice(0, m.kind === 'image' ? 1 : 3) : [number(b, 't', 0, Math.max(0, m.duration))];
  return gradeFor(m, times, { yaw: number(b, 'yaw', -3600, 3600, 0), pitch: number(b, 'pitch', -90, 90, 0), fov: number(b, 'fov', 10, 150, 100) });
});

// ---------- edit otomatis ----------
const STYLES = ['santai', 'energik', 'sinematik'] as const;
/** Volume musik dan suara asli rekaman per gaya; di gaya santai suara orang tetap yang utama. */
const MIX: Record<Style, { music: number; clip: number }> = { santai: { music: 0.35, clip: 1 }, energik: { music: 0.9, clip: 0.35 }, sinematik: { music: 0.8, clip: 0.4 } };

/** Keras suara 0..1 di sekitar tiap sampel, dibanding bagian paling ramai di rekaman itu. */
function loudness(m: Media, samples: Sample[]): number[] {
  const file = mediaFile(m.id, 'peaks.json');
  if (!m.hasAudio || !existsSync(file)) return samples.map(() => 0);
  const { rate, peaks } = JSON.parse(readFileSync(file, 'utf8')) as { rate: number; peaks: number[] };
  const raw = samples.map((s) => { const v = peaks.slice(Math.max(0, Math.round((s.t - 0.75) * rate)), Math.round((s.t + 0.75) * rate)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; });
  const top = Math.max(...raw, 1e-6);
  return raw.map((v) => v / top);
}

/** Jalur objek selama satu potongan; null bila tidak bisa diikuti. */
async function follow(shot: Shot, ctx: JobContext) {
  const s = shot.subject, m = getMedia(shot.media.id);
  if (!s || !m.is360) return null;
  // Objek bisa terlihat sesaat di luar potongan; pelacakan harus mulai tepat di saat itu.
  const from = Math.min(shot.in, s.t), to = Math.max(shot.out, s.t);
  try {
    const r = await askVision<TrackResult>({ do: 'track', media: source(m), t: s.t, yaw: s.yaw, pitch: s.pitch, size: s.size, from, to, stabilization: 'lock' }, ctx);
    const gone = r.lostRanges.reduce((a, [x, y]) => a + y - x, 0);
    const path = r.camera.filter((k) => k.t >= shot.in - 0.05 && k.t <= shot.out + 0.05);
    return gone < 0.4 * (to - from) && path.length > 1 ? path : null;
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    return null;
  }
}

on('POST', '/api/projects/:id/auto-edit', async ({ req, p }) => {
  requireVision();
  const b = await body(req), id = p[0]!, project = getProject(id).project;
  if (!Array.isArray(b.mediaIds) || !b.mediaIds.length) throw new UserError('Pilih minimal satu rekaman.');
  const media = [...new Set(b.mediaIds as string[])].map((x) => { const m = getMedia(x); return m.kind === 'image' && m.status === 'ready' ? m : videoOf(x); });
  const duration = number(b, 'duration', 5, 600, 60), style = oneOf(b.style, STYLES, 'style', 'santai'), origin = typeof b.origin === 'string' ? b.origin : undefined;
  const music = b.musicId ? getMedia(String(b.musicId)) : null;
  if (music && !music.hasAudio) throw new UserError(`"${music.name}" tidak punya suara.`);
  return enqueue('analyze', `Edit otomatis: ${project.name}`, { projectId: id }, async (ctx) => {
    const part = (from: number, to: number): JobContext => ({ signal: ctx.signal, progress: (x, text) => ctx.progress(from + (to - from) * x, text) });
    const beats = music ? await beatsOf(music.id) : null, grid = beats && beats.bpm > 0 ? beats : null;
    // Jumlah titik pantau mengikuti lama video yang diminta, jadi rekaman panjang tidak membuat menunggu lama.
    const videos = media.filter((m) => m.kind !== 'image'), all = videos.reduce((s, m) => s + m.duration, 0), step = Math.max(1.5, all / Math.max(40, Math.min(120, duration * 0.6)));
    const footage: Footage[] = [];
    let seen = 0;
    for (const m of media) {
      const still = m.kind === 'image';
      const samples = still ? [] : (await askVision<{ samples: Sample[] }>({ do: 'scan', media: source(m), step: Math.min(step, m.duration / 3) }, part((0.7 * seen) / all, (0.7 * (seen + m.duration)) / all))).samples;
      if (!still) seen += m.duration;
      if (still || samples.length) footage.push({ media: m, samples, loud: loudness(m, samples) });
    }
    if (!footage.length) throw new UserError('Rekaman yang dipilih tidak bisa dibaca. Coba siapkan ulang di panel Media.');
    const shots = plan(footage, duration, style, grid), cameras: CameraKeyframe[][] = [];
    for (const [n, s] of shots.entries()) {
      const path = await follow(s, part(0.7 + (0.2 * n) / shots.length, 0.7 + (0.2 * (n + 1)) / shots.length));
      if (!path && s.media.is360) dropSubject(s);
      cameras.push(camera(s, style, n, path));
    }

    const now = getProject(id).project, grades = new Map<string, { grade: Partial<Grade>; color?: object }>(), plain = JSON.stringify(Grade.parse({}));
    for (const [n, m] of footage.map((f) => f.media).entries()) {
      ctx.signal.throwIfAborted();
      ctx.progress(0.9 + (0.09 * n) / footage.length, 'Merapikan warna');
      // Warna dan sensor yang sudah dibuat pengguna untuk rekaman ini tetap dipakai.
      const old = now.clips.find((c) => c.mediaId === m.id && JSON.stringify(c.grade) !== plain);
      const at = shots.findIndex((s) => s.media.id === m.id), key = cameras[at]?.at(-1);
      if (old) grades.set(m.id, { grade: old.grade, color: old.color });
      else if (at >= 0) grades.set(m.id, await gradeFor(getMedia(m.id), [(shots[at]!.in + shots[at]!.out) / 2], { yaw: key?.yaw ?? 0, pitch: key?.pitch ?? 0, fov: Math.min(110, key?.fov ?? 100) }));
    }
    const clips = shots.map((s, n) => ({
      id: newId('clip'), mediaId: s.media.id, in: s.in, out: s.out, camera: cameras[n]!, ...(grades.get(s.media.id) ?? {}), transition: s.transition, volume: music ? MIX[style].clip : 1,
      censors: [...new Map(now.clips.filter((c) => c.mediaId === s.media.id).flatMap((c) => c.censors).map((c) => [c.id, c])).values()].slice(0, MAX_CENSOR),
    }));
    const add: OpInput[] = clips.map((clip) => ({ op: 'clip.add', clip }));
    const total = layoutClips(clips.map((c) => ({ ...c, speed: 1, speedCurve: [] }) as never)).at(-1)!.end;
    if (music) add.push({ op: 'audio.add', item: { kind: 'music', mediaId: music.id, name: music.name, start: 0, duration: total, volume: MIX[style].music, fadeIn: 0.2, fadeOut: Math.min(2.5, total / 4), loop: total > music.duration } });
    // Teks, suara, dan penanda lama menempel pada waktu yang sudah berubah, jadi ikut dilepas dalam satu langkah undo.
    const extras = now.overlays.length + now.audio.length + now.captions.items.length;
    const clear: OpInput[] = [
      ...now.overlays.map((o) => ({ op: 'overlay.remove' as const, id: o.id })), ...now.audio.map((o) => ({ op: 'audio.remove' as const, id: o.id })), ...now.clips.map((o) => ({ op: 'clip.remove' as const, id: o.id })),
      ...now.markers.map((o) => ({ op: 'marker.remove' as const, id: o.id })), ...(now.captions.items.length ? [{ op: 'captions.set' as const, items: [] }] : []),
    ];
    ctx.signal.throwIfAborted();
    editProject(id, [...clear, ...add], origin);
    const used = new Set(shots.map((s) => s.media.id)).size;
    const summary = [
      `${shots.length} potongan dari ${used} rekaman, total ${Math.round(total)} detik.`,
      music && (grid ? 'Pergantian gambar mengikuti ketukan musiknya.' : 'Ketukan musiknya tidak terbaca, jadi pergantian gambar memakai tempo tetap.'),
      total < duration - 2 && 'Lebih pendek dari yang diminta karena bahannya terbatas.',
      extras > 0 && 'Teks dan suara yang lama ikut dilepas; Ctrl Z mengembalikan semuanya.',
    ].filter(Boolean).join(' ');
    return { result: { summary, scenes: shots.map((s, n) => ({ clipId: clips[n]!.id, reason: reason(s) })) } };
  });
});
const reason = (s: Shot) => { const text = s.reasons.slice(0, 3).join(', ') || 'pemandangan sekitar'; return `${text[0]!.toUpperCase()}${text.slice(1)}`; };
