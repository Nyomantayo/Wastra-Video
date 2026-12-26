/** Impor media: mengenali jenis file, lalu menyiapkan proxy, thumbnail, gelombang suara, dan data gerakan. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { MOTION_FILE, MOTION_STRIDE } from '../shared/camera.ts';
import { Clip, type Derived, type Media, type MediaKind } from '../shared/project.ts';
import { retimeSeam, type SeamTrack } from './lib/calibrate.ts';
import { plainError, UserError } from './lib/errors.ts';
import { ffmpeg, packetTimes, probe } from './lib/ffmpeg.ts';
import { gpu, proxyArgs } from './lib/gpu.ts';
import { exactFps, Graph } from './lib/graph.ts';
import { readInsv } from './lib/insv.ts';
import { recordedAt } from './lib/recorded.ts';
import { guessLog } from './lib/logguess.ts';
import { animInfo, animKind, pictureOf, prepareAnim, type AnimKind } from './lib/anim.ts';
import { mediaDir, mediaFile, motionOf, saveTech, shakeStamp, type Tech } from './lib/mediadata.ts';
import { lensBlock, NEUTRAL_SEAM } from './lib/params.ts';
import { DIR, DISK_RESERVE, freeBytes, ROOT } from './lib/paths.ts';
import { previewPcm } from './lib/pcm.ts';
import { computeMotion, upgradeMotion, writeMotion } from './lib/stabilize.ts';
import { findMedia, insideWorkspace, listMedia, saveMedia } from './lib/store.ts';
import { extractTracks, type AudioTrack } from './lib/tracks.ts';

const VIDEO = ['.insv', '.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'], IMAGE = ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.apng'], AUDIO = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.weba'];
export const SUPPORTED = [...VIDEO, ...IMAGE, ...AUDIO];
export const THUMB = { cols: 10, tileW: 192, tileH: 108, max: 60 };

export const kindOfName = (name: string): MediaKind => {
  const e = extname(name).toLowerCase();
  return e === '.insv' ? 'insv' : IMAGE.includes(e) ? 'image' : AUDIO.includes(e) ? 'audio' : 'video';
};
export function library() {
  const known = new Map(listMedia().map((m) => [resolve(m.path).toLowerCase(), m.id]));
  return [DIR.samples, DIR.inbox].filter(existsSync).flatMap((d) => readdirSync(d, { withFileTypes: true })
    .filter((f) => f.isFile() && SUPPORTED.includes(extname(f.name).toLowerCase()))
    .map((f) => { const path = join(d, f.name); return { path, name: f.name, size: statSync(path).size, kind: kindOfName(f.name), mediaId: known.get(resolve(path).toLowerCase()) ?? null }; }));
}

interface Prepared { media: Media; prepare: () => Promise<void> }

/** Rekaman HP dan layar sering berjarak frame tidak tetap. Pilih laju tetap yang cukup rapat untuk bagian tercepatnya. */
export function steadyRate(avg: number, real: number): number {
  const rate = real >= avg * 0.98 && real <= 240 ? real : [24, 25, 30, 60].find((r) => r >= avg * 0.98) ?? 120;
  return avg <= 61 ? Math.min(60, rate) : Math.min(120, rate);
}
/** Filter yang membuat gambar sumber tegak dan utuh: garis TV disatukan, piksel persegi, ukuran genap. */
export function squareUp(v: any, width: number, height: number): { deinterlace: string; shape: string; width: number; height: number } {
  const [a, b] = String(v.sample_aspect_ratio ?? '1:1').split(':').map(Number), turned = [90, 270].includes(Math.abs(Number(v.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? 0)));
  const sar = a && b ? (turned ? b / a : a / b) : 1, even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  const w = even(sar > 1.001 ? Math.round(width * sar) : width), h = even(sar < 0.999 ? Math.round(height / sar) : height);
  return {
    width: w, height: h, deinterlace: ['tt', 'bb', 'tb', 'bt'].includes(v.field_order) ? 'bwdif=mode=send_frame:deint=interlaced' : '',
    shape: Math.abs(sar - 1) > 0.001 ? `scale=${w}:${h}:flags=lanczos,setsar=1` : w !== width || h !== height ? `crop=${w}:${h}:0:0` : '',
  };
}

