/** Urutan foto menjadi video timelapse. Foto dibaca satu per satu, jadi ratusan foto besar tidak memenuhi memori. */
import { existsSync, renameSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { Job } from '../../shared/project.ts';
import { importFile } from '../media.ts';
import { UserError } from './errors.ts';
import { ffmpeg, probe } from './ffmpeg.ts';
import { encoderArgs } from './gpu.ts';
import { enqueue } from './jobs.ts';
import { DIR, DISK_RESERVE, freeBytes } from './paths.ts';

const DECODER: Record<string, string> = { '.jpg': 'mjpeg', '.jpeg': 'mjpeg', '.png': 'png', '.webp': 'webp', '.bmp': 'bmp' };
const order = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });
export const byName = (a: string, b: string) => order.compare(basename(a), basename(b));

export interface Sequence { dir: string; count: number; first: string; last: string; paths: string[] }
/** Deretan foto yang namanya berurutan (IMG_0001, IMG_0002, ...) di satu folder. Beberapa foto lepas tidak dianggap timelapse. */
export function sequences(paths: readonly string[], least = 12): Sequence[] {
  const groups = new Map<string, string[]>();
  for (const p of paths) {
    const m = /^(.*?)(\d+)$/.exec(basename(p, extname(p)));
    if (!m || !DECODER[extname(p).toLowerCase()]) continue;
    const key = `${dirname(p)}|${m[1]}|${extname(p).toLowerCase()}`, list = groups.get(key);
    if (list) list.push(p); else groups.set(key, [p]);
  }
  return [...groups.values()].filter((l) => l.length >= least).map((l) => { const list = [...l].sort(byName); return { dir: dirname(list[0]!), count: list.length, first: basename(list[0]!), last: basename(list.at(-1)!), paths: list }; }).sort((a, b) => b.count - a.count);
}

export interface TimelapseOptions { /** foto per detik */ rate: number; /** ratakan terang yang berkedip antarfoto */ even?: boolean; name?: string; folder?: string }
export async function timelapse(input: readonly string[], o: TimelapseOptions): Promise<Job> {
  const paths = [...input].sort(byName), kinds = new Set(paths.map((p) => DECODER[extname(p).toLowerCase()]));
  if (paths.length < 2) throw new UserError('Timelapse butuh minimal 2 foto.');
  if (kinds.has(undefined)) throw new UserError('Timelapse hanya bisa dibuat dari foto JPG, PNG, WebP, atau BMP.');
  if (kinds.size > 1) throw new UserError('Semua foto untuk satu timelapse harus sejenis, misalnya JPG semua.');
  const gone = paths.find((p) => !existsSync(p));
  if (gone) throw new UserError(`Foto ${basename(gone)} tidak ada lagi di ${dirname(gone)}.`, 404);
  const first = (await probe(paths[0]!)).streams.find((s: any) => s.codec_type === 'video');
  if (!first) throw new UserError(`${basename(paths[0]!)} tidak bisa dibaca sebagai foto.`);
  const k = Math.min(1, 3840 / Math.max(first.width, first.height)), even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2), w = even(first.width), h = even(first.height);
  // Foto yang lebih jarang dari 24 per detik ditampilkan berulang, supaya videonya tetap mulus dipakai bersama klip lain.
  const fps = o.rate <= 30 ? 30 : 60, frames = Math.ceil((paths.length / o.rate) * fps), title = o.name?.trim() || `Timelapse ${basename(dirname(paths[0]!))}`;
  if (freeBytes() - (w * h * 0.24 * frames) / 8 < DISK_RESERVE) throw new UserError('Ruang disk tidak cukup untuk membuat timelapse ini. Kosongkan ruang dulu.', 507);
  return enqueue('convert', title, {}, async ({ signal, progress }) => {
    let file = join(DIR.uploads, `${title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80)}.mp4`);
    for (let i = 2; existsSync(file); i++) file = join(DIR.uploads, `${title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80)} (${i}).mp4`);
    const part = `${file}.part.mp4`;
    try {
      await ffmpeg({
        signal,
        args: ['-f', 'image2pipe', '-framerate', String(o.rate), '-c:v', [...kinds][0]!, '-i', 'pipe:0',
          '-vf', `${o.even ? 'deflicker=size=10:mode=pm,' : ''}scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos:out_color_matrix=bt709:out_range=tv,crop=${w}:${h},setsar=1,fps=${fps},format=yuv420p`, ...await encoderArgs(w, h, 'high', fps), '-movflags', '+faststart', part],
        input: (async function* () { for (const p of paths) yield await readFile(p); })(),
        onProgress: (sec) => progress(Math.min(0.99, (sec * fps) / frames), `Menyusun ${paths.length} foto`),
      });
      renameSync(part, file);
    } finally { rmSync(part, { force: true }); }
    const m = await importFile(file, { name: basename(file), ...(o.folder && { folder: o.folder }) });
    return { mediaId: m.id, result: { mediaId: m.id, photos: paths.length, seconds: paths.length / o.rate } };
  });
}
