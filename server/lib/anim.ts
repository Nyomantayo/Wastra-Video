/** Membaca gambar bergerak. GIF dan APNG diurai FFmpeg; WebP bergerak belum bisa dibuka FFmpeg 8, jadi wadahnya diurai sendiri dan tiap gambarnya dibuka Skia. */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { ANIM_GAP, animCell, animSheets, type Anim } from '../../shared/anim.ts';
import type { Media } from '../../shared/project.ts';
import { UserError } from './errors.ts';
import { ffmpeg, probeFrames } from './ffmpeg.ts';
import { mediaFile } from './mediadata.ts';
import { DIR } from './paths.ts';
import { makeOnce } from './raster.ts';

export type AnimKind = 'gif' | 'apng' | 'webp';
/** Lebih dari ini hampir pasti potongan video: gambarnya dijarangkan, lamanya tetap. */
const MAX_FRAMES = 600;

/** Jenis gambar bergerak dari isinya, bukan dari nama file (banyak stiker .png dan .webp yang sebenarnya bergerak). */
export function animKind(path: string): AnimKind | null {
  const head = Buffer.alloc(1 << 16), fd = openSync(path, 'r');
  let n: number;
  try { n = readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
  const text = (a: number, b: number) => head.toString('latin1', a, b);
  if (/^GIF8[79]a/.test(text(0, 6))) return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 16) === 'WEBPVP8X') return head[20]! & 2 ? 'webp' : null;
  if (text(1, 4) !== 'PNG') return null;
  for (let at = 8; at + 8 < n; at += 12 + head.readUInt32BE(at)) { const kind = text(at + 4, at + 8); if (kind === 'acTL') return 'apng'; if (kind === 'IDAT') return null; }
  return null;
}

export interface WebpFrame { x: number; y: number; width: number; height: number; delay: number; /** ditimpa apa adanya, bukan ditumpuk */ replace: boolean; /** daerahnya dikosongkan sebelum gambar berikutnya */ clear: boolean; file: Buffer }
/** Urai wadah WebP (RIFF): tiap ANMF dibungkus ulang menjadi file WebP diam yang utuh. */
export function readWebp(b: Buffer): { width: number; height: number; frames: WebpFrame[] } {
  const chunks = function* (from: number, to: number) { for (let at = from; at + 8 <= to;) { const size = b.readUInt32LE(at + 4), end = Math.min(to, at + 8 + size); yield { name: b.toString('latin1', at, at + 4), at, from: at + 8, end }; at = at + 8 + size + (size & 1); } };
  const frames: WebpFrame[] = [];
  let width = 0, height = 0;
  for (const c of chunks(12, b.length)) {
    if (c.name === 'VP8X') { width = b.readUIntLE(c.from + 4, 3) + 1; height = b.readUIntLE(c.from + 7, 3) + 1; }
    if (c.name !== 'ANMF' || c.end - c.from < 16) continue;
    const w = b.readUIntLE(c.from + 6, 3) + 1, h = b.readUIntLE(c.from + 9, 3) + 1, flags = b[c.from + 15]!, inner = [...chunks(c.from + 16, c.end)].filter((x) => ['ALPH', 'VP8 ', 'VP8L'].includes(x.name));
    const body = Buffer.concat(inner.flatMap((x) => { const part = b.subarray(x.at, x.end); return part.length & 1 ? [part, Buffer.alloc(1)] : [part]; }));
    const head = Buffer.alloc(30);
    head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(22 + body.length, 4); head.write('WEBPVP8X', 8, 'latin1'); head.writeUInt32LE(10, 16);
    head[20] = inner.some((x) => x.name !== 'VP8 ') ? 0x10 : 0; head.writeUIntLE(w - 1, 24, 3); head.writeUIntLE(h - 1, 27, 3);
    frames.push({ x: b.readUIntLE(c.from, 3) * 2, y: b.readUIntLE(c.from + 3, 3) * 2, width: w, height: h, delay: b.readUIntLE(c.from + 12, 3), replace: !!(flags & 2), clear: !!(flags & 1), file: Buffer.concat([head, body]) });
  }
  return { width, height, frames };
}

/** Browser menampilkan gambar yang lamanya 10 ms ke bawah selama 100 ms; banyak GIF lama mengandalkan itu. */
const delayOf = (ms: number) => (ms <= 10 ? 100 : Math.round(ms));
/** Gambar yang dipakai dan lamanya, sesudah dijarangkan. */
function thin(delays: number[]): { step: number; delays: number[] } {
  const step = Math.ceil(delays.length / MAX_FRAMES), out: number[] = [];
  delays.forEach((d, i) => { if (i % step) out[out.length - 1]! += d; else out.push(d); });
  return { step, delays: out };
}
/** Ukuran dan jumlah gambar, tanpa membuka isinya. */
export async function animInfo(path: string, kind: AnimKind): Promise<{ width: number; height: number; delays: number[] }> {
  if (kind === 'webp') { const w = readWebp(readFileSync(path)); return { width: w.width, height: w.height, delays: w.frames.map((f) => delayOf(f.delay)) }; }
  const info = await probeFrames(path, kind), at = info.packets.map((p) => Number(p.pts_time) || 0), s = info.streams[0];
  if (!s?.width) throw new UserError('Gambar bergerak ini tidak bisa dibaca. Filenya mungkin rusak.');
  return { width: s.width, height: s.height, delays: at.map((t, i) => delayOf(1000 * (i + 1 < at.length ? at[i + 1]! - t : Number(info.packets[i]!.duration_time) || (at[i]! - (at[i - 1] ?? at[i]!)) || 0.1))) };
}