const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
/** File yang ikut pindah bersama tempat penyimpanan tetap memakai id lamanya. */
const movedId = (path: string, size: number) => (insideWorkspace(path) ? listMedia().find((m) => m.size === size && same(m.path, path))?.id : undefined);
/** Rekaman yang hilang dari tempat lamanya lalu ditambahkan lagi dari tempat baru: media lamanya yang dipakai, jadi klip yang sudah ada ikut pulih. */
const lostId = (path: string, size: number) => listMedia().find((m) => m.size === size && m.status === 'ready' && basename(m.path).toLowerCase() === basename(path).toLowerCase() && !same(m.path, path) && !existsSync(m.path))?.id;

export async function identify(path: string, name: string, extra: Partial<Media>, force: boolean, fixed?: string): Promise<Prepared> {
  const st = statSync(path);
  const id = fixed ?? movedId(path, st.size) ?? lostId(path, st.size) ?? `med_${createHash('sha1').update(`${resolve(path).toLowerCase()}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 12)}`;
  const old = findMedia(id);
  if (old && old.status !== 'error' && !force) return { media: old, prepare: async () => {} };

  // Jenisnya dari nama file, bukan dari nama medianya: pemakai boleh mengganti nama itu menjadi apa saja.
  // GIF, APNG, dan WebP bergerak dikenali dari isinya. FFmpeg 8 tidak bisa membuka WebP bergerak, jadi ukurannya dibaca sendiri.
  const ext = extname(path).toLowerCase(), moves = IMAGE.includes(ext) ? animKind(path) : null, size = moves && (await animInfo(path, moves));
  const info = size ? { format: {}, streams: [{ codec_type: 'video', codec_name: moves, width: size.width, height: size.height, pix_fmt: 'rgba' }] } : await probe(path), all = info.streams as any[];
  const videos = all.filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic), audio = all.find((s) => s.codec_type === 'audio');
  const v = videos[0];
  const still = v && (IMAGE.includes(ext) || (['mjpeg', 'png', 'webp', 'bmp'].includes(v.codec_name) && !(Number(info.format.duration) > 0.1)));
  if (!v && !audio) throw new UserError('File ini tidak berisi video, gambar, atau suara yang dikenali.');

  let kind: MediaKind = !v ? 'audio' : still ? 'image' : 'video';
  let [width, height] = [v?.width ?? 0, v?.height ?? 0];
  const rotation = Math.abs(Number(v?.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? 0));
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  let seconds = 0, fps = 0, frames = 0;

  if (ext === '.insv') {
    if (videos.length === 2 && videos[1].width === width && width === height) kind = 'insv';
    else throw new UserError('File .insv ini hanya berisi satu lensa. Kamera lama (ONE X/X2) menyimpan dua file terpisah yang belum didukung; ekspor dulu lewat Insta360 Studio ke MP4 360.');
  } else if (kind === 'video' && width >= 1920 && (width === height * 2 || v.side_data_list?.some((d: any) => /spherical/i.test(d.side_data_type)))) kind = 'equirect';

  if (v && kind !== 'image') {
    const ratio = (x: unknown) => { const [n, d] = String(x ?? '').split('/').map(Number); return n! / d! || 0; };
    const from = Number(info.format.start_time) || 0;
    let avg = ratio(v.avg_frame_rate), real = ratio(v.r_frame_rate);
    seconds = Number(v.duration ?? info.format.duration) || 0;
    // Rekaman browser (WebM) tidak mencatat panjang maupun laju framenya, jadi dihitung dari isinya.
    if (!seconds || !avg || avg > 250) {
      const times = await packetTimes(path);
      if (times.length) { seconds = Math.max(times.at(-1)! - from + 1 / 30, 1 / 30); avg = times.length / seconds; real = avg > 0.98 * real || real > 250 ? 0 : real; }
    } else if (kind !== 'insv' && v.duration) seconds += Math.max(0, (Number(v.start_time) || 0) - from);
    const even = Math.abs(real - avg) <= avg * 0.002;
    fps = kind === 'insv' || even ? avg || 30 : steadyRate(avg, real);
    frames = ((kind === 'insv' || even) && Number(v.nb_frames)) || Math.max(1, Math.floor(seconds * fps + 1e-6));
  } else if (kind === 'audio') seconds = Number(audio.duration ?? info.format.duration) || Number(info.format.duration) || 0;
  if (kind === 'video') ({ width, height } = squareUp(v, width, height));
  const media: Media = {
    id, name, kind, is360: kind === 'insv' || kind === 'equirect' || (kind === 'image' && width >= 3000 && width === height * 2), path, size: st.size,
    duration: fps ? frames / fps : kind === 'image' ? 0 : seconds, width, height, fps, frames,
    hasAudio: !!audio && kind !== 'image', hasMotion: false, camera: '', createdAt: new Date().toISOString(), status: 'processing', progress: 0, ...(old?.derived && { derived: old.derived, is360: old.is360 }),
    // Frame 360 yang dibekukan bisa lebih kecil daripada yang dikenali sendiri sebagai panorama.
    ...(old?.is360 && kind === 'image' && { is360: true }),
    ...(old?.folder && { folder: old.folder }), ...(old?.favorite && { favorite: true }), ...(old?.mark && { mark: old.mark }), ...extra,
  };
  const at = media.derived ? undefined : recordedAt(info);
  if (v && kind !== 'image' && at !== undefined) media.recordedAt = at;
  if (v) {
    // Versi mundur dan gerak lambat halus berisi gambar log yang sama dengan rekaman asalnya, tetapi filenya tidak lagi mencatat itu.
    const from = media.derived && (findMedia(media.derived.from) ?? old);
    if (from ? from.wide : isFull(v) && kind !== 'image') media.wide = true;
    // Pilihan pemakai pada media lama tidak ditebak ulang.
    const log = (old ?? from) ? (old ?? from)!.log : kind === 'image' ? undefined : guessLog(path, v, info);
    if (log) media.log = log;
  }
  return { media, prepare: () => prepare(media, v, info, moves) };
}

const isFull = (v: any) => v?.color_range === 'pc' || /^yuvj/.test(v?.pix_fmt ?? '');
/** Bit per warna, dari nama format pikselnya (yuv420p10le, p010le, ...). */
export const depthOf = (v: any) => { const n = Number(/(?:p|p0|gray|gbrp)(\d\d)(?:le|be)?$/.exec(v?.pix_fmt ?? '')?.[1] ?? 8); return n >= 9 && n <= 16 ? n : 8; };
/** Normalisasi warna sumber ke BT.709 rentang terbatas. */
function colorFix(v: any): string {
  if (!v) return '';
  if (['smpte2084', 'arib-std-b67'].includes(v.color_transfer)) return 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';
  const space = v.color_space && v.color_space !== 'unknown' ? v.color_space : v.height >= 720 ? 'bt709' : 'smpte170m';
  if (space === 'bt709') return '';
  return `scale=in_color_matrix=${space.startsWith('bt2020') ? 'bt2020' : 'bt601'}:out_color_matrix=bt709`;
}

/** Windows menolak menimpa file yang sedang dibaca (preview/ekspor), jadi dicoba beberapa kali. */
async function replaceFile(id: string, n: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { return renameSync(mediaFile(id, `part.${n}`), mediaFile(id, n)); } catch (e) {
      if (i >= 15) throw new UserError(`File ${n} sedang dipakai preview atau ekspor. Tutup dulu, lalu coba siapkan ulang. (${(e as NodeJS.ErrnoException).code})`, 409);
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

async function prepare(m: Media, v: any, info: any, moves: AnimKind | null = null): Promise<void> {
  mkdirSync(mediaDir(m.id), { recursive: true });
  if (freeBytes() < DISK_RESERVE) throw new UserError('Sisa disk kurang dari 5 GB. Kosongkan ruang dulu sebelum menambah media.', 507);
  let last = 0;
  const gone = new AbortController(), { signal } = gone;
  const report = (p: number, force = false) => {
    // Medianya dihapus selagi disiapkan: berhenti, supaya tidak muncul lagi dan yang antre di belakangnya tidak menunggu.
    if (findMedia(m.id) !== m) return gone.abort();
    m.progress = Math.max(m.progress, Math.min(0.99, p));
    if (force || Date.now() - last > 250) { last = Date.now(); saveMedia(m, false); }
  };
  const file = (n: string) => mediaFile(m.id, n);
  const commit = (n: string) => replaceFile(m.id, n);
  const { cuda } = await gpu(), hw = cuda ? ['-hwaccel', 'cuda'] : [];
  const tech: Tech = { fullRange: isFull(v) && m.kind !== 'image', colorFix: m.kind === 'image' ? '' : colorFix(v), depth: depthOf(v), density: m.width / (2 * Math.PI) };
  if (m.kind === 'video') {
    const [w, h] = [90, 270].includes(Math.abs(Number(v.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? 0))) ? [v.height, v.width] : [v.width, v.height], q = squareUp(v, w, h);
    Object.assign(tech, { deinterlace: q.deinterlace, shape: q.shape });
  }

  if (m.kind === 'insv') {
    const insv = await readInsv(m.path);
    if (!insv?.lenses) throw new UserError('Data kalibrasi lensa tidak ditemukan di file .insv ini. Pastikan filenya disalin utuh dari kamera, bukan hasil konversi.');
    m.camera = insv.model;
    const motion = computeMotion(insv, m.frames, exactFps(m.fps));
    if (motion) { writeMotion(mediaDir(m.id), motion); m.hasMotion = true; }
    report(0.03, true);
    // Bila penyetelan gagal (mis. gambar gelap total), kalibrasi pabrik tetap dipakai.
    const seam = await new Promise<SeamTrack>((res, rej) => {
      const w = new Worker(new URL('./lib/calibrate-worker.ts', import.meta.url), { workerData: { file: m.path, duration: m.duration, clock: file('part.sambungan.txt') } });
      w.once('message', res); w.once('error', rej);
    }).catch((e): SeamTrack => { console.error('Setel sambungan gagal, pakai kalibrasi pabrik:', e); return { ...NEUTRAL_SEAM, times: [0], tables: [NEUTRAL_SEAM.table], matches: 0 }; });
    tech.seam = seam;
    tech.lensA = lensBlock(insv, 0, seam);
    tech.lensB = lensBlock(insv, 1, seam);
    tech.density = (tech.lensA[1]! * m.width) / (tech.lensA[0]! + 1);
    report(0.1, true);
  }
  saveTech(m.id, tech);
  // Goyangannya dibaca dari gambar, yang tidak berubah saat media disiapkan ulang.
  if (m.kind === 'video' && shakeStamp(m.id)) m.hasShake = true;
  inheritMotion(m);

  if (m.hasAudio) {
    previewPcm.release(m.id);
    m.audioTracks = await extractTracks(m.id, m.path, info, commit);
    if (m.kind === 'audio' && !m.duration) m.duration = Number((await probe(file('audio.m4a'))).format.duration) || 0;
  }

  if (m.kind === 'image') {
    delete m.anim;
    if (moves) { const a = await prepareAnim(m.id, m.path, moves, (p) => report(0.9 * p)); if (a) m.anim = a; }
    await ffmpeg({ args: ['-i', pictureOf(m), '-frames:v', '1', '-vf', `scale='min(${m.is360 ? 4096 : 2560},iw)':-2:flags=lanczos`, '-update', '1', file('part.proxy.png')] });
    await commit('proxy.png');
    await ffmpeg({ args: ['-i', file('proxy.png'), '-frames:v', '1', '-vf', `${m.is360 ? 'crop=iw*0.45:ih*0.506,' : ''}scale=${THUMB.tileW}:${THUMB.tileH}:force_original_aspect_ratio=increase,crop=${THUMB.tileW}:${THUMB.tileH}`, '-update', '1', file('part.thumbs.jpg')] });
    await commit('thumbs.jpg');
    writeFileSync(file('thumbs.json'), JSON.stringify({ count: 1, cols: 1, tileW: THUMB.tileW, tileH: THUMB.tileH, interval: 1 }));
  } else if (m.kind !== 'audio') {
    const base = m.progress, onProgress = (s: number) => report(base + (0.93 - base) * (s / Math.max(0.1, m.duration)));
    const h264 = await proxyArgs(m.is360 ? 2880 : 1280, m.is360 ? 1440 : Math.min(m.width, m.height) * Math.min(1, 1280 / Math.max(m.width, m.height)));
    const tail = [...(m.hasAudio ? ['-c:a', 'copy'] : []), '-movflags', '+faststart', file('part.proxy.mp4')];
    if (m.is360) {
      const g = await Graph.create(2880, 1440, m.fps, m.frames);
      const clip = Clip.parse({ id: 'p', mediaId: m.id, in: 0, out: m.duration, stabilization: 'off' });
      const out = await g.clip({ canvas: { width: 2880, height: 1440, fps: 30, background: { type: 'color', color: '#000000' } } }, clip, { ...m, log: undefined }, 0, { mode: '360' }); // log diubah saat ditampilkan, jadi pilihannya bisa diganti tanpa membuat ulang proxy
      const a = m.hasAudio ? g.input('-i', file('audio.m4a')) : -1;
      const { args, input } = g.build(out, [...h264, ...(a >= 0 ? ['-map', `${a}:a`] : []), ...tail]);
      await ffmpeg({ args, input, signal, cwd: ROOT, onProgress });
    } else {
      const step = (f?: string) => (f ? `${f},` : '');
      await ffmpeg({
        signal, args: [...hw, '-i', m.path, ...(m.hasAudio ? ['-i', file('audio.m4a')] : []), '-map', '0:v:0', ...(m.hasAudio ? ['-map', '1:a'] : []),
          '-vf', `${step(tech.deinterlace)}fps=${exactFps(m.fps)}:start_time=0,${step(tech.shape)}${step(tech.colorFix)}scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))':out_range=tv,format=yuv420p`, ...h264, ...tail],
        onProgress,
      });
    }
    await commit('proxy.mp4');
    const count = Math.max(1, Math.min(THUMB.max, Math.ceil(m.duration))), interval = m.duration / count;
    const crop = m.is360 ? 'crop=iw*0.45:ih*0.506,' : '';
    await ffmpeg({
      args: ['-i', file('proxy.mp4'), '-an', '-vf', `fps=1/${interval.toFixed(5)}:round=up,${crop}scale=${THUMB.tileW}:${THUMB.tileH}:force_original_aspect_ratio=increase:out_color_matrix=bt601:out_range=pc,crop=${THUMB.tileW}:${THUMB.tileH},tile=${THUMB.cols}x${Math.ceil(count / THUMB.cols)}`, '-frames:v', '1', '-q:v', '4', '-update', '1', file('part.thumbs.jpg')],
    });
    await commit('thumbs.jpg');
    writeFileSync(file('thumbs.json'), JSON.stringify({ count, cols: THUMB.cols, tileW: THUMB.tileW, tileH: THUMB.tileH, interval }));
  }
}

