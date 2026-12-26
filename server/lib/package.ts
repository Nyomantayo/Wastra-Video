/**
 * Paket proyek: satu file .zip berisi proyek dan rekaman yang dipakainya, untuk cadangan atau pindah komputer.
 * Rekaman asli hanya dibaca. Bila diminta, rekaman biasa dipendekkan ke bagian yang dipakai tanpa encode ulang.
 */
import { existsSync, mkdirSync, statfsSync, statSync } from 'node:fs';
import { readdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { z } from 'zod';
import { LOGS, type Job, type LogKind, type Media, type Project } from '../../shared/project.ts';
import { fontsOf, lutsOf, mattesOf, renameMedia, shiftSource, usedRange } from '../../shared/pack.ts';
import { mediaIds } from '../../shared/replace.ts';
import { emptySlots, SLOT_MEDIA } from '../../shared/slot.ts';
import { ensureSlotMedia } from './contoh.ts';
import { matteFile } from './mediadata.ts';
import { importFile, SUPPORTED } from '../media.ts';
import { freeName, slug, stamp } from '../render.ts';
import { UserError } from './errors.ts';
import { ffmpeg, FFPROBE, probe } from './ffmpeg.ts';
import { allFonts, fontFile, saveFont, useFont } from './fonts.ts';
import { enqueue } from './jobs.ts';
import { listLuts, lutPath, saveLut } from './luts.ts';
import { DIR, DISK_RESERVE } from './paths.ts';
import { findMedia, getMedia, getProject, insertProject, readProject, saveMedia } from './store.ts';
import { ZipReader, ZipWriter, type Entry } from './zip.ts';
import { spawn } from 'node:child_process';

/** Rekaman tambahan di kedua ujung bagian yang dipakai, supaya potongannya masih bisa digeser. */
export const MARGIN = 3;
const KEEP = ['name', 'is360', 'camera', 'log', 'wide', 'transcript', 'folder', 'favorite'] as const;
const Info = z.object({
  name: z.string().min(1).max(300), is360: z.boolean(), camera: z.string().max(200), log: z.enum(Object.keys(LOGS) as [LogKind, ...LogKind[]]), wide: z.boolean(), transcript: z.string().max(20_000), folder: z.string().max(80), favorite: z.boolean(),
  mark: z.object({ from: z.number().min(0), to: z.number().min(0) }),
}).partial();
interface PackedMedia { id: string; file: string; size: number; whole: boolean; info: z.infer<typeof Info> }
interface Manifest { format: 'wastra-paket'; version: 1; createdAt: string; project: Project; /** bagian proyek yang rusak dan tidak ikut dibuka */ lost?: string[]; media: PackedMedia[]; fonts: { file: string }[]; luts: { name: string; file: string }[]; /** topeng penghapus latar: untuk ekspor dan untuk preview */ mattes?: { mediaId: string; name: string; file: string; look: string }[] }
const MANIFEST = 'proyek.json';

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
function room(folder: string, bytes: number, reserve: number): void {
  const s = statfsSync(folder), free = s.bavail * s.bsize;
  if (free - bytes < reserve) throw new UserError(`Ruang di ${folder} tidak cukup: butuh sekitar ${gb(bytes)}, tersisa ${gb(free)}. Pilih tempat lain, atau pakai pilihan "Hanya bagian yang dipakai".`, 507);
}
const friendly = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') return new UserError('Ruang disk habis di tengah jalan. Kosongkan sedikit ruang atau pilih tempat lain, lalu ulangi.', 507);
  if (code === 'EFBIG' || code === 'EINVAL') return new UserError('Drive tujuan tidak bisa menyimpan file sebesar ini (biasanya flashdisk berformat FAT32, paling besar 4 GB). Pilih drive lain.');
  return e;
};

