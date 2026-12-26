/**
 * Rekaman dari aplikasi. Browser mengirim potongan kecil selama merekam; tiap trek langsung ditulis ke berkasnya sendiri,
 * jadi yang sudah terekam aman walau tab ditutup atau komputer mati. Setelah selesai, potongan itu dibungkus ulang menjadi
 * MP4 biasa tanpa mengolah ulang gambarnya, lalu masuk ke media.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { newId } from '../../shared/ops.ts';
import { placeRecording, REC_LOOK, REC_TRACKS, type RecTrack, type Recording } from '../../shared/rekam.ts';
import { body, on, oneOf, readBody } from '../http.ts';
import { readCursor, watchCursor } from '../lib/cursor.ts';
import { UserError } from '../lib/errors.ts';
import { publish } from '../lib/events.ts';
import { ffmpeg, probe } from '../lib/ffmpeg.ts';
import { DIR, DISK_RESERVE, freeBytes, WORKSPACE } from '../lib/paths.ts';
import { countWrites } from '../lib/storage.ts';
import { addProject, editProject, findMedia, getProject } from '../lib/store.ts';
import { importFile } from '../media.ts';

/** Tidak ada kabar selama ini berarti tab atau browsernya mati. Selama dijeda pun halaman rekaman tetap memberi kabar. */
const SILENT = 20_000;
/** Potongan terbesar yang diterima sekali kirim. */
const CHUNK = 64e6;
const gb = (n: number) => `${(n / 1e9).toFixed(1).replace('.', ',')} GB`;