/** Rekaman 360 yang diputar mundur memakai catatan gerakan asalnya dengan urutan terbalik, jadi stabilisasinya tetap sama. */
function inheritMotion(m: Media): void {
  const d = m.derived, from = d && m.is360 ? findMedia(d.from) : undefined, motion = from && motionOf(from);
  if (!d || !from || !motion) return;
  const fps = exactFps(from.fps), last = Math.round(d.end * fps) - 1, rows = Math.floor(motion.length / MOTION_STRIDE), out = new Float32Array(m.frames * MOTION_STRIDE);
  for (let i = 0; i < m.frames; i++) { const k = Math.max(0, Math.min(rows - 1, d.kind === 'reverse' ? last - i : Math.round(d.start * fps + i / d.factor))); out.set(motion.subarray(k * MOTION_STRIDE, (k + 1) * MOTION_STRIDE), i * MOTION_STRIDE); }
  writeMotion(mediaDir(m.id), out);
  m.hasMotion = true;
}

let chain: Promise<void> = Promise.resolve();
/** Daftarkan file; penyiapan berjalan berurutan di latar belakang. `wait` menunggu sampai siap. */
export async function importFile(path: string, o: { name?: string; folder?: string; transcript?: string; is360?: boolean; derived?: Derived; wait?: boolean; force?: boolean; id?: string } = {}): Promise<Media> {
  if (!existsSync(path) || !statSync(path).isFile()) throw new UserError(`File tidak ditemukan: ${path}`, 404);
  const name = o.name ?? basename(path), ext = extname(path).toLowerCase();
  if (ext === '.lrv') throw new UserError('File .lrv hanya pratinjau kecil dari kamera. Impor file .insv dengan nama yang sama untuk kualitas penuh.');
  if (ext === '.insp') throw new UserError('Foto .insp belum bisa dibuka langsung. Ekspor dulu ke JPG 360 lewat aplikasi Insta360, lalu masukkan JPG-nya.');
  if (!SUPPORTED.includes(ext)) throw new UserError(`Format ${ext || '(tanpa ekstensi)'} belum didukung. Yang bisa: ${SUPPORTED.join(' ')}`);
  const { media, prepare: run } = await identify(path, name, { ...(o.transcript && { transcript: o.transcript }), ...(o.folder && { folder: o.folder }), ...(o.is360 !== undefined && { is360: o.is360 }), ...(o.derived && { derived: o.derived }) }, !!o.force, o.id);
  if (media.status !== 'processing' || findMedia(media.id) === media) {
    if (!same(media.path, path) && !existsSync(media.path)) { media.path = path; delete media.missing; saveMedia(media); }
    return media;
  }
  const before = findMedia(media.id);
  saveMedia(media);
  const task = async () => {
    try { await run(); Object.assign(media, { status: 'ready', progress: 1 }); } catch (e) {
      if (findMedia(media.id) !== media) return;
      console.error(`Impor ${name} gagal:`, e);
      // Penyiapan ulang yang gagal tidak boleh merusak media yang tadinya sehat: data lamanya masih lengkap.
      Object.assign(media, before?.status === 'ready' ? { ...before, createdAt: media.createdAt } : { status: 'error', error: plainError(e) });
    }
    if (findMedia(media.id) === media) saveMedia(media);
  };
  // Audio ringan, jadi tidak perlu antre di belakang video besar.
  const done = media.kind === 'audio' ? task() : (chain = chain.then(task));
  if (o.wait) { await done; if (findMedia(media.id)?.status === 'error') throw new UserError(media.error ?? 'Media gagal diproses'); }
  return media;
}

