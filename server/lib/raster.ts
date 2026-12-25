/** Gambar pembantu (teks, gradasi, topeng sudut membulat) yang dibuat dengan Skia. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { captionWords, wordTimes } from '../../shared/layers.ts';
import type { CaptionItem, Captions, ImageOverlay, TextOverlay } from '../../shared/project.ts';
import { drawCaption, drawText, measureText, type TextContext } from '../../shared/text.ts';
import { useFont } from './fonts.ts';
import { DIR, RENDER_VERSION } from './paths.ts';

const dir = join(DIR.render, 'img');
mkdirSync(dir, { recursive: true });

async function cached(key: unknown, make: () => Promise<Buffer> | Buffer): Promise<string> {
  const file = join(dir, `${createHash('sha1').update(JSON.stringify([RENDER_VERSION, key])).digest('hex').slice(0, 20)}.png`);
  if (!existsSync(file)) { writeFileSync(`${file}.tmp`, await make()); renameSync(`${file}.tmp`, file); }
  return file;
}
/** Gambar yang dikirim ke GPU sebagai nv12 harus berukuran genap. */
const even = (v: number) => Math.max(2, Math.ceil(v / 2) * 2);
/** Simpan teks bantu untuk FFmpeg (susunan filter, daftar gambar); isi yang sama memakai file yang sama. */
export function scriptFile(text: string): string {
  const file = join(dir, `${createHash('sha1').update(text).digest('hex').slice(0, 20)}.txt`);
  if (!existsSync(file)) { writeFileSync(`${file}.tmp`, text); renameSync(`${file}.tmp`, file); }
  return file;
}
export interface Sprite { file: string; x: number; y: number; width: number; height: number }

/** Teks dirender hanya sebesar kotaknya + ruang bayangan. x,y = posisi pojok kiri atas di kanvas. */
export async function textSprite(o: TextOverlay, w: number, h: number): Promise<Sprite> {
  useFont(o.font);
  const probe = createCanvas(8, 8).getContext('2d') as unknown as TextContext;
  const b = measureText(probe, o, w, h), pad = Math.ceil(b.fontSize * 0.5);
  const x = Math.floor(b.x - pad), y = Math.floor(b.y - pad), width = even(b.width + pad * 2), height = even(b.height + pad * 2);
  const { id: _i, start: _s, duration: _d, animIn: _a, animOut: _b, opacity: _o, ...look } = o;
  const file = await cached(['teks', look, w, h], () => {
    const c = createCanvas(width, height), ctx = c.getContext('2d');
    ctx.translate(-x, -y);
    drawText(ctx as unknown as TextContext, o, w, h);
    return c.toBuffer('image/png');
  });
  return { file, x, y, width, height };
}
export async function imageSprite(o: ImageOverlay, path: string, w: number, h: number): Promise<Sprite> {
  const img = await loadImage(path);
  const width = even(o.width * w), height = even((o.width * w * img.height) / img.width);
  const file = await cached(['gambar', path, width, height, o.radius], () => {
    const c = createCanvas(width, height), ctx = c.getContext('2d');
    if (o.radius > 0) { ctx.beginPath(); ctx.roundRect(0, 0, width, height, o.radius * Math.min(width, height)); ctx.clip(); }
    ctx.drawImage(img, 0, 0, width, height);
    return c.toBuffer('image/png');
  });
  return { file, x: Math.round(o.x * w - width / 2), y: Math.round(o.y * h - height / 2), width, height };
}
/**
 * Teks otomatis sepanjang t0..t1 sebagai daftar gambar (demuxer concat) selebar layar.
 * Satu gambar per perubahan tulisan, jadi panjang video tidak memengaruhi jumlah gambar.
 */
export async function captionStrip(c: Captions, items: readonly CaptionItem[], t0: number, t1: number, w: number, h: number): Promise<{ file: string; y: number; height: number }> {
  if (c.font) useFont(c.font);
  const probe = createCanvas(8, 8).getContext('2d') as unknown as TextContext;
  const boxes = items.map((x) => drawCaption(probe, c, x.text, 0, w, h)), pad = c.size * Math.min(w, h);
  const top = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - pad)), bottom = Math.min(h, Math.ceil(Math.max(...boxes.map((b) => b.y + b.height)) + pad)), height = Math.max(2, Math.ceil((bottom - top) / 2) * 2);
  const look = [c.style, ...(c.font ? [c.font] : []), c.size, c.y, c.color, c.accent, w, h, top, height];
  const image = (text: string, word: number) => cached(['caption', look, text, word], () => {
    const k = createCanvas(w, height), ctx = k.getContext('2d');
    ctx.translate(0, -top);
    if (text) drawCaption(ctx as unknown as TextContext, c, text, word, w, h);
    return k.toBuffer('image/png');
  });
  // Titik ganti tulisan: awal/akhir teks, dan tiap kata pada gaya "sorot".
  const cuts = new Set([t0, t1]);
  for (const x of items) for (const t of [x.start, x.end, ...(c.style === 'sorot' ? wordTimes(x) : [])]) if (t > t0 && t < t1) cuts.add(t);
  const at = [...cuts].sort((a, b) => a - b), lines = ['ffconcat version 1.0'];
  for (let i = 0; i < at.length - 1; i++) {
    const mid = (at[i]! + at[i + 1]!) / 2, x = items.findLast((k) => mid >= k.start && mid < k.end);
    const word = x && c.style === 'sorot' ? Math.max(0, wordTimes(x).findLastIndex((t) => t <= mid)) : 0;
    const file = await image(x && captionWords(x.text).length ? x.text : '', word);
    lines.push(`file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`, 'option framerate 1000', `duration ${(at[i + 1]! - at[i]!).toFixed(6)}`);
  }
  // Gambar terakhir ditulis sekali lagi supaya durasinya ikut terbaca.
  lines.push(lines.findLast((l) => l.startsWith('file '))!, 'option framerate 1000');
  return { file: scriptFile(lines.join('\n')), y: top, height };
}
/** Sudut CSS: 180 = dari atas ke bawah. */
export const gradientImage = (from: string, to: string, angle: number, w: number, h: number) => cached(['gradasi', from, to, angle, w, h], () => {
  const c = createCanvas(w, h), ctx = c.getContext('2d'), a = (angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a);
  const l = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
  const g = ctx.createLinearGradient(w / 2 - dx * l, h / 2 - dy * l, w / 2 + dx * l, h / 2 + dy * l);
  g.addColorStop(0, from); g.addColorStop(1, to);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  return c.toBuffer('image/png');
});
export const coverImage = (path: string, w: number, h: number) => cached(['latar', path, w, h], async () => {
  const img = await loadImage(path), c = createCanvas(w, h), s = Math.max(w / img.width, h / img.height);
  c.getContext('2d').drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
  return c.toBuffer('image/png');
});
export const maskImage = (w: number, h: number, radius: number) => cached(['topeng', w, h, radius], () => {
  const c = createCanvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(0, 0, w, h, radius * Math.min(w, h)); ctx.fill();
  return c.toBuffer('image/png');
});
