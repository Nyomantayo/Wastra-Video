/**
 * Memisahkan orang atau benda dari latarnya tanpa layar hijau.
 * Hasilnya dua video di folder media, sepanjang bagian yang diproses dan bernomor frame sama dengan rekamannya:
 *   matte-<kunci>.mp4        topeng hitam-putih, dibaca ekspor
 *   matte-<kunci>.lihat.mp4  gambar kecil di atas dan topeng di bawahnya dalam satu frame, untuk preview (satu elemen video, jadi mustahil selisih waktu)
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Job, Matte, Media } from '../../shared/project.ts';
import { MATTE_PAD } from '../../shared/matte.ts';
import { UserError } from './errors.ts';
import { FFMPEG, probe } from './ffmpeg.ts';
import { exactFps, rational } from './graph.ts';
import { enqueue, listJobs, type JobContext } from './jobs.ts';
import { GPU_RUNTIME, MATTE_DIR, MATTE_HINT, matteGpu, matteReady } from './matte-models.ts';
import { matteFile, mediaDir, mediaFile } from './mediadata.ts';
import { DISK_RESERVE, freeBytes, ROOT } from './paths.ts';
import { PYTHON } from './vision/models.ts';

/** Rekaman di luar potongan klip yang ikut diproses, supaya ujung klip masih bisa digeser sedikit. */
const HANDLE = 1;
/** Naikkan bila cara menghitung topengnya berubah; topeng lama tetap berlaku untuk proyek yang memakainya. */
const VERSION = 1;

type Made = Pick<Matte, 'file' | 'model' | 'from' | 'to'>;
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
/** Nama topeng memuat nomor frame, jadi topeng yang sudah ada dikenali tanpa catatan tersendiri. */
const nameOf = (model: Matte['model'], first: number, count: number) => `${model}${VERSION}x${first}x${count}`;
function known(m: Media, model: Matte['model'], first: number, last: number): Made | null {
  const fps = exactFps(m.fps);
  for (const f of readdirSync(mediaDir(m.id))) {
    const x = /^matte-([a-z]+)(\d+)x(\d+)x(\d+)\.mp4$/.exec(f);
    if (!x || x[1] !== model || Number(x[2]) !== VERSION) continue;
    const a = Number(x[3]), n = Number(x[4]);
    if (a <= first && a + n > last && existsSync(matteFile(m.id, nameOf(model, a, n), true))) return { file: nameOf(model, a, n), model, from: a / fps, to: (a + n) / fps };
  }
  return null;
}

/** Proses rekaman dari detik `start` sampai `end`. Hasil pekerjaannya: `matte`, siap ditaruh di klip atau video kecil. */
export function makeMatte(m: Media, o: { model: Matte['model']; start: number; end: number }): Job {
  if (m.kind === 'audio' || m.kind === 'image') throw new UserError('Latar hanya bisa dihapus dari video.');
  if (m.is360) throw new UserError('Latar rekaman 360 belum bisa dihapus. Ekspor dulu bagian yang dipakai sebagai video biasa, lalu impor hasilnya.');
  if (m.status !== 'ready' || !existsSync(mediaFile(m.id, 'proxy.mp4'))) throw new UserError(`Media "${m.name}" belum siap. Tunggu sampai selesai disiapkan.`, 409);
  const fps = exactFps(m.fps), at = (t: number) => Math.max(0, Math.min(m.frames - 1, Math.round(t * fps)));
  const a = at(o.start), b = at(o.end - 1 / fps);
  if (b - a < 1) throw new UserError('Potongannya terlalu pendek.');
  const had = known(m, o.model, a, b);
  if (!had && !matteReady()) throw new UserError(MATTE_HINT, 503, 'matte');
  const first = at(o.start - HANDLE), count = at(o.end + HANDLE) - first + 1, name = nameOf(o.model, first, count), title = `Memisahkan latar: ${m.name}`;
  // Tombol yang ditekan dua kali cukup menunggu pekerjaan yang sama.
  const same = listJobs().find((j) => j.mediaId === m.id && j.title === title && (j.result as { wanted?: string } | undefined)?.wanted === name && (j.status === 'queued' || j.status === 'running'));
  if (same) return same;
  if (!had && freeBytes() - (count / fps) * 1.5e6 < DISK_RESERVE) throw new UserError('Ruang disk hampir habis. Kosongkan sedikit, lalu coba lagi.', 507);
  return enqueue('analyze', title, { mediaId: m.id, result: { wanted: name } }, async (ctx) => {
    const matte = had ?? known(m, o.model, a, b) ?? await run(m, o.model, first, count, ctx);
    return { result: { matte } };
  });
}