const splitting = new Map<string, Promise<AudioTrack[]>>();
/** Jalur suara sebuah rekaman. Media yang diimpor sebelum jalur kedua didukung disiapkan saat pertama kali ditanya. */
export function audioTracksOf(m: Media): Promise<AudioTrack[]> {
  if (m.audioTracks || !m.hasAudio) return Promise.resolve(m.audioTracks ?? []);
  const run = splitting.get(m.id) ?? (async () => {
    if (m.status !== 'ready') throw new UserError('Media ini masih diproses, tunggu sebentar', 409);
    if (!existsSync(m.path)) throw new UserError(`File asli "${m.name}" tidak ditemukan di ${m.path}, jadi jalur suara lainnya belum bisa dibaca.`, 404);
    const tracks = await extractTracks(m.id, m.path, await probe(m.path), (n) => replaceFile(m.id, n), 1), now = findMedia(m.id);
    if (now) saveMedia(Object.assign(now, { audioTracks: tracks }));
    return tracks;
  })().finally(() => splitting.delete(m.id));
  splitting.set(m.id, run);
  return run;
}

/** Impor yang terputus karena server dimatikan dilanjutkan saat menyala lagi. */
/**
 * Rekaman yang diimpor sebelum stabilisasi diperbarui: hitung lagi gerakannya dari file asli. Hanya ujung file yang dibaca,
 * jadi 1-2 detik per rekaman. Bila file aslinya sedang tidak ada, data lama tetap dipakai.
 */
