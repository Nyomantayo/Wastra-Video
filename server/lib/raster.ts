/** Gambar pembantu (teks, gradasi, topeng sudut membulat) yang dibuat dengan Skia. */
import { createHash } from 'node:crypto';
import { existsSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { animCell, animFrame, type Anim } from '../../shared/anim.ts';
import { captionAt, captionShown, captionWords, wordTimes } from '../../shared/layers.ts';
import type { Pen } from '../../shared/pen.ts';
import type { CaptionItem, Captions, Cutout, ImageOverlay, ShapeOverlay, TextOverlay } from '../../shared/project.ts';
import type { Live } from '../../shared/route.ts';
import { shadowAt, type Box } from '../../shared/shadow.ts';
import { maskLines, trace } from '../../shared/shapes.ts';
import { shapeSheet, textSheet, type Sheet } from '../../shared/sheet.ts';
import { captionByWord, captionKey, captionMoves, drawCaption, type TextContext } from '../../shared/text.ts';
import { useFont } from './fonts.ts';
import { DIR, RENDER_VERSION } from './paths.ts';

const dir = () => join(DIR.render, 'img');

const making = new Map<string, Promise<string>>();
/** Gambar yang diminta beberapa render sekaligus dibuat satu kali: di Windows, file yang sudah dibuka FFmpeg tidak bisa ditimpa lagi. */
export function makeOnce(file: string, make: () => Promise<void>): Promise<string> {
  const busy = making.get(file);
  if (busy || existsSync(file)) return busy ?? Promise.resolve(file);
  const run = make().then(() => file).finally(() => making.delete(file));
  making.set(file, run);
  return run;
}
function cached(key: unknown, make: () => Promise<Buffer> | Buffer): Promise<string> {
  const file = join(dir(), `${createHash('sha1').update(JSON.stringify([RENDER_VERSION, key])).digest('hex').slice(0, 20)}.png`);
  return makeOnce(file, async () => { writeFileSync(`${file}.tmp`, await make()); renameSync(`${file}.tmp`, file); });
}
/** Gambar yang dikirim ke GPU sebagai nv12 harus berukuran genap. */
const even = (v: number) => Math.max(2, Math.ceil(v / 2) * 2);
/** Simpan teks bantu untuk FFmpeg (susunan filter, daftar gambar); isi yang sama memakai file yang sama. */
export function scriptFile(text: string): string {
  const file = join(dir(), `${createHash('sha1').update(text).digest('hex').slice(0, 20)}.txt`);
  if (!existsSync(file)) { writeFileSync(`${file}.tmp`, text); renameSync(`${file}.tmp`, file); }
  return file;
}
/** Gambar yang berubah selama tampil: `pictures` menghasilkan piksel RGBA (sudah dikali alfa) berurutan, `when` = rumus setpts nomor frame hasil dari nomor gambar N. */
export interface Stream { when: string; pictures: () => Generator<Uint8Array> }
export interface Sprite { file: string; x: number; y: number; width: number; height: number; stream?: Stream }
/** Bagian potongan video yang sedang dirender: detik ke-`local` overlay pada frame pertama, laju, dan jumlah frame. */
export interface Span { local: number; fps: number; count: number }

const pen = (c: SKRSContext2D) => c as unknown as Pen;
const probe = () => pen(createCanvas(8, 8).getContext('2d'));
/** Jumlah sambungan waktu dalam rumus setpts; lebih dari ini gambar pendek dikirim berulang saja. */
const MAX_BENDS = 120;
/** Hanya gambar yang benar-benar berbeda yang digambar dan dikirim; selebihnya digandakan di GPU. */
export function streamOf(width: number, height: number, at: readonly { frame: number; draw: (c: SKRSContext2D) => void }[], count: number): Stream {
  const runs = at.map((x, i) => ({ ...x, length: (at[i + 1]?.frame ?? count) - (i ? x.frame : 0) }));
  let least = 4;
  while (runs.filter((r) => r.length >= least).length > MAX_BENDS) least *= 2;
  const bends: string[] = [];
  let n = 0;
  for (const r of runs) { if (r.length >= least) { bends.push(`gt(N,${n})*${r.length - 1}`); n++; } else n += r.length; }
  return {
    when: ['N', ...bends].join('+'),
    *pictures() {
      const c = createCanvas(width, height), ctx = c.getContext('2d');
      for (const r of runs) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.save(); r.draw(ctx); ctx.restore();
        // Gambar kecil antre di memori Node saat kanvasnya sudah dipakai untuk gambar berikutnya, jadi harus disalin.
        const raw = c.data(), bytes = raw.length < 1 << 20 ? Buffer.from(raw) : raw;
        for (let k = r.length >= least ? 1 : r.length; k > 0; k--) yield bytes;
      }
    },
  };
}
/** Lembar gambar -> satu PNG bila isinya diam sepanjang potongan ini, atau aliran gambar bila berubah. */
async function sheetSprite(s: Sheet, look: unknown, at: Span, duration: number): Promise<Sprite> {
  const { x, y, width, height } = s, seen: { frame: number; key: string; local: number }[] = [];
  for (let j = 0; j < at.count; j++) {
    const local = at.local + j / at.fps;
    if (local < 0 || local >= duration) continue;
    const key = s.key(local);
    if (seen.at(-1)?.key !== key) seen.push({ frame: j, key, local });
  }
  const draw = (local: number) => (c: SKRSContext2D) => { c.translate(-x, -y); s.paint(pen(c), local); };
  if (seen.length > 1) return { file: '', x, y, width, height, stream: streamOf(width, height, seen.map((k) => ({ frame: k.frame, draw: draw(k.local) })), at.count) };
  const only = seen[0] ?? { key: s.key(duration / 2), local: duration / 2 };
  const file = await cached(['lembar', look, width, height, only.key], () => {
    const c = createCanvas(width, height);
    draw(only.local)(c.getContext('2d'));
    return c.toBuffer('image/png');
  });
  return { file, x, y, width, height };
}
/** Pengaturan yang tidak mengubah gambarnya sendiri, hanya letak dan waktunya. */
const still = ({ id: _i, start: _s, opacity: _o, keys: _k, anchor: _a, group: _g, groupName: _n, blend: _b, loop: _l, loopTime: _t, ...look }: TextOverlay | ShapeOverlay) => look;