const POSTER = 'poster.png', sheetName = (i: number) => `anim-${i}.png`;
/** Gambar diam pengganti: dipakai bila gambar bergerak menjadi klip, latar, atau gambar kecil di daftar media. */
export function pictureOf(m: Pick<Media, 'id' | 'path' | 'kind'>): string {
  const poster = mediaFile(m.id, POSTER);
  return m.kind === 'image' && /\.(gif|a?png|webp)$/i.test(m.path) && existsSync(poster) ? poster : m.path;
}
export const animSheet = (id: string, i: number) => mediaFile(id, sheetName(i));

/** Menyusun semua gambar ke lembar-lembar PNG di folder media dan membuat gambar diamnya. Hasil null = isinya hanya satu gambar. */
export async function prepareAnim(id: string, path: string, kind: AnimKind, report: (p: number) => void): Promise<Anim | null> {
  const info = await animInfo(path, kind), { step, delays } = thin(info.delays), a: Anim = { ...animSheets(info.width, info.height, delays.length), delays };
  const part = (name: string) => mediaFile(id, `part.${name}`);
  if (kind === 'webp') await webpSheets(path, a, step, (i) => part(sheetName(i)), report);
  else await ffmpeg({ args: ['-f', kind, '-i', path, '-an', '-fps_mode', 'passthrough', '-vf', `${step > 1 ? `select='not(mod(n,${step}))',` : ''}format=rgba,scale=${a.width}:${a.height}:flags=${a.width < info.width ? 'area' : 'neighbor'},pad=${a.width + ANIM_GAP}:${a.height + ANIM_GAP}:1:1:color=black@0,tile=${a.cols}x${a.rows}:color=black@0`, '-start_number', '0', part('anim-%d.png')] });
  for (let i = 0; i < a.sheets; i++) renameSync(part(sheetName(i)), animSheet(id, i));
  // Gambar pertama stiker sering masih kosong, jadi dipilih gambar yang paling terisi.
  forgetSheets(id);
  writeFileSync(part(POSTER), await poster(id, a));
  renameSync(part(POSTER), mediaFile(id, POSTER));
  return delays.length > 1 ? a : null;
}

async function webpSheets(path: string, a: Anim, step: number, part: (i: number) => string, report: (p: number) => void): Promise<void> {
  const { width, height, frames } = readWebp(readFileSync(path)), whole = createCanvas(width, height), on = whole.getContext('2d'), sheet = createCanvas(a.cols * (a.width + ANIM_GAP), a.rows * (a.height + ANIM_GAP)), to = sheet.getContext('2d');
  to.imageSmoothingQuality = 'high';
  for (const [i, f] of frames.entries()) {
    const img = await loadImage(f.file);
    if (f.replace) on.clearRect(f.x, f.y, f.width, f.height);
    on.drawImage(img, f.x, f.y);
    if (i % step === 0) {
      const n = i / step, c = animCell(a, n);
      to.drawImage(whole, c.x, c.y, a.width, a.height);
      if ((n + 1) % (a.cols * a.rows) === 0 || i + step >= frames.length) { writeFileSync(part(c.sheet), await sheet.encode('png')); to.clearRect(0, 0, sheet.width, sheet.height); report((i + 1) / frames.length); }
    }
    if (f.clear) on.clearRect(f.x, f.y, f.width, f.height);
  }
}
async function poster(id: string, a: Anim): Promise<Buffer> {
  const n = a.delays.length, tries = [...new Set([0, 1, 2, 3, 4].map((k) => Math.round(((n - 1) * k) / 4)))], c = createCanvas(a.width, a.height), ctx = c.getContext('2d');
  let best = 0, most = -1;
  const put = async (i: number) => { const at = animCell(a, i), img = await openSheet(id, at.sheet); ctx.clearRect(0, 0, a.width, a.height); ctx.drawImage(img, at.x, at.y, a.width, a.height, 0, 0, a.width, a.height); };
  for (const i of tries) {
    await put(i);
    const d = ctx.getImageData(0, 0, a.width, a.height).data;
    let sum = 0;
    for (let k = 3; k < d.length; k += 4 * 7) sum += d[k]!;
    if (sum > most * 1.02) { most = sum; best = i; }
  }
  await put(best);
  return c.encode('png');
}

/** Lembar yang warnanya sudah diubah, dengan filter yang sama seperti gambar tempelan diam. */
export function tintedSheet(file: string, table: string): Promise<string> {
  const to = join(DIR.render, 'img', `${createHash('sha1').update(`${file} ${statSync(file).mtimeMs} ${table}`).digest('hex').slice(0, 20)}.png`), part = to.replace('.png', '.part.png');
  return makeOnce(to, async () => { await ffmpeg({ args: ['-i', file, '-frames:v', '1', '-vf', `format=gbrapf32le,lut3d=file=${table}:interp=trilinear,format=rgba`, '-update', '1', part] }); renameSync(part, to); });
}
/** Lembar yang sedang dipakai ditahan sebentar: satu lembar besar perlu puluhan milidetik untuk dibuka. */
const open = new Map<string, Promise<Image>>();
export function openSheet(id: string, i: number): Promise<Image> {
  const file = animSheet(id, i), had = open.get(file) ?? loadImage(file);
  open.delete(file);
  open.set(file, had);
  had.catch(() => open.delete(file));
  if (open.size > 6) open.delete(open.keys().next().value!);
  return had;
}
function forgetSheets(id: string): void { for (let i = 0; open.delete(animSheet(id, i)); i++); }