export async function refreshMotion(list: Media[] = listMedia()): Promise<void> {
  for (const m of list) if (m.hasMotion && m.status === 'ready' && !existsSync(mediaFile(m.id, MOTION_FILE))) {
    try {
      const info = existsSync(m.path) ? await readInsv(m.path) : null, motion = (info && computeMotion(info, m.frames, exactFps(m.fps))) ?? upgradeMotion(mediaDir(m.id));
      if (motion) writeMotion(mediaDir(m.id), motion);
    } catch (e) { console.error(`Data stabilisasi ${m.name} belum bisa diperbarui:`, (e as Error).message); }
  }
}
/**
 * Media dari versi lama belum mencatat jumlah bit warna dan rentangnya. Lengkungnya sengaja tidak ditebak di sini,
 * supaya warna proyek yang sudah ada tidak berubah sendiri. Waktu koreksi sambungan lensa dari versi lama dibetulkan.
 */
export async function refreshTech(list: Media[] = listMedia()): Promise<void> {
  for (const m of list) if (m.status === 'ready' && m.kind !== 'audio' && m.kind !== 'image') try {
    const file = mediaFile(m.id, 'tech.json'), tech = JSON.parse(readFileSync(file, 'utf8')) as Tech;
    if (tech.seam && !tech.seam.timed && existsSync(m.path)) saveTech(m.id, Object.assign(tech, { seam: await retimeSeam(m.path, tech.seam, m.duration) }));
    if (tech.depth === undefined && existsSync(m.path)) saveTech(m.id, { ...tech, depth: depthOf((await probe(m.path)).streams.find((s: any) => s.codec_type === 'video')) });
    if (tech.fullRange && !m.wide) saveMedia(Object.assign(m, { wide: true }));
  } catch (e) { console.error(`Data warna ${m.name} belum bisa dilengkapi:`, (e as Error).message); }
}
export function resumeImports(): void {
  for (const m of listMedia()) if (m.status === 'processing') {
    m.status = 'error'; m.error = 'Terputus';
    if (existsSync(m.path)) void importFile(m.path, { name: m.name, transcript: m.transcript, id: m.id }).catch((e) => console.error(e));
  }
}
