/**
 * Ekspor proyek. Gambarnya dirender per potongan langsung dengan encoder tujuannya lalu disambung apa adanya; hanya yang butuh ukuran file tertentu
 * dan gambar bergerak (GIF, WebP) yang diolah sekali lagi dari potongan mutu tinggi, karena keduanya harus melihat seluruh video dulu.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { budget, kindOf, LOOP_LIMIT, OUTPUTS, partsOf, sized, SPLITS, type Budget, type Check, type Estimate, type ExportOptions, type OutputFormat, type Preview } from '../shared/deliver.ts';
import { mediaOf, type Job, type Project } from '../shared/project.ts';
import { isEmptySlot, withoutEmpty } from '../shared/slot.ts';
import { clipsAt, layoutClips, projectDuration } from '../shared/timeline.ts';
import { onAir, videoHidden } from '../shared/tracks.ts';
import { assertFiles, even, exportInfo, freeName, kept, partOf, pieceFile, pieces, projectFrame, readyMedia, renderPieces, requireDisk, slug, stamp, type Piece, type Target } from './render.ts';
import { renderAudio } from './lib/audio.ts';
import { codecs, pieceArgs, soundArgs } from './lib/codecs.ts';
import { UserError } from './lib/errors.ts';
import { ffmpeg, probe } from './lib/ffmpeg.ts';
import type { Quality } from './lib/gpu.ts';
import { exactFps } from './lib/graph.ts';
import { enqueue, listJobs } from './lib/jobs.ts';
import { techOf } from './lib/mediadata.ts';
import { DIR } from './lib/paths.ts';
import { analyzeShake, unreadShake } from './lib/shake.ts';
import { markSpherical } from './lib/spherical.ts';
import { findMedia, getMedia, getProject } from './lib/store.ts';
import { audioTracksOf } from './media.ts';

type ProjectFps = Project['canvas']['fps'];
const BPP: Record<Quality, number> = { high: 0.24, medium: 0.12, small: 0.06 }, WEIGHT: Partial<Record<OutputFormat, number>> = { hevc: 0.6, av1: 0.45, master: 3, prores: 9 };
const seconds = (v: number) => `${v.toFixed(1).replace('.', ',')} detik`;
interface Slice { name: string | null; first: number; last: number }
interface Plan { project: Project; t: Target; fps: number; all: ReturnType<typeof pieces>; slices: Slice[]; format: OutputFormat; quality: Quality; encode: string[]; ext: 'mp4' | 'mov'; budget: Budget | null; bytes: number | null; whole: boolean; /** bagian kosong dari template yang dilewati */ skipped: string[] }