async function run(m: Media, model: Matte['model'], first: number, count: number, { signal, progress }: JobContext): Promise<Made> {
  const fps = exactFps(m.fps), name = nameOf(model, first, count), proxy = mediaFile(m.id, 'proxy.mp4'), rate = rational(m.fps).join('/');
  const v = (await probe(proxy)).streams.find((s: { codec_type: string }) => s.codec_type === 'video') as { width: number; height: number }, w = even(v.width), h = even(v.height);
  const mask = mediaFile(m.id, `part.matte-${name}.mp4`), look = mediaFile(m.id, `part.matte-${name}.lihat.mp4`), seek = first > 0 ? ['-ss', ((first - 0.5) / fps).toFixed(6)] : [];
  const x264 = (crf: number, gop: number) => ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-g', String(gop), '-bf', '0', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart'];
  const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'], tone = 'scale=in_range=pc:out_range=tv,format=yuv420p';
  progress(0, 'Menyiapkan model');
  try {
    await worker({
      model, dir: MATTE_DIR, gpu: matteGpu() ? GPU_RUNTIME : null, w, h, count,
      decode: [FFMPEG, ...quiet, ...seek, '-i', proxy, '-an', '-frames:v', String(count), '-vf', `scale=${w}:${h}:in_color_matrix=bt709:in_range=tv:out_range=pc,format=bgr24`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'],
      encode: [FFMPEG, ...quiet.filter((x) => x !== '-nostdin'), '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', rate, '-i', 'pipe:0', '-vf', tone, '-an', ...x264(12, 30), '-video_track_timescale', '90000', mask],
    }, signal, (n, device) => progress((0.92 * n) / count, device === 'cpu' ? 'Memisahkan orang dari latar (tanpa GPU, lebih lama)' : 'Memisahkan orang dari latar'));
    progress(0.93, 'Menyiapkan preview');
    await new Promise<void>((ok, no) => {
      // Baris pemisah di antara gambar dan topeng mencegah warna saling merembes saat kepadatan warnanya dibagi dua.
      const chain = `[0:v]setpts=N/(${rate})/TB,scale=${w}:${h},format=yuv420p,pad=${w}:${h + MATTE_PAD}:0:0:gray,fillborders=bottom=${MATTE_PAD}:mode=smear[a];[1:v]setpts=N/(${rate})/TB,format=yuv420p[b];[a][b]vstack=shortest=1,setsar=1[v]`;
      const p = spawn(FFMPEG, [...quiet, ...seek, '-i', proxy, '-i', mask, '-filter_complex', chain, '-map', '[v]', '-an', '-r', rate, '-frames:v', String(count), ...x264(20, 15), look], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      const stop = () => p.kill();
      p.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
      signal.addEventListener('abort', stop, { once: true });
      p.on('error', no);
      p.on('close', (code) => { signal.removeEventListener('abort', stop); if (code === 0) ok(); else no(new Error(signal.aborted ? 'Dibatalkan' : `Preview tanpa latar gagal dibuat: ${err.trim()}`)); });
    });
    renameSync(mask, matteFile(m.id, name)); renameSync(look, matteFile(m.id, name, true));
  } finally { for (const f of [mask, look]) rmSync(f, { force: true }); }
  return { file: name, model, from: first / fps, to: (first + count) / fps };
}

/** Topeng satu gambar diam, sebagai PNG abu-abu. Gambarnya diulang beberapa kali karena model orang mengandalkan frame sebelumnya. */
export async function matteStill(picture: string, model: Matte['model'], w: number, h: number): Promise<Buffer> {
  if (!matteReady()) throw new UserError(MATTE_HINT, 409);
  const out = `${picture}.${model}.png`, quiet = ['-hide_banner', '-loglevel', 'error', '-y'], count = model === 'orang' ? 6 : 1;
  try {
    await worker({
      model, dir: MATTE_DIR, gpu: matteGpu() ? GPU_RUNTIME : null, w, h, count,
      decode: [FFMPEG, ...quiet, '-nostdin', '-loop', '1', '-i', picture, '-an', '-frames:v', String(count), '-vf', `scale=${w}:${h}:out_range=pc,format=bgr24`, '-f', 'rawvideo', '-'],
      encode: [FFMPEG, ...quiet, '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', '30', '-i', 'pipe:0', '-vf', `select=eq(n\\,${count - 1})`, '-frames:v', '1', '-update', '1', out],
    }, new AbortController().signal, () => {});
    return readFileSync(out);
  } catch (e) {
    if ((e as Error).message !== NOBODY[model]) throw e;
    throw new UserError(model === 'orang' ? 'Tidak ada orang yang jelas di gambar ini. Pilih “Benda lain”, atau gambar yang orangnya lebih dekat ke kamera.' : 'Tidak ada benda yang menonjol di gambar ini. Pilih gambar yang bendanya lebih dekat ke kamera.');
  } finally { rmSync(out, { force: true }); }
}

const NOBODY: Record<Matte['model'], string> = {
  orang: 'Tidak ada orang yang terlihat di bagian ini, jadi gambarnya tidak diubah. Untuk hewan, benda, atau orang yang jauh, pilih cara Teliti.',
  teliti: 'Tidak ada benda utama yang menonjol di bagian ini, jadi gambarnya tidak diubah. Coba bagian lain yang bendanya lebih dekat ke kamera.',
};
/** Skrip Python sekali jalan: modelnya besar, jadi tidak dibiarkan menetap di memori. */
function worker(o: { model: Matte['model'] } & Record<string, unknown>, signal: AbortSignal, tick: (done: number, device: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(PYTHON, ['-I', '-X', 'utf8', join(ROOT, 'scripts', 'matte_worker.py'), JSON.stringify(o)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    let text = '', err = '', device = '', fail = '', ok = false, empty = false;
    const kill = () => p.kill();
    p.stdout.on('data', (d) => {
      const lines = (text + d).split('\n');
      text = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('{')) continue;
        const x = JSON.parse(line) as { device?: string; done?: number; ok?: boolean; empty?: boolean; error?: string };
        device = x.device ?? device; fail = x.error ?? fail; ok ||= !!x.ok; empty ||= !!x.empty;
        if (x.done || x.device) tick(x.done ?? 0, device);
      }
    });
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    signal.addEventListener('abort', kill, { once: true });
    process.on('exit', kill);
    const end = (e?: Error) => { signal.removeEventListener('abort', kill); process.off('exit', kill); if (e) reject(e); else resolve(); };
    p.on('error', end);
    p.on('close', () => end(signal.aborted ? new Error('Dibatalkan') : empty ? new UserError(NOBODY[o.model]) : ok ? undefined : new Error(`Latar gagal dipisahkan. ${/memory|alloc|8007000E|887A/i.test(fail + err) ? 'Memori GPU atau RAM tidak cukup: tutup aplikasi lain, lalu coba lagi.' : (fail || err.trim()).slice(-300)}`)));
  });
}