const At = z.number().min(0).max(1e6);
const Info = z.object({
  seconds: At, marks: z.array(z.object({ t: At })).max(5000), segments: z.array(z.tuple([z.number(), z.number().nullable()])).max(5000),
  name: z.string().trim().min(1).max(120), projectId: z.string().max(80).nullable(),
  ignore: z.array(z.number()).max(5000), look: z.object({ frame: z.boolean(), camera: z.enum(['bulat', 'kotak']), zoom: z.boolean() }),
}).partial();
const Start = Info.extend({
  parts: z.array(z.object({ track: z.enum(REC_TRACKS), width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), fps: z.number().positive().max(240).optional() })).min(1).max(REC_TRACKS.length),
  cursor: z.object({ label: z.string().max(200), width: z.number(), height: z.number() }).optional(),
});
function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new UserError(`Data rekaman tidak sah: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return r.data;
}

/** Yang hanya ada selama rekaman berjalan. */
interface Live { files: Map<RecTrack, { handle: FileHandle; size: number; synced: number }>; busy: Promise<unknown>; seen: number; cursor: (() => Promise<void>) | null; release: () => void }
const live = new Map<string, Live>(), all = new Map<string, Recording>();
let from = '';
const folder = () => join(WORKSPACE, 'recordings'), dir = (id: string) => join(folder(), id), raw = (id: string, t: RecTrack) => join(dir(id), `${t}.mkv`), cursorFile = (id: string) => join(dir(id), 'kursor.txt');

/** Daftar dibaca lagi bila tempat penyimpanannya berganti. */
function load(): Map<string, Recording> {
  if (from === WORKSPACE) return all;
  from = WORKSPACE;
  all.clear();
  for (const id of existsSync(folder()) ? readdirSync(folder()) : []) {
    try {
      const r = JSON.parse(readFileSync(join(dir(id), 'meta.json'), 'utf8')) as Recording;
      // Server mati di tengah jalan: potongannya masih utuh dan menunggu dipulihkan.
      if (r.status === 'merekam' || r.status === 'menyiapkan') r.status = 'terputus';
      all.set(id, r);
    } catch { /* bukan folder rekaman, atau rekaman yang belum sempat dimulai */ }
  }
  return all;
}
function save(r: Recording): Recording {
  mkdirSync(dir(r.id), { recursive: true });
  const file = join(dir(r.id), 'meta.json');
  writeFileSync(`${file}.tmp`, JSON.stringify(r));
  renameSync(`${file}.tmp`, file);
  publish('rekaman', r);
  return r;
}
export const listRecordings = () => [...load().values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
export function getRecording(id: string): Recording {
  const r = load().get(id);
  if (!r) throw new UserError('Rekaman tidak ditemukan', 404);
  return r;
}

function wake(id: string): Live {
  let l = live.get(id);
  if (!l) {
    l = { files: new Map(), busy: Promise.resolve(), seen: Date.now(), cursor: null, release: () => {} };
    live.set(id, l);
    // Selama merekam, tempat penyimpanan tidak boleh dipindahkan.
    void countWrites('PUT', '/api/rekam', () => new Promise<void>((r) => { l!.release = r; }));
  }
  l.seen = Date.now();
  return l;
}
/** Kerjakan berurutan per rekaman: potongan yang dikirim ulang tidak boleh berebut dengan yang pertama. */
function queue<T>(l: Live, work: () => Promise<T>): Promise<T> {
  const p = l.busy.then(work, work);
  l.busy = p.catch(() => {});
  return p;
}
async function rest(id: string): Promise<void> {
  const l = live.get(id);
  if (!l) return;
  live.delete(id);
  await Promise.all([l.cursor?.(), l.busy]);
  for (const f of l.files.values()) { await f.handle.sync().catch(() => {}); await f.handle.close(); }
  l.release();
}
const setBytes = (r: Recording) => { r.bytes = REC_TRACKS.reduce((n, t) => n + (statSync(raw(r.id, t), { throwIfNoEntry: false })?.size ?? 0), 0); };

setInterval(() => {
  for (const [id, l] of live) {
    const r = all.get(id);
    if (r?.status === 'merekam' && Date.now() - l.seen > SILENT) { r.status = 'terputus'; setBytes(r); save(r); void rest(id); }
  }
}, 5000).unref();

on('GET', '/api/rekam', () => ({ recordings: listRecordings(), freeBytes: freeBytes(), reserve: DISK_RESERVE }));
on('GET', '/api/rekam/:id', ({ p }) => getRecording(p[0]!));
on('POST', '/api/rekam', async ({ req }) => {
  const b = parse(Start, await body(req));
  if (freeBytes() < DISK_RESERVE + 1e9) throw new UserError(`Sisa ruang disk tinggal ${gb(freeBytes())}, terlalu sedikit untuk merekam. Kosongkan sebagian, atau pindahkan tempat penyimpanan ke drive lain.`, 507);
  const now = new Date(), r: Recording = {
    id: newId('rec'), name: b.name ?? `Rekaman ${now.toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, createdAt: now.toISOString(), status: 'merekam', seconds: 0, bytes: 0, progress: 0,
    parts: b.parts.map((x) => ({ track: x.track, ...(x.width && { width: x.width }), ...(x.height && { height: x.height }), ...(x.fps && { fps: x.fps }) })), marks: [], projectId: b.projectId ?? null, segments: b.segments ?? [], media: {}, clicks: [], look: b.look ?? REC_LOOK,
  };
  load().set(r.id, r);
  save(r);
  const l = wake(r.id);
  // Diblokir antivirus atau tidak didukung: rekamannya tetap jalan, hanya tanpa catatan klik.
  if (b.cursor) try { l.cursor = watchCursor(b.cursor, cursorFile(r.id)); } catch (e) { console.error('Pencatat klik tidak bisa dimulai:', (e as Error).message); }
  return r;
});