/** Periksa pilihannya dan terjemahkan ke pengaturan render. Melempar pesan yang bisa ditindaklanjuti. */
async function plan(id: string, o: ExportOptions): Promise<Plan> {
  const seen = getProject(id).project, { project: filled, skipped, at } = withoutEmpty(seen, findMedia), project = onAir(structuredClone(filled)), kind = kindOf(o.format), mode = o.mode ?? project.output;
  if (!project.clips.length) throw new UserError(skipped.length ? 'Semua bagian masih kosong. Isi minimal satu bagian dengan rekaman dulu, lalu ekspor lagi.' : 'Proyek belum punya klip. Tambahkan minimal satu klip ke timeline.');
  assertFiles(project);
  for (const c of project.clips) { readyMedia(c.mediaId); if (c.audioFrom) readyMedia(c.audioFrom.mediaId); }
  for (const a of [...project.audio, ...project.overlays.flatMap((x) => { const mediaId = mediaOf(x); return mediaId ? [{ mediaId }] : []; })]) readyMedia(a.mediaId);
  if (mode === '360' && !project.clips.some((c) => getMedia(c.mediaId).is360)) throw new UserError('Mode 360 butuh minimal satu klip 360.');
  if (mode === '360' && kind === 'loop') throw new UserError('GIF dan WebP hanya untuk video biasa. Ganti jenis videonya dulu.');
  const has = await codecs();
  if (o.format === 'av1' && !has.av1) throw new UserError('Komputer ini belum bisa membuat AV1. Pilih H.265, ukurannya hampir sama kecil.');
  if (o.format === 'hevc' && !has.hevc) throw new UserError('Komputer ini belum bisa membuat H.265. Pilih MP4 (H.264).');

  const full = projectDuration(project), asked = o.range === 'marked' ? seen.range : o.range, range = asked && skipped.length ? { from: at(asked.from), to: at(asked.to) } : asked;
  if (o.range === 'marked' && !seen.range) throw new UserError('Proyek ini belum punya titik masuk dan keluar. Tandai dulu di penggaris timeline (tombol I dan O).');
  if (range && range.to <= range.from) throw new UserError('Akhir bagian harus sesudah awalnya.');
  const span = (range ? Math.min(full, range.to) : full) - (range?.from ?? 0);
  if (kind === 'loop' && span > LOOP_LIMIT + 0.05) throw new UserError(`${OUTPUTS[o.format].label} paling panjang ${LOOP_LIMIT} detik supaya filenya masuk akal. Tandai bagian pendek di timeline (tombol I dan O), lalu pilih "Hanya yang ditandai".`);

  let fps = o.fps ?? (kind === 'loop' ? 15 : project.canvas.fps), short = o.size ?? (kind === 'loop' ? 480 : undefined), share: Budget | null = null;
  if (o.targetBytes) {
    if (o.format !== 'mp4') throw new UserError('Batas ukuran file hanya untuk MP4 (H.264), supaya bisa diputar di semua HP.');
    if (o.split) throw new UserError('Batas ukuran file tidak bisa dipakai bersama ekspor per bagian.');
    fps = Math.min(fps, 30);
    share = budget(o.targetBytes, span, project.canvas, fps, Math.min(short ?? Infinity, Math.min(project.canvas.width, project.canvas.height)));
    if (!share.ok) throw new UserError(`Video ${seconds(span)} tidak muat di ${Math.round(o.targetBytes / 1e6)} MB tanpa menjadi sangat buram. Paling panjang sekitar ${seconds(share.longest)}. Pilih batas yang lebih besar, atau ekspor sebagian saja.`);
    short = share.short;
  }
  project.canvas.fps = fps as ProjectFps;
  const { width: W, height: H } = project.canvas, k = o.scale ?? 1, flat = short ? sized(W, H, short) : { width: even(W * k), height: even(H * k) };
  const t: Target = mode === '360' ? { width: o.width ?? 3840, height: (o.width ?? 3840) / 2, mode: '360' } : { ...flat, mode: 'flat' };
  if ((o.depth === 10 && kind === 'video' && o.format !== 'master') || o.format === 'prores') t.deep = true;
  if (Math.max(t.width, t.height) > 8192) throw new UserError('Resolusi hasil melebihi 8192 piksel; pilih ukuran yang lebih kecil.');

  const all = pieces(project), rate = exactFps(fps), frame = (s: number) => Math.max(0, Math.min(all.frames, Math.round(s * rate)));
  const first = range ? frame(range.from) : 0, last = range ? frame(range.to) : all.frames;
  if (last <= first) throw new UserError(`Bagian yang dipilih kosong. Videonya sepanjang ${seconds(all.frames / rate)}; pilih titik masuk dan keluar di dalamnya.`);
  let slices: Slice[] = [{ name: null, first, last }];
  if (o.split) {
    slices = partsOf(project, o.split).map((x) => ({ name: x.name, first: Math.max(first, frame(x.from)), last: Math.min(last, frame(x.to)) })).filter((x) => x.last > x.first);
    if (!slices.length) throw new UserError(o.split === 'clips' ? 'Tidak ada klip di bagian itu.' : `Belum ada ${o.split === 'chapters' ? 'penanda bab' : 'penanda'} di timeline. Tekan M di awal tiap bagian dan beri nama, atau pilih ${SPLITS.clips.toLowerCase()}.`);
  }
  const quality: Quality = o.targetBytes ? 'high' : o.quality, encode = kind === 'video' || kind === 'loop' ? [...await pieceArgs(kind === 'loop' ? 'master' : o.format, t.width, t.height, quality, rate, !!t.deep), '-an', '-video_track_timescale', '90000'] : [];
  const bytes = kind === 'video' ? o.targetBytes ?? (t.width * t.height * BPP[quality] * (WEIGHT[o.format] ?? 1) * slices.reduce((n, s) => n + s.last - s.first, 0)) / 8 : null;
  return { project, t, fps: rate, all, slices, format: o.format, quality, encode, ext: o.format === 'prores' ? 'mov' : 'mp4', budget: share, bytes, whole: !first && last === all.frames, skipped: skipped.map((c) => c.name) };
}
const listOf = (p: Plan, s: Slice) => (!s.first && s.last === p.all.frames ? p.all.list : partOf(p.all.list, s.first, s.last));