/** Teks dirender hanya sebesar kotaknya + ruang bayangan. x,y = posisi pojok kiri atas di kanvas. */
export function textSprite(o: TextOverlay, w: number, h: number, at: Span, live?: Live | null): Promise<Sprite> {
  useFont(o.font);
  if (o.accent?.font) useFont(o.accent.font);
  return sheetSprite(textSheet(probe(), o, w, h, live), ['teks', still(o), w, h, ...(live ? [live.route] : [])], at, o.duration);
}
export const shapeSprite = (o: ShapeOverlay, w: number, h: number, total: number, at: Span, part: 'all' | 'hole' | 'edge' = 'all', live?: Live | null): Promise<Sprite> => {
  if (live) useFont('Poppins');
  return sheetSprite(shapeSheet(o, w, h, total, part, live), ['bentuk', part, still(o), w, h, ...(live ? [live.route] : [])], at, o.duration);
};

/** Potong kanvas mengikuti bentuk; bentuk 'none' memakai sudut membulat. */
function cut(c: SKRSContext2D, mask: Cutout, radius: number, w: number, h: number): void {
  c.beginPath();
  if (mask === 'none') c.roundRect(0, 0, w, h, radius * Math.min(w, h));
  else { c.save(); c.translate(w / 2, h / 2); trace(pen(c), [{ p: maskLines(mask, w, h), closed: true }]); c.restore(); }
}
/** Gambar bergerak: tiap frame mengambil kotaknya dari lembar yang sama dengan preview. `sheet` membuka lembar ke-n (warnanya sudah diubah bila perlu). */
export async function animSprite(o: ImageOverlay, a: Anim, sheet: (n: number) => Promise<Image>, w: number, h: number, at: Span): Promise<Sprite> {
  const width = even(o.width * w), height = even((o.width * w * a.height) / a.width), seen: { frame: number; cell: ReturnType<typeof animCell> }[] = [], sheets = new Map<number, Image>();
  let last = -1;
  for (let j = 0; j < at.count; j++) {
    const local = at.local + j / at.fps;
    if (local < 0 || local >= o.duration) continue;
    const i = animFrame(a, local, o);
    if (i !== last) seen.push({ frame: j, cell: animCell(a, i) });
    last = i;
  }
  if (!seen.length) seen.push({ frame: 0, cell: animCell(a, 0) });
  for (const { cell } of seen) if (!sheets.has(cell.sheet)) sheets.set(cell.sheet, await sheet(cell.sheet));
  const draw = ({ sheet: n, x, y }: ReturnType<typeof animCell>) => (ctx: SKRSContext2D) => { place(ctx, o, width, height); ctx.drawImage(sheets.get(n)!, x, y, a.width, a.height, 0, 0, width, height); };
  return { file: '', x: Math.round(o.x * w - width / 2), y: Math.round(o.y * h - height / 2), width, height, stream: streamOf(width, height, seen.map((k) => ({ frame: k.frame, draw: draw(k.cell) })), at.count) };
}
/** Bentuk potongan dan cermin gambar tempelan. */
function place(ctx: SKRSContext2D, o: ImageOverlay, width: number, height: number): void {
  if (o.radius > 0 || o.mask !== 'none') { cut(ctx, o.mask, o.radius, width, height); ctx.clip(); }
  if (o.flipX || o.flipY) { ctx.translate(o.flipX ? width : 0, o.flipY ? height : 0); ctx.scale(o.flipX ? -1 : 1, o.flipY ? -1 : 1); }
}
export async function imageSprite(o: ImageOverlay, path: string, w: number, h: number): Promise<Sprite> {
  const img = await loadImage(path);
  const width = even(o.width * w), height = even((o.width * w * img.height) / img.width);
  const file = await cached(['gambar', path, statSync(path).mtimeMs, width, height, o.radius, o.mask, o.flipX, o.flipY], () => {
    const c = createCanvas(width, height), ctx = c.getContext('2d');
    place(ctx, o, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return c.toBuffer('image/png');
  });
  return { file, x: Math.round(o.x * w - width / 2), y: Math.round(o.y * h - height / 2), width, height };
}
/** Topeng bentuk untuk video kecil (alfa penuh = terlihat), atau garis tepinya sebagai gambar tembus pandang. */
export const maskSprite = (mask: Cutout, w: number, h: number, border?: { color: string; width: number }) => cached(['bentuk video', mask, w, h, border ?? 0], () => {
  const c = createCanvas(w, h), ctx = c.getContext('2d');
  cut(ctx, mask, 0, w, h);
  // Garis tepi berada di dalam bentuknya: tebalnya digandakan karena separuh luarnya terpotong.
  if (border) { ctx.clip(); ctx.lineJoin = 'round'; ctx.lineWidth = border.width * Math.min(w, h) * 2; ctx.strokeStyle = border.color; ctx.stroke(); }
  else { ctx.fillStyle = '#fff'; ctx.fill(); }
  return c.toBuffer('image/png');
});
/**
 * Teks otomatis sepanjang t0..t1 sebagai daftar gambar (demuxer concat) selebar layar.
 * Satu gambar per perubahan tulisan, jadi panjang video tidak memengaruhi jumlah gambar.
 */
export async function captionStrip(c: Captions, items: readonly CaptionItem[], t0: number, t1: number, w: number, h: number, span: Pick<Span, 'fps' | 'count'>): Promise<{ file: string; y: number; height: number; stream?: Stream }> {
  if (c.font) useFont(c.font);
  const shown = items.map((x) => captionShown(c, x)), boxes = shown.map((x) => drawCaption(probe(), c, x.item.text, 0, w, h, undefined, x.below)), pad = c.size * Math.min(w, h);
  const top = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - pad)), bottom = Math.min(h, Math.ceil(Math.max(...boxes.map((b) => b.y + b.height)) + pad)), height = Math.max(2, Math.ceil((bottom - top) / 2) * 2);
  if (captionMoves(c.style)) {
    const own = { ...c, items: [...items] }, seen: { frame: number; key: string; draw: (k: SKRSContext2D) => void }[] = [];
    for (let j = 0; j < span.count; j++) {
      const now = captionAt(own, t0 + j / span.fps), key = now && captionWords(now.item.text).length ? `${now.item.id} ${captionKey(c.style, now.word, now.now)}` : '';
      if (seen.at(-1)?.key !== key) seen.push({ frame: j, key, draw: (k) => { if (!key) return; k.translate(0, -top); drawCaption(k as unknown as TextContext, c, now!.item.text, now!.word, w, h, now!.now, now!.below); } });
    }
    return { file: '', y: top, height, stream: streamOf(w, height, seen, span.count) };
  }
  const look = [c.style, ...(c.font ? [c.font] : []), c.size, c.y, c.color, c.accent, w, h, top, height];
  const image = (text: string, word: number, below = '') => cached(['caption', look, text, word, ...(below ? [below] : [])], () => {
    const k = createCanvas(w, height), ctx = k.getContext('2d');
    ctx.translate(0, -top);
    if (text) drawCaption(ctx as unknown as TextContext, c, text, word, w, h, undefined, below);
    return k.toBuffer('image/png');
  });
  // Titik ganti tulisan: awal/akhir teks, dan tiap kata pada gaya yang menandai kata.
  const cuts = new Set([t0, t1]);
  for (const { item: x } of shown) for (const t of [x.start, x.end, ...(captionByWord(c.style) ? wordTimes(x) : [])]) if (t > t0 && t < t1) cuts.add(t);
  const at = [...cuts].sort((a, b) => a - b), lines = ['ffconcat version 1.0'];
  for (let i = 0; i < at.length - 1; i++) {
    const mid = (at[i]! + at[i + 1]!) / 2, now = shown.findLast((k) => mid >= k.item.start && mid < k.item.end), x = now?.item;
    const word = x && captionByWord(c.style) ? Math.max(0, wordTimes(x).findLastIndex((t) => t <= mid)) : 0;
    const file = await image(x && captionWords(x.text).length ? x.text : '', word, now?.below);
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
export const coverImage = (path: string, w: number, h: number) => cached(['latar', path, statSync(path).mtimeMs, w, h], async () => {
  const img = await loadImage(path), c = createCanvas(w, h), s = Math.max(w / img.width, h / img.height);
  c.getContext('2d').drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
  return c.toBuffer('image/png');
});
/** Bayangan bingkai seukuran kanvas: hitam dengan kejelasan dari shadowAt(). Dihitung per dua piksel karena bentuknya lembut. */
export const shadowImage = (W: number, H: number, box: Box, amount: number) => cached(['bayangan', W, H, box, amount], () => {
  const w = Math.ceil(W / 2), h = Math.ceil(H / 2), c = createCanvas(w, h), ctx = c.getContext('2d'), img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data[(y * w + x) * 4 + 3] = Math.round(255 * shadowAt(x * 2 + 1, y * 2 + 1, box, W, H, amount));
  ctx.putImageData(img, 0, 0);
  return c.toBuffer('image/png');
});
export const maskImage = (w: number, h: number, radius: number) => cached(['topeng', w, h, radius], () => {
  const c = createCanvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(0, 0, w, h, radius * Math.min(w, h)); ctx.fill();
  return c.toBuffer('image/png');
});