/** `at` = letak potongan ini di dalam berkasnya. Potongan yang terkirim dua kali dilewati, potongan yang hilang ditolak. */
on('PUT', '/api/rekam/:id/:track', async ({ req, p, q }) => {
  const r = getRecording(p[0]!), track = oneOf(p[1], REC_TRACKS, 'track'), at = Number(q.get('at')), data = await readBody(req, CHUNK);
  if (!Number.isSafeInteger(at) || at < 0) throw new UserError('at harus bilangan bulat');
  if (r.status !== 'merekam' && r.status !== 'terputus') throw new UserError('Rekaman ini sudah selesai', 409);
  if (freeBytes() - data.length < 1e9) throw new UserError('Ruang disk habis. Rekaman dihentikan; yang sudah terekam tetap tersimpan.', 507);
  const l = wake(r.id);
  return queue(l, async () => {
    let f = l.files.get(track);
    if (!f) {
      const file = raw(r.id, track), old = existsSync(file);
      f = { handle: await open(file, old ? 'r+' : 'w+'), size: old ? statSync(file).size : 0, synced: Date.now() };
      l.files.set(track, f);
    }
    if (at <= f.size) {
      const fresh = data.subarray(f.size - at);
      for (let done = 0; done < fresh.length;) done += (await f.handle.write(fresh, done, fresh.length - done, f.size + done)).bytesWritten;
      f.size += fresh.length;
      // Tanpa ini potongan terakhir bisa masih di memori saat listrik padam.
      if (Date.now() - f.synced > 5000) { await f.handle.datasync(); f.synced = Date.now(); }
    }
    if (r.status === 'terputus') { r.status = 'merekam'; save(r); }
    r.bytes = Math.max(r.bytes, [...l.files.values()].reduce((n, x) => n + x.size, 0));
    // Membungkus ulang butuh ruang sebesar rekamannya sekali lagi.
    return { size: f.size, gap: at > f.size, low: freeBytes() - r.bytes < DISK_RESERVE };
  });
});
/** Kabar berkala dari halaman rekaman: panjang, tanda, dan bagian yang dijeda. */
on('PATCH', '/api/rekam/:id', async ({ req, p }) => {
  const r = getRecording(p[0]!), b = parse(Info, await body(req));
  if (r.status === 'merekam' || r.status === 'terputus') Object.assign(r, b, { status: 'merekam' }), wake(r.id);
  else for (const k of ['name', 'look', 'projectId'] as const) if (b[k] !== undefined) Object.assign(r, { [k]: b[k] });
  return save(r);
});
/** Selesai merekam, atau memulihkan rekaman yang terputus. */
on('POST', '/api/rekam/:id/selesai', async ({ req, p }) => {
  const r = getRecording(p[0]!), b = parse(Info, await body(req));
  if (r.status === 'menyiapkan' || r.status === 'siap') return r;
  Object.assign(r, b, { status: 'menyiapkan', progress: 0 });
  delete r.error;
  save(r);
  void countWrites('PUT', '/api/rekam', () => finish(r));
  return r;
});
/** Taruh di akhir timeline sebuah proyek; tanpa projectId dibuatkan proyek baru. */
on('POST', '/api/rekam/:id/pasang', async ({ req, p }) => place(p[0]!, (await body(req)).projectId || null));
/** Dipindah ke folder trash, tidak dihapus. Media yang sudah jadi tidak ikut. */
on('DELETE', '/api/rekam/:id', async ({ p }) => {
  const r = getRecording(p[0]!);
  if (r.status === 'menyiapkan') throw new UserError('Rekaman ini masih disiapkan. Tunggu sampai selesai.', 409);
  await rest(r.id);
  renameSync(dir(r.id), join(DIR.trash, `rekaman-${r.id}-${Date.now()}`));
  load().delete(r.id);
  publish('rekaman-removed', { id: r.id });
  return { ok: true };
});

export function place(id: string, projectId: string | null): { projectId: string; clipId: string | null; start: number } {
  const r = getRecording(id);
  if (r.status !== 'siap') throw new UserError(r.status === 'terputus' ? 'Rekaman ini terputus. Pulihkan dulu.' : 'Rekaman ini belum siap', 409);
  if (!Object.values(r.media).some((x) => findMedia(x))) throw new UserError('Media rekaman ini sudah dihapus dari daftar media', 404);
  const project = projectId ? getProject(projectId).project : addProject(r.name).project, { ops, start, clipId } = placeRecording(project, r, findMedia, newId);
  editProject(project.id, ops);
  r.projectId = project.id;
  save(r);
  return { projectId: project.id, clipId, start };
}