const concatFile = (name: string, files: readonly string[]) => { const f = join(DIR.render, name); writeFileSync(f, files.map((x) => `file '${x.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n')); return ['-f', 'concat', '-safe', '0', '-i', f]; };
const drop = (...files: string[]) => { for (const f of files) try { unlinkSync(f); } catch { /* memang tidak ada */ } };

interface Finish { p: Plan; key: string; files: readonly string[]; frames: number; sound: string | null; target: string; signal?: AbortSignal; onProgress?: (v: number) => void; /** bitrate gambar, kbps; hanya untuk ukuran file tertentu */ video?: number }
/** Satukan potongan dan suaranya menjadi file jadi. */
async function finish(x: Finish): Promise<void> {
  const { p, frames, signal } = x, list = concatFile(`${x.key}.concat.txt`, x.files), length = (frames / p.fps).toFixed(6), part = `${x.target}.part.${OUTPUTS[p.format].ext}`, report = (from: number, span: number) => (sec: number) => x.onProgress?.(from + span * Math.min(1, (sec * p.fps) / frames));
  if (p.format === 'gif') {
    // Palet 256 warna dihitung dari seluruh potongan dulu; disimpan ke file supaya videonya tidak ditahan di memori.
    const palette = join(DIR.render, `${x.key}.palette.png`);
    await ffmpeg({ signal, args: [...list, '-vf', 'palettegen=stats_mode=diff', '-frames:v', '1', '-update', '1', palette], onProgress: report(0, 0.4) });
    await ffmpeg({ signal, args: [...list, '-i', palette, '-lavfi', 'paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', part], onProgress: report(0.4, 0.6) });
    drop(palette);
  } else if (p.format === 'webp') await ffmpeg({ signal, args: [...list, '-c:v', 'libwebp_anim', '-pix_fmt', 'yuv420p', '-q:v', '72', '-compression_level', '4', '-loop', '0', part], onProgress: report(0, 1) });
  else if (x.video) {
    // Dua lintasan: yang pertama mengukur seluruh video, yang kedua membagi jatahnya ke adegan yang paling butuh.
    const log = join(DIR.render, `${x.key}.2pass`), common = [...list, ...(x.sound ? ['-i', x.sound] : []), '-map', '0:v'], video = ['-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-b:v', `${x.video}k`, '-maxrate', `${Math.round(x.video * 2.5)}k`, '-bufsize', `${Math.round(x.video * 4)}k`, '-g', String(Math.round(p.fps * 4)), '-passlogfile', log, '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709'];
    await ffmpeg({ signal, args: [...common, ...video, '-pass', '1', '-an', '-t', length, '-f', 'null', '-'], onProgress: report(0, 0.4) });
    await ffmpeg({ signal, args: [...common, ...(x.sound ? ['-map', '1:a', '-c:a', 'copy'] : []), ...video, '-pass', '2', '-t', length, '-movflags', '+faststart', part], onProgress: report(0.4, 0.6) });
    drop(`${log}-0.log`, `${log}-0.log.mbtree`);
  } else {
    const hevc = p.format === 'hevc' || (p.format !== 'av1' && p.format !== 'prores' && (p.t.width > 4096 || !!p.t.deep));
    await ffmpeg({ signal, args: [...list, ...(x.sound ? ['-i', x.sound] : []), '-map', '0:v', ...(x.sound ? ['-map', '1:a'] : []), '-c', 'copy', ...(hevc ? ['-tag:v', 'hvc1'] : []), '-t', length, ...(p.t.mode === '360' ? [] : ['-movflags', '+faststart']), part] });
    if (p.t.mode === '360') await markSpherical(part);
  }
  renameSync(part, x.target);
}

/** Proyek ini seharusnya terdengar. */
const audible = (p: Project) => p.audio.some((a) => a.volume > 0) || p.clips.some((c) => c.volume > 0 && getMedia(c.mediaId).hasAudio) || p.overlays.some((o) => o.type === 'video' && o.volume > 0 && getMedia(o.mediaId).hasAudio);
/** Berapa detik hitam di awal atau akhir file. Hanya satu detik yang dibaca, jadi selesai seketika. */
async function blackEdge(file: string, end: boolean, signal?: AbortSignal): Promise<number> {
  const size = 32 * 18, chunks: Buffer[] = [];
  await ffmpeg({ signal, args: [...(end ? ['-sseof', '-1'] : []), '-i', file, '-map', '0:v:0', '-t', '1', '-vf', 'fps=20,scale=32:18:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1'], onStdout: (c) => chunks.push(c) });
  const px = Buffer.concat(chunks), n = Math.floor(px.length / size), dark = Array.from({ length: n }, (_, i) => px.subarray(i * size, (i + 1) * size).every((v) => v < 24));
  if (end) dark.reverse();
  const lit = dark.indexOf(false);
  return (lit < 0 ? n : lit) / 20;
}
/** Pemeriksaan singkat file jadi. Yang tidak wajar dijelaskan dengan kata sehari-hari beserta jalan keluarnya. */
export async function inspectResult(file: string, want: { frames: number; fps: number; project: Project; lufs: number | null; signal?: AbortSignal }): Promise<Check[]> {
  const out: Check[] = [], info = await probe(file), v = info.streams.find((s: any) => s.codec_type === 'video'), a = info.streams.find((s: any) => s.codec_type === 'audio'), length = want.frames / want.fps;
  const got = Number(v?.nb_frames) || 0, long = Number(v?.duration ?? info.format.duration) || 0;
  if ((got && Math.abs(got - want.frames) > 1) || Math.abs(long - length) > 0.15) out.push({ ok: false, text: `Panjang hasilnya ${seconds(long)}, padahal videonya ${seconds(length)}. Coba ekspor lagi. Kalau tetap begitu, kosongkan sisa render di Penyimpanan lalu ulangi.` });
  else out.push({ ok: true, text: `Panjangnya cocok, ${seconds(length)}` });
  if (audible(want.project)) {
    if (!a) out.push({ ok: false, text: 'Hasilnya tidak punya suara. Coba ekspor lagi.' });
    else if (want.lufs !== null && want.lufs < -55) out.push({ ok: false, text: 'Suaranya hampir tidak terdengar. Periksa volume klip dan trek yang dibisukan.' });
    else out.push({ ok: true, text: 'Suaranya terdengar' });
  }
  if (!videoHidden(want.project) && length > 1.2) {
    const [head, tail] = await Promise.all([blackEdge(file, false, want.signal), blackEdge(file, true, want.signal)]);
    if (head >= 0.15) out.push({ ok: false, text: `${head >= 0.95 ? 'Satu detik pertama' : `${seconds(head)} pertama`} hitam. Kalau tidak disengaja, potong awal klip pertama.` });
    if (tail >= 0.15) out.push({ ok: false, text: `${tail >= 0.95 ? 'Satu detik terakhir' : `${seconds(tail)} terakhir`} hitam. Kalau tidak disengaja, potong akhir klip terakhir.` });
    if (head < 0.15 && tail < 0.15) out.push({ ok: true, text: 'Awal dan akhirnya tidak hitam' });
  }
  return out;
}

/** Mulai ekspor. `queued` = pekerjaan yang dilanjutkan dari antrean sebelumnya. */
export async function exportProject(id: string, o: ExportOptions, queued?: { id: string; createdAt: string }): Promise<Job> {
  const kind = kindOf(o.format);
  if (kind === 'still') return stillJob(id, o);
  const p = await plan(id, o), { project } = p;
  sampling?.abort();
  const total = p.slices.reduce((n, s) => n + s.last - s.first, 0);
  // Potongan dan hasil gabungannya ada bersamaan di disk.
  if (p.bytes) requireDisk((p.budget ? (p.t.width * p.t.height * BPP.high * total) / 8 : p.bytes) + p.bytes);
  const label = OUTPUTS[o.format].label, key = keyOf(id, o);
  return enqueue('export', project.name, { projectId: id, format: o.format, request: o, ...queued }, async (ctx) => {
    const begun = performance.now(), { signal, progress } = ctx, outputs: NonNullable<Job['output']>[] = [], checks: Check[] = [], made: string[] = [], base = `${slug(project.name)}_${p.t.mode === '360' ? '360_' : ''}${p.whole || o.split ? '' : 'bagian_'}`, when = stamp();
    // Penghalus yang dinyalakan lewat API bisa jadi belum punya data; tanpa ini hasilnya diam-diam tetap bergoyang.
    if (kind !== 'audio') for (const m of unreadShake(project)) await analyzeShake(m, (v) => progress(0, `Membaca goyangan ${m.name} (${Math.round(v * 100)}%)`), signal);
    if (kind !== 'loop') for (const x of [...project.clips, ...project.audio, ...project.overlays.filter((v) => v.type === 'video')]) if (x.audioMix.length > 1) await audioTracksOf(getMedia(x.mediaId));
    let done = 0, lufs = -70, peak = -70;
    try { for (const [i, s] of p.slices.entries()) {
      const frames = s.last - s.first, share = frames / total, start = done / total, note = p.slices.length > 1 ? ` (file ${i + 1} dari ${p.slices.length})` : '', key = `${project.id}.${o.format}`;
      // Render gambar memakan hampir seluruh waktunya, kecuali untuk suara saja dan yang harus diolah dua kali.
      const heavy = kind === 'audio' ? 0 : p.budget ? 0.6 : kind === 'loop' ? 0.7 : 0.94, at = (v: number, text: string) => progress(start + share * v, text + note);
      const files = kind === 'audio' ? [] : await renderPieces(project, listOf(p, s), p.t, p.encode, { ext: p.ext, signal, onProgress: (f, text) => at(heavy * Math.min(1, f / frames), text ?? 'Merender gambar') });
      const name = freeName(DIR.exports, `${base}${s.name === null ? '' : `${String(i + 1).padStart(2, '0')}-${slug(s.name)}_`}${when}`, OUTPUTS[o.format].ext), target = join(DIR.exports, name);
      made.push(target);
      let sound: Awaited<ReturnType<typeof renderAudio>> | null = null;
      if (kind !== 'loop') {
        at(heavy, 'Menyiapkan suara');
        sound = await renderAudio(project, s.last / p.fps, { signal, from: s.first / p.fps, as: soundArgs(o.format, p.budget?.audio), onProgress: (v) => at(heavy + (kind === 'audio' ? 0.97 : 0.04) * v, 'Menyiapkan suara') });
        lufs = Math.max(lufs, sound.loudness.lufs); peak = Math.max(peak, sound.loudness.peak);
      }
      if (kind === 'audio') { await ffmpeg({ signal, args: ['-i', sound!.file, '-map', '0:a', '-c', 'copy', `${target}.part.${OUTPUTS[o.format].ext}`] }); renameSync(`${target}.part.${OUTPUTS[o.format].ext}`, target); }
      else {
        const from = heavy + (kind === 'loop' ? 0 : 0.04), run = (video?: number) => finish({ p, key, files, frames, sound: sound?.file ?? null, target, signal, ...(video && { video }), onProgress: (v) => at(from + (0.99 - from) * v, p.budget ? 'Menyesuaikan ukuran file' : kind === 'loop' ? `Menyusun ${label}` : 'Menggabungkan video dan suara') });
        at(from, 'Menggabungkan video dan suara');
        await run(p.budget?.video);
        // Pembagi jatahnya kadang meleset beberapa persen pada video pendek; batas ukuran tidak boleh dilewati.
        for (let v = p.budget?.video ?? 0, n = 0; p.budget && n < 2 && statSync(target).size > o.targetBytes!; n++) { v = Math.floor(v * Math.min(0.95, (o.targetBytes! / statSync(target).size) * 0.97)); await run(v); }
      }
      if (sound && o.format !== 'mp4') drop(sound.file);
      if (kind === 'video') for (const c of await inspectResult(target, { frames, fps: p.fps, project, lufs: sound?.loudness.lufs ?? null, signal })) checks.push(p.slices.length > 1 ? { ...c, text: `${s.name}: ${c.text}` } : c);
      const { createdAt: _c, ...output } = exportInfo(name);
      outputs.push(output);
      done += frames;
    } } catch (e) {
      // Dibatalkan, dijeda, atau gagal: yang setengah jadi dan bagian yang sudah jadi dibuang, karena saat diulang semuanya dibuat lagi dengan nama baru.
      drop(...made.flatMap((f) => [f, `${f}.part.${OUTPUTS[o.format].ext}`]));
      throw e;
    }
    learn(key, (performance.now() - begun) / 1000);
    const bad = checks.filter((c) => !c.ok);
    return { output: outputs[0]!, ...(outputs.length > 1 && { outputs }), result: { ...(kind !== 'loop' && { loudness: { lufs, peak } }), ...(kind === 'video' && { checks: p.slices.length > 1 ? (bad.length ? bad : [{ ok: true, text: `${outputs.length} file sudah diperiksa, semuanya baik` }]) : checks }), width: p.t.width, height: p.t.height, fps: p.fps, ...(p.skipped.length && { skipped: p.skipped }) } };
  });
}

/** Satu frame proyek mutu penuh. */
function stillJob(id: string, o: ExportOptions): Job {
  const { project } = getProject(id), kind = o.format as 'png' | 'jpg', mode = o.mode ?? project.output, w = mode === '360' ? o.width ?? 3840 : o.size ? sized(project.canvas.width, project.canvas.height, o.size).width : even(project.canvas.width * (o.scale ?? 1)), t = o.t ?? 0;
  const { from, to } = clipsAt(layoutClips(project.clips), t);
  if ([from, to].some((x) => x && isEmptySlot(x.clip))) throw new UserError('Bagian di posisi ini masih kosong. Isi dulu dengan rekaman, atau geser playhead ke bagian lain.');
  assertFiles(project);
  return enqueue('export', project.name, { projectId: id, format: o.format, request: o }, async ({ progress }) => {
    progress(0.1, 'Merender gambar');
    const name = freeName(DIR.exports, `${slug(project.name)}_gambar_${stamp()}`, kind);
    writeFileSync(join(DIR.exports, name), await projectFrame(id, t, w, mode, kind));
    const { createdAt: _c, ...output } = exportInfo(name);
    return { output };
  });
}

// ---------- perkiraan ----------
const known = new Map<string, Estimate>();
const keyOf = (id: string, o: ExportOptions) => createHash('sha1').update(JSON.stringify([id, getProject(id).project.rev, o])).digest('hex');
/** Berapa kali lebih lama ekspor sungguhan dibanding perkiraannya, dipelajari dari ekspor sebelumnya: komputer yang sedang sibuk dipakai mengedit pasti lebih lambat. */
let pace = 1.25;
const learn = (key: string, seconds: number) => { const e = known.get(key); if (e && e.seconds > 3) pace = Math.max(0.8, Math.min(2.5, pace * 0.6 + 0.4 * (seconds / e.seconds) * pace)); };
let sampling: AbortController | null = null;
/** Detik untuk menyiapkan suara: mencampur dan mengukur kira-kira 60 kali lebih cepat dari waktu putar, ditambah menyalakan prosesnya. */
const soundTime = (length: number) => 1 + length / 60;
/**
 * Perkiraan dari pengukuran: beberapa contoh dua detik dirender sungguhan dengan pengaturan yang sama, ditambah potongan yang sudah ada di cache.
 * Permintaan baru membatalkan yang lama. estimate null = sedang ada ekspor berjalan, jadi waktunya tidak bisa diukur.
 */
export async function preview(id: string, o: ExportOptions): Promise<Preview> {
  const p = await plan(id, kindOf(o.format) === 'still' ? { ...o, format: 'mp4', range: null, split: undefined } : o);
  return {
    width: p.t.width, height: p.t.height, fps: p.fps, files: p.slices.length, duration: p.slices.reduce((n, s) => n + s.last - s.first, 0) / p.fps,
    deep: p.project.clips.some((c) => { const m = getMedia(c.mediaId); return !!m.log || (techOf(m).depth ?? 8) >= 10; }),
    estimate: kindOf(o.format) === 'still' ? null : await measure(id, o, p),
  };
}
async function measure(id: string, o: ExportOptions, p: Plan): Promise<Estimate | null> {
  const kind = kindOf(o.format), frames = p.slices.reduce((n, s) => n + s.last - s.first, 0), duration = frames / p.fps;
  const sound = kind === 'loop' ? 0 : o.format === 'wav' || o.format === 'prores' ? 288_000 : ((o.format === 'mp3' ? 320 : p.budget?.audio ?? 256) * 1000) / 8;
  if (kind === 'audio') return { bytes: Math.round(sound * duration), seconds: soundTime(duration), from: 'cache' };
  const list = p.slices.flatMap((s) => listOf(p, s)), key = keyOf(id, o);
  let ready = 0, readyFrames = 0;
  const missing: Piece[] = [];
  for (const x of list) { const f = pieceFile(p.project, x, p.t, p.encode, p.ext); if (existsSync(f)) { ready += statSync(f).size; readyFrames += kept(x); } else missing.push(x); }
  const left = frames - readyFrames, total = (video: number, work: number): Estimate => ({ bytes: Math.round(o.targetBytes ? Math.min(o.targetBytes, ((p.budget!.video + p.budget!.audio) * 1000 * duration) / 8) : video + sound * duration), seconds: work * pace, from: left ? 'sample' : 'cache' });
  if (!left && !p.budget && kind === 'video') return total(ready, soundTime(duration));
  const old = known.get(key);
  if (old && old.from === (left ? 'sample' : 'cache')) return old;
  if (listJobs().some((j) => j.status === 'running' && j.type !== 'analyze')) return null;
  sampling?.abort();
  // Contoh yang kebetulan sama dengan potongan utuh dibiarkan: ekspornya nanti memakainya.
  const own = new Set(list.map((x) => pieceFile(p.project, x, p.t, p.encode, p.ext)));
  const mine = (sampling = new AbortController()), { signal } = mine, made: string[] = [], render = async (x: Piece) => { const t0 = performance.now(), [f] = await renderPieces(p.project, [x], p.t, p.encode, { ext: p.ext, signal }); if (!own.has(f!)) made.push(f!); return { file: f!, ms: performance.now() - t0 }; };
  try {
    const size = Math.round(p.fps * 2), cut = (x: Piece, n: number): Piece => { const at = Math.max(0, Math.floor((x.count - n) / 2)); return x.a ? x : { ...partOf([x], x.from + at, x.from + at + Math.min(n, x.count))[0]! }; };
    const bodies = missing.filter((x) => !x.a), pool = bodies.length ? bodies : missing, sum = pool.reduce((n, x) => n + kept(x), 0), spots = [0.5, 0.17, 0.83].map((v) => { let at = v * sum; return pool.find((x) => (at -= kept(x)) <= 0) ?? pool.at(-1)!; });
    let bytes = 0, count = 0, ms = 0, boot = 0;
    const files: string[] = [], begun = performance.now();
    if (pool.length) for (const [i, x] of spots.entries()) {
      if (i && (performance.now() - begun > 5000 || spots.indexOf(x) < i)) break;
      if (!i && !x.a) boot = (await render(cut(x, 1))).ms;
      const y = cut(x, size), r = await render(y);
      files.push(r.file); bytes += statSync(r.file).size; count += kept(y); ms += Math.max(0, r.ms - boot);
    }
    // Pengolahan kedua (ukuran tertentu, GIF, WebP) juga diukur dari contohnya.
    let after = 0, loop = 0;
    if (p.budget || kind === 'loop') {
      const from = files.length ? files : list.slice(0, 1).map((x) => pieceFile(p.project, x, p.t, p.encode, p.ext)), n = files.length ? count : kept(list[0]!), target = join(DIR.render, `${key}.contoh.${OUTPUTS[p.format].ext}`), t0 = performance.now();
      made.push(target);
      await finish({ p, key: `${key}.contoh`, files: from, frames: n, sound: null, target, signal, ...(p.budget && { video: p.budget.video }) });
      after = (performance.now() - t0) / n; loop = statSync(target).size / n;
    }
    const e = total(kind === 'loop' ? loop * frames : ready + (count ? (bytes / count) * left : 0), (missing.length * boot + (count ? (ms / count) * left : 0) + after * frames) / 1000 + (kind === 'loop' ? 0 : soundTime(duration)));
    if (known.size > 200) known.clear();
    known.set(key, e);
    return e;
  } catch (e) {
    if (signal.aborted) return null; // pilihannya sudah diganti, atau ekspornya sudah dimulai
    throw e;
  } finally { drop(...made); if (sampling === mine) sampling = null; }
}
/** Contoh perkiraan yang tertinggal karena aplikasi ditutup di tengah pengukuran. */
export const sweepSamples = () => { for (const f of readdirSync(DIR.render)) if (/\.contoh[.\w]*$/.test(f)) drop(join(DIR.render, f)); };