// ---------- memendekkan rekaman ----------
/** Keyframe terakhir sebelum detik `t`, menurut jam filenya sendiri. */
function keyBefore(path: string, t: number): Promise<number | null> {
  return new Promise((resolve) => {
    const p = spawn(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-skip_frame', 'nokey', '-show_entries', 'frame=best_effort_timestamp_time', '-read_intervals', `${Math.max(0, t - 30)}%${t + 0.001}`, '-of', 'csv=p=0', path], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => resolve(null));
    p.on('close', () => resolve(out.split(/\s+/).map((x) => parseFloat(x)).filter((x) => Number.isFinite(x) && x <= t + 0.001).at(-1) ?? null));
  });
}
const tiny = async (path: string, t: number) => { const chunks: Buffer[] = []; await ffmpeg({ args: ['-ss', Math.max(0, t).toFixed(6), '-i', path, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=64:36:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1'], onStdout: (c) => chunks.push(c) }); return Buffer.concat(chunks); };
export interface Trimmed { file: string; /** detik yang hilang di depan */ by: number; duration: number }
/**
 * Potong rekaman di keyframe tanpa encode ulang. null = lebih baik disalin utuh: tidak banyak yang terbuang, atau gambarnya tidak terbukti
 * sama persis sesudah digeser (jam sebagian rekaman HP tidak teratur).
 */
export async function trim(m: Media, use: { from: number; to: number }, out: string, signal?: AbortSignal): Promise<Trimmed | null> {
  const from = Math.max(0, use.from - MARGIN), to = Math.min(m.duration, use.to + MARGIN);
  if (m.kind === 'image' || m.is360 || m.hasMotion || m.duration <= 0 || (to - from) / m.duration > 0.75) return null;
  if (m.kind === 'audio') {
    // Suara tidak punya keyframe; yang tidak dikompres dan MP3 bisa dipotong kapan saja, tetapi letaknya bisa meleset beberapa milidetik, jadi hanya WAV.
    if (extname(m.path).toLowerCase() !== '.wav') return null;
    await ffmpeg({ signal, args: ['-ss', from.toFixed(6), '-i', m.path, '-t', (to - from).toFixed(6), '-map', '0:a:0', '-c', 'copy', out] });
    return { file: out, by: from, duration: to - from };
  }
  const key = from > 0.5 ? await keyBefore(m.path, from) : 0;
  if (key === null) return null;
  // Paket suara yang mulai sebelum keyframe dibuang, supaya gambarnya tetap mulai tepat di 0. Kalau tidak, seluruh frame bergeser sepersekian frame dan
  // titik masuk yang jatuh di antara dua frame bisa memilih frame sebelahnya.
  await ffmpeg({ signal, args: [...(key > 0 ? ['-ss', (key + 0.0001).toFixed(6)] : []), '-i', m.path, '-t', (to - key).toFixed(6), '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-copypriorss:a', '0', '-map_metadata', '0', '-avoid_negative_ts', 'make_zero', out] });
  const info = await probe(out), first = (Number(info.streams.find((s: any) => s.codec_type === 'video')?.start_time) || 0) - (Number(info.format.start_time) || 0), // rekaman ber-B-frame tidak mulai dari 0, dan FFmpeg menghitung waktu dari awal filenya
     by = key - (first < 0.0005 ? 0 : first);
  for (const t of [use.from + 0.05, (use.from + use.to) / 2, use.to - 0.15].filter((x) => x > 0)) {
    const [a, b] = await Promise.all([tiny(m.path, t), tiny(out, t - by)]);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - (b[i] ?? 0));
    if (!a.length || a.length !== b.length || diff / a.length > 0.75) { await rm(out, { force: true }); return null; }
  }
  return { file: out, by, duration: Number(info.format.duration) || to - by };
}

// ---------- mengemas ----------
const safe = (name: string) => name.normalize('NFC').replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(-80).trim() || 'file';
/** Gambar pengganti bagian kosong milik aplikasi: tidak dikemas, dibuat ulang di tempat paketnya dibuka. */
const packed = (p: Project) => mediaIds(p).filter((m) => m !== SLOT_MEDIA);
export interface PackPlan { bytes: number; files: number; missing: string[]; /** rekaman 360 dan bergyro selalu utuh, jadi tidak ikut mengecil */ whole: number }
/** Perkiraan ukuran paket, tanpa membuat apa pun. */
export function planPackage(id: string, onlyUsed: boolean): PackPlan {
  const { project } = getProject(id), list = packed(project).map(findMedia).filter((m): m is Media => !!m);
  let bytes = 0, whole = 0;
  for (const m of list) {
    if (!existsSync(m.path)) continue;
    const size = statSync(m.path).size, use = usedRange(project, m.id), part = use && m.duration > 0 ? (Math.min(m.duration, use.to + MARGIN) - Math.max(0, use.from - MARGIN)) / m.duration : 1;
    if (onlyUsed && part <= 0.75 && !m.is360 && !m.hasMotion && m.kind === 'video') bytes += size * part; else { bytes += size; if (onlyUsed && part <= 0.75) whole++; }
  }
  for (const x of mattesOf(project)) for (const look of [false, true]) bytes += statSync(matteFile(x.mediaId, x.name, look), { throwIfNoEntry: false })?.size ?? 0;
  return { bytes: Math.round(bytes), files: list.length, missing: list.filter((m) => !existsSync(m.path)).map((m) => m.name), whole };
}
export function packProject(id: string, o: { onlyUsed: boolean; folder?: string }): Job {
  const { project } = getProject(id), plan = planPackage(id, o.onlyUsed), folder = o.folder ?? DIR.exports;
  if (!project.clips.length && !project.overlays.length && !project.audio.length) throw new UserError('Proyeknya masih kosong, belum ada yang perlu dikemas.');
  if (plan.missing.length) throw new UserError(`${plan.missing.length} rekaman tidak ditemukan: ${plan.missing.slice(0, 5).join(', ')}. Buka panel Media, tekan "Cari filenya", lalu kemas lagi.`, 409);
  if (!existsSync(folder)) throw new UserError(`Folder ${folder} tidak ditemukan. Pilih folder lain.`);
  room(folder, plan.bytes * (o.onlyUsed ? 1.15 : 1.01) + 50e6, folder === DIR.exports ? DISK_RESERVE : 100e6);
  return enqueue('analyze', `Mengemas ${project.name}`, { projectId: id }, async ({ signal, progress }) => {
    const out = join(folder, freeName(folder, `${slug(project.name)}_paket_${stamp()}`, 'zip')), part = `${out}.part`, work = join(DIR.render, `${id}.paket`);
    const media: PackedMedia[] = [], fonts: Manifest['fonts'] = [], luts: Manifest['luts'] = [], list = packed(project).map(getMedia);
    let next = structuredClone(project), done = 0;
    mkdirSync(work, { recursive: true });
    const zip = await ZipWriter.create(part), step = (n: number) => { done += n; progress(0.99 * Math.min(1, done / Math.max(1, plan.bytes)), 'Menyalin rekaman'); };
    try {
      for (const [i, m] of list.entries()) {
        signal.throwIfAborted();
        const use = o.onlyUsed ? usedRange(project, m.id) : null, ext = extname(m.path).toLowerCase(), cut = use && await trim(m, use, join(work, `${m.id}${ext}`), signal);
        if (cut) next = shiftSource(next, { id: m.id, duration: cut.duration }, cut.by);
        const from = cut?.file ?? m.path, file = `media/${String(i + 1).padStart(2, '0')} ${safe(basename(m.path, extname(m.path)))}${ext}`, mark = m.mark && (!cut || (m.mark.from >= cut.by && m.mark.to <= cut.by + cut.duration)) ? { from: m.mark.from - (cut?.by ?? 0), to: m.mark.to - (cut?.by ?? 0) } : undefined;
        media.push({ id: m.id, file, size: statSync(from).size, whole: !cut, info: { ...Object.fromEntries(KEEP.filter((k) => m[k] !== undefined).map((k) => [k, m[k]])), ...(mark && { mark }) } });
        await zip.add(file, { path: from }, { signal, onBytes: step });
        if (cut) await rm(cut.file, { force: true });
      }
      const mine = new Set(allFonts().filter((f) => f.source === 'mine').map((f) => f.name));
      for (const name of fontsOf(next)) if (mine.has(name)) for (const face of facesOf(name)) { const path = fontFile(face), file = `font/${safe(basename(path))}`; if (!fonts.some((f) => f.file === file)) { fonts.push({ file }); await zip.add(file, { path }); } }
      const known = new Set(listLuts().map((x) => x.toLowerCase()));
      for (const name of lutsOf(next)) if (known.has(name.toLowerCase())) { const path = lutPath(name), file = `lut/${safe(basename(path))}`; luts.push({ name, file }); await zip.add(file, { path }); }
      const mattes: NonNullable<Manifest['mattes']> = [];
      for (const x of mattesOf(next)) {
        const [mask, look] = [false, true].map((v) => matteFile(x.mediaId, x.name, v)) as [string, string], at = `matte/${x.mediaId}-${x.name}`;
        if (!existsSync(mask) || !existsSync(look)) continue;
        mattes.push({ ...x, file: `${at}.mp4`, look: `${at}.lihat.mp4` });
        await zip.add(`${at}.mp4`, { path: mask }, { signal, onBytes: step }); await zip.add(`${at}.lihat.mp4`, { path: look }, { signal, onBytes: step });
      }
      const manifest: Manifest = { format: 'wastra-paket', version: 1, createdAt: new Date().toISOString(), project: next, media, fonts, luts, mattes };
      await zip.add(MANIFEST, Buffer.from(JSON.stringify(manifest)));
      await zip.close();
      await rename(part, out);
    } catch (e) { await zip.abandon(); await rm(part, { force: true }); throw friendly(e); } finally { await rm(work, { recursive: true, force: true }); }
    const size = statSync(out).size, file = basename(out);
    return { output: { file, path: out, url: folder === DIR.exports ? `/api/exports/${encodeURIComponent(file)}` : '', size }, result: { package: true, files: media.length, trimmed: media.filter((m) => !m.whole).length } };
  });
}
const facesOf = (name: string) => allFonts().find((x) => x.name === name)?.faces.map((x) => x.face) ?? [];

// ---------- membuka paket ----------
interface Box { names: string[]; size: (name: string) => number; text: (name: string) => Promise<Buffer>; save: (name: string, to: string, o: { signal: AbortSignal; onBytes: (n: number) => void }) => Promise<void>; close: () => Promise<void> }
/** Paket yang sudah diekstrak ke folder juga diterima. */
async function openBox(path: string): Promise<Box> {
  if (!existsSync(path)) throw new UserError(`Tidak ada file di ${path}`, 404);
  if (statSync(path).isDirectory() || basename(path) === MANIFEST) {
    const root = statSync(path).isDirectory() ? path : dirname(path), names: string[] = [];
    for (const d of ['', 'media', 'font', 'lut', 'matte']) if (existsSync(join(root, d))) for (const f of await readdir(join(root, d), { withFileTypes: true })) if (f.isFile()) names.push(d ? `${d}/${f.name}` : f.name);
    return { names, size: (n) => statSync(join(root, n)).size, text: (n) => readFile(join(root, n)), save: async (n, to, o) => { const { copyFile } = await import('node:fs/promises'); o.signal.throwIfAborted(); await copyFile(join(root, n), to); o.onBytes(statSync(to).size); }, close: async () => {} };
  }
  const zip = await ZipReader.open(path), find = (n: string): Entry => { const e = zip.entries.find((x) => x.name === n); if (!e) throw new UserError(`Paket ini tidak lengkap: ${n} tidak ada di dalamnya. Salin ulang filenya.`); return e; };
  return { names: zip.entries.map((e) => e.name), size: (n) => find(n).size, text: (n) => zip.read(find(n)), save: (n, to, o) => zip.extract(find(n), to, o), close: () => zip.close() };
}
/** Isi paket datang dari luar, jadi hanya alamat yang memang dibuat pengemas ini yang diterima. */
const LISTED = /^(media|font|lut|matte)\/[^/\\:*?"<>|]{1,140}$/;
const BROKEN = 'Isi paket ini rusak. Salin ulang filenya, lalu coba lagi.';
/** Isi yang bentuknya tidak dikenal (daftar kosong, proyek hilang) menggagalkan pembacaan di mana saja; pemakai cukup tahu paketnya rusak. */
const readManifest = (box: Box) => checkManifest(box).catch((e) => { throw e instanceof UserError ? e : new UserError(BROKEN); });
async function checkManifest(box: Box): Promise<Manifest> {
  if (!box.names.includes(MANIFEST)) throw new UserError('File ini bukan paket Wastra Video. Pilih file berakhiran _paket_….zip yang dibuat dari menu Kemas proyek.');
  const raw = JSON.parse((await box.text(MANIFEST)).toString('utf8')) as Manifest;
  if (raw.format !== 'wastra-paket' || !Array.isArray(raw.media)) throw new UserError('File ini bukan paket Wastra Video.');
  if (raw.version !== 1) throw new UserError('Paket ini dibuat oleh Wastra Video yang lebih baru. Perbarui dulu aplikasinya.');
  const files = [...raw.media, ...(raw.fonts ?? []), ...(raw.luts ?? []), ...(raw.mattes ?? []), ...(raw.mattes ?? []).map((x) => ({ file: x.look }))].map((x) => x.file);
  if (files.some((f) => typeof f !== 'string' || !LISTED.test(f) || /(^|\/)\.+$/.test(f)) || raw.media.some((m) => typeof m.id !== 'string' || !SUPPORTED.includes(extname(m.file).toLowerCase()))) throw new UserError('Isi paket ini tidak wajar, jadi tidak dibuka.');
  if ((raw.mattes ?? []).some((x) => !/^[a-z0-9]{8,40}$/.test(x.name) || !raw.media.some((m) => m.id === x.mediaId))) throw new UserError('Isi paket ini tidak wajar, jadi tidak dibuka.');
  return { ...raw, media: raw.media.map((m) => ({ ...m, info: Info.safeParse(m.info).data ?? {} })), ...readProject(raw.project) };
}
export async function unpackProject(path: string): Promise<Job> {
  const first = await openBox(path);
  try {
    const box = first, m = await readManifest(box);
    // Di komputer yang sama rekamannya masih ada: dipakai langsung, tidak digandakan.
    const have = (x: PackedMedia) => { const old = x.whole ? findMedia(x.id) : undefined; return !!old && old.status === 'ready' && old.size === x.size && existsSync(old.path); };
    const need = m.media.filter((x) => !have(x)), bytes = need.reduce((n, x) => n + box.size(x.file), 0);
    room(DIR.uploads, bytes, DISK_RESERVE);
    return enqueue('analyze', `Membuka paket ${m.project.name}`, {}, async ({ signal, progress }) => {
      const ids = new Map<string, string>(), folder = join(DIR.uploads, `${slug(m.project.name)}-${stamp()}`);
      let done = 0;
      const box = await openBox(path);
      try {
        if (need.length) mkdirSync(folder, { recursive: true });
        for (const f of m.fonts ?? []) try { saveFont(basename(f.file), await box.text(f.file)); } catch { /* huruf yang rusak diganti huruf bawaan */ }
        const luts = new Map<string, string>();
        for (const l of m.luts ?? []) try { luts.set(l.name, saveLut(basename(l.file), await box.text(l.file))); } catch { /* idem */ }
        for (const [i, x] of need.entries()) {
          const to = join(folder, basename(x.file));
          await box.save(x.file, to, { signal, onBytes: (n) => { done += n; progress(0.5 * Math.min(1, done / Math.max(1, bytes)), `Menyalin rekaman ${i + 1} dari ${need.length}`); } });
        }
        for (const [i, x] of need.entries()) {
          signal.throwIfAborted();
          const at = (v: number) => progress(0.5 + (0.48 * (i + v)) / need.length, `Menyiapkan rekaman ${i + 1} dari ${need.length}`), to = join(folder, basename(x.file));
          at(0);
          const { mark, ...info } = x.info ?? {}, timer = setInterval(() => at(findMedia(ids.get(x.id) ?? '')?.progress ?? 0), 500);
          try {
            const media = await importFile(to, { name: info.name, ...(info.is360 !== undefined && { is360: info.is360 }), ...(info.transcript && { transcript: info.transcript }), wait: true });
            ids.set(x.id, media.id);
            saveMedia(Object.assign(getMedia(media.id), Object.fromEntries(KEEP.filter((k) => info[k] !== undefined).map((k) => [k, info[k]])), mark && { mark }));
          } finally { clearInterval(timer); }
        }
        // Yang gagal disalin bisa dibuat lagi dengan "Proses ulang", jadi tidak membatalkan pembukaan paketnya.
        for (const x of m.mattes ?? []) for (const [from, look] of [[x.file, false], [x.look, true]] as const) { const to = matteFile(ids.get(x.mediaId) ?? x.mediaId, x.name, look); if (!existsSync(to)) try { await box.save(from, to, { signal, onBytes: () => {} }); } catch { signal.throwIfAborted(); await rm(to, { force: true }); } }
        let project = renameMedia(m.project, ids);
        for (const [old, now] of luts) if (old !== now) project = JSON.parse(JSON.stringify(project), (k, v) => (k === 'lut' && v?.name === old ? { ...v, name: now } : v)) as Project;
        // Huruf yang hanya terpasang di komputer asal tidak ikut dikemas.
        const gone = fontsOf(project).filter((f) => !useFont(f));
        if (gone.length) project = JSON.parse(JSON.stringify(project), (k, v) => (k === 'font' && gone.includes(v) ? 'Poppins' : v)) as Project;
        if (emptySlots(project).length) ensureSlotMedia();
        const made = insertProject(project, m.project.name).project;
        return { projectId: made.id, result: { package: true, projectId: made.id, name: made.name, fonts: gone, lost: m.lost?.length ?? 0 } };
      } catch (e) {
        // Yang dihapus hanya salinan yang baru saja dibuat di folder ini, dan hanya bila belum tercatat sebagai media.
        if (!ids.size) await rm(folder, { recursive: true, force: true });
        throw friendly(e);
      } finally { await box.close(); }
    });
  } finally { await first.close(); }
}