// ---------- membungkus ulang ----------
const LABEL: Record<RecTrack, string> = { layar: 'Layar', kamera: 'Kamera', mik: 'Mikrofon', sistem: 'Suara komputer' };
/** Nama yang bisa dikenali di daftar media, mis. "Layar 26 Des 2026 14.03.mp4". */
function target(r: Recording, track: RecTrack, ext: string): string {
  const when = new Date(r.createdAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(/[<>:"/\\|?*,]/g, ''), base = `${LABEL[track]} ${when}`;
  let file = join(DIR.uploads, base + ext);
  for (let i = 2; existsSync(file); i++) file = join(DIR.uploads, `${base} (${i})${ext}`);
  return file;
}
const AAC = ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000'];
async function wrap(r: Recording, track: RecTrack, sound: RecTrack | undefined, seconds: number, progress: (v: number) => void): Promise<{ file: string; duration: number }> {
  const video = track === 'layar' || track === 'kamera', out = target(r, track, video ? '.mp4' : '.m4a'), part = out.replace(/(\.\w+)$/, '.part$1'), fps = Math.round(r.parts.find((x) => x.track === track)?.fps ?? 30);
  const codec = video ? (await probe(raw(r.id, track))).streams?.find((s: any) => s.codec_type === 'video')?.codec_name : '';
  try {
    await ffmpeg({
      args: [
        '-i', raw(r.id, track), ...(sound ? ['-i', raw(r.id, sound)] : []),
        // Waktu frame dikembalikan tepat ke kelipatan 1/fps, supaya lajunya terbaca tetap.
        // Pilihan time_base sengaja tidak dipakai: dengan itu arti TB berubah sejak FFmpeg 9, dan rekaman 4 detik menjadi 0,04 detik.
        ...(video ? ['-map', '0:v:0', '-c:v', 'copy', '-bsf:v', `setts=ts=round(TS*TB*${fps})/(${fps}*TB):duration=1/(${fps}*TB)`, ...(codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])] : ['-map', '0:a:0', ...AAC]),
        // Suara yang lebih pendek (rekaman terputus) diisi hening sampai akhir gambar; gambar tidak pernah dipotong.
        ...(sound ? ['-map', '1:a:0', ...AAC, '-af', 'apad', '-shortest'] : []), '-map_metadata', '-1', part,
      ],
      onProgress: (s) => progress(Math.min(1, s / Math.max(1, seconds))),
    });
    const duration = Number((await probe(part)).format?.duration) || 0;
    if (!(duration > 0)) throw new Error('hasilnya kosong');
    renameSync(part, out);
    return { file: out, duration };
  } catch (e) {
    if (existsSync(part)) unlinkSync(part); // setengah jadi, buatan kita sendiri; potongan aslinya masih ada
    throw e;
  }
}
/** Trek yang benar-benar berisi. Kepala berkasnya saja tidak sampai 1 KB. */
const filled = (r: Recording, t: RecTrack) => (statSync(raw(r.id, t), { throwIfNoEntry: false })?.size ?? 0) > 1000;

async function finish(r: Recording): Promise<void> {
  try {
    await rest(r.id);
    setBytes(r);
    const have = REC_TRACKS.filter((t) => filled(r, t)), main = have.find((t) => t === 'layar' || t === 'kamera');
    if (!have.length) throw new UserError('Belum ada yang sempat terekam.');
    if (freeBytes() < r.bytes + 1e9) throw new UserError(`Ruang disk kurang untuk menyiapkan rekaman ini: butuh ${gb(r.bytes + 1e9)}, tersisa ${gb(freeBytes())}. Rekamannya aman; kosongkan ruang lalu coba lagi.`, 507);
    // Mikrofon menjadi suara video utamanya, supaya potong jeda dan teks otomatis langsung bisa dipakai.
    const voice = main && (have.includes('mik') ? 'mik' : have.includes('sistem') ? 'sistem' : undefined), jobs = have.filter((t) => t !== voice);
    const toRec = (ms: number) => { let at = 0; for (const [a, b] of r.segments) { if (ms < a) return null; if (b === null || ms < b) return (at + ms - a) / 1000; at += b - a; } return null; };
    if (r.look.zoom && !(statSync(cursorFile(r.id), { throwIfNoEntry: false })?.size)) r.noClicks = true;
    else if (existsSync(cursorFile(r.id))) r.clicks = await readCursor(cursorFile(r.id), toRec, r.ignore);
    let shown = Date.now(), whole = true;
    for (const [i, t] of jobs.entries()) {
      // Percobaan sebelumnya mungkin sudah menyelesaikan sebagian.
      // Lengkap atau tidaknya hasil itu tidak tercatat, jadi potongan mentahnya disimpan saja.
      if (findMedia(r.media[t] ?? '')) { whole = false; continue; }
      const { file, duration } = await wrap(r, t, t === main ? voice : undefined, r.seconds, (v) => {
        r.progress = (i + v) / jobs.length;
        if (Date.now() - shown > 500) { shown = Date.now(); publish('rekaman', r); }
      });
      if (duration < r.seconds - 3) whole = false;
      if (t === main || !main) r.seconds = Math.max(main ? 0 : r.seconds, Math.round(duration * 1000) / 1000);
      r.media[t] = (await importFile(file, { is360: false })).id;
    }
    // Potongan mentah baru dibuang setelah hasilnya terbukti lengkap.
    if (whole) for (const t of have) unlinkSync(raw(r.id, t));
    // Catatan kursor hanya dipakai untuk mencari klik; letak kursor selebihnya tidak perlu disimpan.
    if (existsSync(cursorFile(r.id))) unlinkSync(cursorFile(r.id));
    Object.assign(r, { status: 'siap', progress: 1 });
  } catch (e) {
    if (!(e instanceof UserError)) console.error(`Rekaman ${r.id} gagal disiapkan:`, e);
    Object.assign(r, { status: 'gagal', error: e instanceof UserError ? e.message : 'Rekaman gagal disiapkan. Potongan aslinya masih tersimpan; coba lagi.' });
  }
  save(r);
}

// ---------- naskah teleprompter ----------
export interface Script { id: string; name: string; text: string; updatedAt: string }
const scriptFile = () => join(WORKSPACE, 'scripts.json');
export const scripts = (): Script[] => (existsSync(scriptFile()) ? (JSON.parse(readFileSync(scriptFile(), 'utf8')) as Script[]) : []);
const writeScripts = (list: Script[]) => { writeFileSync(`${scriptFile()}.tmp`, JSON.stringify(list, null, 1)); renameSync(`${scriptFile()}.tmp`, scriptFile()); publish('naskah', { count: list.length }); };
export function saveScript(id: string | null, input: unknown): Script {
  const b = parse(z.object({ name: z.string().trim().min(1).max(120).optional(), text: z.string().max(200_000).optional() }), input), list = scripts(), old = list.find((s) => s.id === id);
  if (id && !old) throw new UserError('Naskah tidak ditemukan', 404);
  const s: Script = { id: old?.id ?? newId('naskah'), name: b.name ?? old?.name ?? 'Naskah', text: b.text ?? old?.text ?? '', updatedAt: new Date().toISOString() };
  writeScripts([s, ...list.filter((x) => x !== old)]);
  return s;
}
on('GET', '/api/naskah', () => scripts());
on('POST', '/api/naskah', async ({ req }) => saveScript(null, await body(req)));
on('PUT', '/api/naskah/:id', async ({ req, p }) => saveScript(p[0]!, await body(req)));
on('DELETE', '/api/naskah/:id', ({ p }) => {
  const list = scripts(), s = list.find((x) => x.id === p[0]);
  if (!s) throw new UserError('Naskah tidak ditemukan', 404);
  writeFileSync(join(DIR.trash, `naskah-${s.id}-${Date.now()}.json`), JSON.stringify(s, null, 1));
  writeScripts(list.filter((x) => x !== s));
  return { ok: true };
});
