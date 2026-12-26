/**
 * Rancangan sampul video. Digambar dengan fungsi yang sama di jendela sampul (browser) dan saat disimpan (Skia),
 * jadi yang terlihat saat mengatur sama dengan berkas yang diunggah.
 */
import { z } from 'zod';
import { fontFace } from './fonts.ts';
import type { Pen } from './pen.ts';
import { ShapeOverlay, TextOverlay } from './project.ts';
import { shapeSheet, textSheet, type Area, type Sheet } from './sheet.ts';

export const THUMB_W = 1280, THUMB_H = 720;
const num = (lo: number, hi: number) => z.number().min(lo).max(hi), Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'warna harus berformat #rrggbb');
export const THUMB_PRESETS = ['tebal', 'raksasa', 'samping', 'kotak', 'bersih', 'tempel', 'tempat', 'tanpa'] as const;
export type ThumbPreset = (typeof THUMB_PRESETS)[number];
export const THUMB_PRESET_LABELS: Record<ThumbPreset, string> = { tebal: 'Tebal', raksasa: 'Raksasa', samping: 'Di samping', kotak: 'Kotak', bersih: 'Bersih', tempel: 'Pita miring', tempat: 'Nama tempat', tanpa: 'Tanpa tulisan' };
export const THUMB_BACKS = ['asli', 'buram', 'gelap', 'warna'] as const;
export const THUMB_EXTRAS = ['panah', 'lingkaran', '360', 'ledakan'] as const;
export type ThumbExtraKind = (typeof THUMB_EXTRAS)[number];
export const THUMB_EXTRA_LABELS: Record<ThumbExtraKind, string> = { panah: 'Panah', lingkaran: 'Lingkari', 360: 'Tanda 360°', ledakan: 'Ledakan' };

/** Benda yang dihapus: lonjong pada gambar utuh sebelum dipotong, pecahan lebar dan tinggi. */
export const ThumbHole = z.object({ x: num(0, 1), y: num(0, 1), w: num(0.005, 0.6), h: num(0.005, 0.8) });
export type ThumbHole = z.infer<typeof ThumbHole>;
export const ThumbDesign = z.object({
  t: z.number().min(0).describe('waktu timeline gambarnya'),
  view: z.object({ yaw: num(-3600, 3600), pitch: num(-90, 90), fov: num(10, 340), lens: num(0, 1) }).partial().nullable().default(null).describe('klip 360: arah khusus untuk sampul; null = sama dengan video'),
  crop: z.object({ zoom: num(1, 5).default(1), x: num(0, 1).default(0.5), y: num(0, 1).default(0.5) }).prefault({}).describe('bagian gambar yang dipakai; x dan y = titik tengahnya'),
  erase: z.array(ThumbHole).max(6).default([]),
  preset: z.enum(THUMB_PRESETS).default('tebal'),
  title: z.string().max(100).default('').describe('*kata* yang diapit bintang memakai warna sorotan'),
  sub: z.string().max(60).default('').describe('tulisan kecil di bawah judul'),
  accent: Color.default('#ffd60a'),
  scale: num(0.4, 2).default(1),
  move: z.object({ x: num(-1, 1), y: num(-1, 1) }).prefault({ x: 0, y: 0 }).describe('geseran tulisan dari tempat bawaan gayanya, pecahan lebar dan tinggi'),
  vivid: num(0, 1).default(0.35).describe('seberapa menyala warnanya'),
  back: z.enum(THUMB_BACKS).default('asli'),
  backColor: Color.default('#1f6f8b'),
  subject: z.object({
    model: z.enum(['orang', 'teliti']).default('orang'),
    x: num(-1, 1).default(0), y: num(-1, 1).default(0), scale: num(0.3, 3).default(1),
    outline: Color.nullable().default('#ffffff'), front: z.boolean().default(false).describe('tulisan berada di belakang orangnya'),
  }).nullable().default(null).describe('orang atau benda utama dipisahkan dari latarnya'),
  extras: z.array(z.object({ kind: z.enum(THUMB_EXTRAS), x: num(-0.2, 1.2).default(0.5), y: num(-0.2, 1.2).default(0.5), size: num(0.05, 1).default(0.3), turn: num(-180, 180).default(0) })).max(6).default([]),
});
export type ThumbDesign = z.infer<typeof ThumbDesign>;
export type ThumbExtra = ThumbDesign['extras'][number];

// ---------- tulisan ----------
interface Style { font: string; bold: boolean; upper?: true; lh: number; rows: number; /** kotak yang diisi tulisan, pecahan layar */ box: { x: number; y: number; w: number; h: number }; align: 'left' | 'center'; stand: 'top' | 'middle' | 'bottom'; look: Partial<z.input<typeof TextOverlay>>; /** baris terakhir disorot bila tidak ada *kata* yang ditandai */ auto?: true; accentBox?: true; shade?: 'bottom' | 'left'; turn?: number; max?: number }
const STYLES: Record<Exclude<ThumbPreset, 'tanpa'>, Style> = {
  tebal: { font: 'Bebas Neue', bold: false, upper: true, lh: 1, rows: 3, box: { x: 0.045, y: 0.3, w: 0.91, h: 0.65 }, align: 'left', stand: 'bottom', auto: true, shade: 'bottom', max: 0.35, look: { outline: '#000000', outlineWidth: 0.12 } },
  raksasa: { font: 'Anton', bold: false, upper: true, lh: 1.12, rows: 2, box: { x: 0.03, y: 0.06, w: 0.94, h: 0.88 }, align: 'center', stand: 'middle', look: { outline: '#000000', outlineWidth: 0.06 } },
  samping: { font: 'Archivo Black', bold: false, upper: true, lh: 1.08, rows: 4, box: { x: 0.045, y: 0.08, w: 0.46, h: 0.84 }, align: 'left', stand: 'middle', auto: true, shade: 'left', max: 0.24, look: {} },
  kotak: { font: 'Poppins', bold: true, lh: 1.42, rows: 3, box: { x: 0.06, y: 0.3, w: 0.8, h: 0.64 }, align: 'left', stand: 'bottom', auto: true, accentBox: true, max: 0.19, look: { color: '#101010', boxColor: '#ffffff', boxOpacity: 1, boxLines: true, boxRadius: 0.14, boxPadX: 0.28, boxPadY: 0.05, shadow: false } },
  bersih: { font: 'Poppins', bold: true, lh: 1.14, rows: 2, box: { x: 0.05, y: 0.5, w: 0.9, h: 0.43 }, align: 'left', stand: 'bottom', shade: 'bottom', max: 0.18, look: {} },
  tempel: { font: 'Anton', bold: false, upper: true, lh: 1.32, rows: 2, box: { x: 0.08, y: 0.42, w: 0.84, h: 0.46 }, align: 'center', stand: 'middle', turn: -4, max: 0.26, look: { boxColor: '#d6202a', boxOpacity: 1, boxLines: true, boxRadius: 0.05, boxPadX: 0.25, boxPadY: 0.04 } },
  tempat: { font: 'League Spartan', bold: true, lh: 1.05, rows: 2, box: { x: 0.05, y: 0.42, w: 0.8, h: 0.5 }, align: 'left', stand: 'bottom', shade: 'bottom', max: 0.24, look: {} },
};
export const thumbFonts = (d: Pick<ThumbDesign, 'preset'>): string[] => [...new Set(['Poppins', d.preset === 'tanpa' ? 'Poppins' : STYLES[d.preset].font])];

const bare = (s: string) => s.replaceAll('*', '');
/** Tanda bintang dipasang per kata, supaya kata yang disorot tetap disorot walau terpisah baris. */
const perWord = (s: string) => s.replace(/\*([^*]+)\*/g, (_, x: string) => x.split(/\s+/).filter(Boolean).map((w) => `*${w}*`).join(' '));
/** Pembagian baris yang membuat hurufnya sebesar mungkin di dalam kotaknya. Baris yang dipisah sendiri oleh pemakai dipertahankan. */
function fit(measure: (s: string) => number, title: string, s: Style, W: number, H: number): { lines: string[]; size: number } {
  const w = s.box.w * W, h = s.box.h * H, top = (s.max ?? 1) * H, sizeOf = (lines: string[]) => Math.min(top, h / (lines.length * s.lh), w / Math.max(0.01, ...lines.map((l) => measure(bare(l)))));
  const own = title.split('\n').map((l) => perWord(l).trim()).filter(Boolean);
  if (own.length > 1) return { lines: own.slice(0, 5), size: sizeOf(own.slice(0, 5)) };
  const words = (own[0] ?? '').split(/\s+/), wide = words.map((x) => measure(bare(x))), gap = measure(' ');
  let best = { lines: [words.join(' ')], size: 0 };
  for (let rows = 1; rows <= Math.min(s.rows, words.length); rows++) {
    // Lebar baris terkecil yang masih cukup untuk `rows` baris, dicari dengan membagi dua.
    const pack = (limit: number) => { const out: string[][] = [[]]; let at = 0; words.forEach((x, i) => { const add = wide[i]! + (at ? gap : 0); if (at && at + add > limit) { out.push([x]); at = wide[i]!; } else { out.at(-1)!.push(x); at += add; } }); return out; };
    let lo = Math.max(...wide), hi = wide.reduce((a, b) => a + b + gap, 0);
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (pack(mid).length <= rows) hi = mid; else lo = mid; }
    const lines = pack(hi).map((x) => x.join(' ')), size = sizeOf(lines);
    // Satu baris lebih sedikit lebih disukai kecuali hurufnya jelas membesar.
    if (size > best.size * 1.06) best = { lines, size };
  }
  return best;
}
export interface ThumbText { items: TextOverlay[]; pin: ShapeOverlay | null; /** kotak seluruh tulisan, piksel */ box: Area; /** kotak tiap baris */ rows: Area[]; turn: number; /** tinggi huruf judul, piksel */ size: number; shade?: 'bottom' | 'left' }
const text = (o: Partial<z.input<typeof TextOverlay>>) => TextOverlay.parse({ id: 'x', type: 'text', text: ' ', start: 0, duration: 10, animIn: 'none', animOut: 'none', ...o });
const shape = (o: Partial<z.input<typeof ShapeOverlay>>) => ShapeOverlay.parse({ id: 'x', type: 'shape', shape: 'rect', start: 0, duration: 10, animIn: 'none', animOut: 'none', ...o });

export function thumbText(pen: Pen, d: ThumbDesign, W = THUMB_W, H = THUMB_H): ThumbText | null {
  const title = d.title.trim(), sub = d.sub.trim();
  if (d.preset === 'tanpa' || (!title && !sub)) return null;
  const s = STYLES[d.preset], S = Math.min(W, H), pinned = d.preset === 'tempat', area = { ...s.box, ...(pinned && { x: s.box.x + 0.085, w: s.box.w - 0.085 }) }, style = { ...s, box: { ...area, h: area.h - (sub && title ? 0.13 : 0) } };
  pen.save();
  pen.font = `100px "${fontFace({ font: s.font, bold: s.bold, italic: false })}", "Segoe UI Emoji", sans-serif`;
  const measure = (x: string) => pen.measureText(s.upper ? x.toLocaleUpperCase('id') : x).width / 100, made = title ? fit(measure, title, style, W, H) : { lines: [], size: 0 }, size = made.size * d.scale;
  const lines = s.auto && made.lines.length > 1 && !title.includes('*') ? made.lines.map((l, i, a) => (i === a.length - 1 ? `*${l}*` : l)) : made.lines, widths = lines.map((l) => measure(bare(l)) * size), wide = Math.max(0, ...widths);
  pen.font = `100px "${fontFace({ font: 'Poppins', bold: true, italic: false })}", "Segoe UI Emoji", sans-serif`;
  const subWide = pen.measureText(sub).width / 100, subSize = sub ? Math.min(0.085 * H * d.scale, (area.w * W) / Math.max(1, subWide)) : 0;
  pen.restore();
  const step = size * s.lh, high = lines.length * step, gap = sub && title ? 0.02 * H * d.scale : 0, total = high + gap + subSize * 1.5, full = Math.max(wide, subWide * subSize);
  // Tulisan diperbesar dari sisi tempatnya berdiri, jadi yang di bawah tidak keluar layar.
  const left = area.x * W + d.move.x * W, mid = s.align === 'center' ? left + (area.w * W) / 2 : left, top = (s.stand === 'bottom' ? (area.y + area.h) * H - total : s.stand === 'top' ? area.y * H : (area.y + area.h / 2) * H - total / 2) + d.move.y * H;
  const place = s.align === 'center' ? { origin: 'center' as const, align: 'center' as const } : { origin: 'left' as const, align: 'left' as const }, items: TextOverlay[] = [], x = mid / W;
  const base = { ...s.look, ...(s.accentBox ? { accent: { color: '#101010', box: d.accent, bold: s.bold } } : { accent: { color: d.accent, bold: s.bold } }), ...(d.preset === 'tempel' && { boxColor: d.accent, color: inkOn(d.accent), shadow: false, accent: null }) };
  if (lines.length) items.push(text({ ...base, ...place, text: (base.accent ? lines : lines.map(bare)).join('\n'), font: s.font, bold: s.bold, uppercase: !!s.upper, size: Math.min(0.5, size / S), lineHeight: s.lh, maxWidth: 1, x: x + (s.look.boxColor && s.align === 'left' ? (0.28 * size) / W : 0), y: (top + high / 2) / H }));
  if (sub) items.push(text({ ...place, text: sub, font: 'Poppins', bold: true, size: subSize / S, maxWidth: 1, color: '#ffffff', x: x + (s.look.boxColor && s.align === 'left' ? 0.01 : 0), y: (top + high + gap + subSize * 0.75) / H, shadow: true }));
  const rowOf = (w: number, y: number, height: number): Area => ({ x: s.align === 'center' ? mid - w / 2 : left, y, width: w, height });
  const rows = [...widths.map((w, i) => rowOf(w, top + i * step, step)), ...(sub ? [rowOf(subWide * subSize, top + high + gap, subSize * 1.5)] : [])];
  const pin = pinned ? shape({ shape: 'pin', fill: d.accent, shadow: true, width: (0.75 * Math.min(size || subSize, 0.2 * H)) / S, height: Math.min(size || subSize, 0.2 * H) / S, x: x - 0.048, y: (top + step / 2) / H }) : null;
  return { items, pin, size, rows, turn: s.turn ?? 0, shade: s.shade, box: { x: (s.align === 'center' ? mid - full / 2 : left) - (pin ? 0.08 * W : 0), y: top, width: full + (pin ? 0.08 * W : 0), height: total } };
}
const inkOn = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? '#101010' : '#ffffff'; };

/** Hal yang membuat sampul sulit dibaca di ponsel. */
export function thumbNotes(d: ThumbDesign, t: ThumbText | null): string[] {
  const out: string[] = [], words = bare(d.title).trim().split(/\s+/).filter(Boolean).length;
  if (words > 6) out.push('Tulisannya panjang. Tiga sampai lima kata paling mudah dibaca di HP.');
  if (t && t.size > 0 && t.size < 62) out.push('Hurufnya terlalu kecil untuk layar HP. Kurangi katanya atau perbesar tulisannya.');
  // YouTube menempelkan lama video di pojok kanan bawah.
  if (t?.rows.some((r) => r.x + r.width > THUMB_W * 0.87 && r.y + r.height > THUMB_H * 0.88)) out.push('Pojok kanan bawah akan tertutup keterangan lama video. Geser tulisannya sedikit.');
  if (t && (t.box.x < -8 || t.box.y < -8 || t.box.x + t.box.width > THUMB_W + 8 || t.box.y + t.box.height > THUMB_H + 8)) out.push('Sebagian tulisan keluar dari gambar.');
  return out;
}

// ---------- gambar ----------
export interface Pic { image: unknown; width: number; height: number }
export interface ThumbPictures { frame: Pic; /** orangnya saja, tembus pandang di sekelilingnya */ subject?: Pic | null; /** latar yang bekas orangnya sudah diisi */ behind?: Pic | null; /** letak orangnya di gambar utuh, pecahan */ box?: Area | null }
export interface ThumbCtx extends Pen {
  filter: string;
  drawImage(image: any, ...at: number[]): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  canvas: any;
}
/** Bagian gambar yang tampil setelah dipotong, pecahan gambar utuh. */
export function cropOf(c: ThumbDesign['crop']): Area {
  const size = 1 / c.zoom, at = (v: number) => Math.max(0, Math.min(1 - size, v - size / 2));
  return { x: at(c.x), y: at(c.y), width: size, height: size };
}
export function drawThumb(ctx: ThumbCtx, d: ThumbDesign, p: ThumbPictures, newCanvas: (w: number, h: number) => ThumbCtx, W = THUMB_W, H = THUMB_H): ThumbText | null {
  const c = cropOf(d.crop), v = d.vivid, vivid = v > 0.01 ? `saturate(${(1 + 0.45 * v).toFixed(3)}) contrast(${(1 + 0.14 * v).toFixed(3)}) brightness(${(1 + 0.05 * v).toFixed(3)})` : '', k = W / THUMB_W;
  const cut = (to: ThumbCtx, q: Pic, grow = 0) => to.drawImage(q.image, c.x * q.width, c.y * q.height, c.width * q.width, c.height * q.height, -grow, (-grow * H) / W, W + 2 * grow, H + (2 * grow * H) / W);
  const person = d.subject && p.subject ? d.subject : null, moved = !!person && (person.x !== 0 || person.y !== 0 || person.scale !== 1), words = thumbText(ctx, d, W, H);
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  if (d.back === 'warna' && person) {
    const n = parseInt(d.backColor.slice(1), 16), mix = (f: number) => `rgb(${[16, 8, 0].map((s) => Math.round(Math.max(0, Math.min(255, ((n >> s) & 255) * f)))).join(',')})`, g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, mix(1.25)); g.addColorStop(1, mix(0.6)); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else {
    const tone = d.back === 'buram' ? `blur(${(12 * k).toFixed(1)}px) ${vivid} brightness(0.86)` : d.back === 'gelap' ? `${vivid} brightness(0.42)` : vivid;
    ctx.filter = tone.trim() || 'none';
    cut(ctx, person && (moved || d.back !== 'asli') && p.behind ? p.behind : p.frame, d.back === 'buram' ? 36 * k : 0);
    ctx.filter = 'none';
  }
  if (words?.shade) {
    const g = words.shade === 'left' ? ctx.createLinearGradient(0, 0, W * 0.72, 0) : ctx.createLinearGradient(0, Math.max(0, Math.min(H * 0.55, words.box.y - 0.2 * H)), 0, H);
    g.addColorStop(words.shade === 'left' ? 1 : 0, 'rgba(0,0,0,0)'); g.addColorStop(words.shade === 'left' ? 0 : 1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  const paint = (s: Sheet, turn: number, cx = s.cx, cy = s.cy) => { ctx.save(); ctx.translate(cx, cy); ctx.rotate((turn * Math.PI) / 180); ctx.translate(-cx, -cy); s.paint(ctx, 5); ctx.restore(); };
  const write = () => {
    if (!words) return;
    const cx = words.box.x + words.box.width / 2, cy = words.box.y + words.box.height / 2;
    if (words.pin) paint(shapeSheet(words.pin, W, H, 10), 0);
    for (const o of words.items) paint(textSheet(ctx, o, W, H), words.turn, cx, cy);
  };
  if (person?.front) write();
  if (person) {
    // Titik tengah orangnya di layar; geser dan besarnya dihitung dari sana.
    const b = p.box ?? { x: 0, y: 0, width: 1, height: 1 }, cx = ((b.x + b.width / 2 - c.x) / c.width) * W, cy = ((b.y + b.height / 2 - c.y) / c.height) * H, one = newCanvas(W, H), rim = newCanvas(W, H), at = (to: ThumbCtx) => { to.translate(cx + person.x * W, cy + person.y * H); to.scale(person.scale, person.scale); to.translate(-cx, -cy); };
    one.save(); at(one); one.filter = vivid || 'none'; cut(one, p.subject!); one.restore();
    if (person.outline) {
      rim.save(); at(rim); cut(rim, p.subject!); rim.restore();
      rim.globalCompositeOperation = 'source-in'; rim.fillStyle = person.outline; rim.fillRect(0, 0, W, H);
      const r = 7 * k;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 24 * k; ctx.drawImage(rim.canvas, 0, 0, W, H); ctx.restore();
      for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; ctx.drawImage(rim.canvas, Math.cos(a) * r, Math.sin(a) * r, W, H); }
    }
    ctx.drawImage(one.canvas, 0, 0, W, H);
  }
  if (!person?.front) write();
  for (const e of d.extras) {
    if (e.kind === 'panah') { ctx.save(); ctx.translate(e.x * W, e.y * H); ctx.rotate((e.turn * Math.PI) / 180); arrow(ctx, e.size * H); ctx.restore(); }
    else for (const s of extraSheets(ctx, e, d.accent, W, H)) paint(s, e.turn, e.x * W, e.y * H);
  }
  ctx.restore();
  return words;
}
/** Panah melengkung dengan pusat di 0,0. Bentuk yang sama digoreskan dua kali, jadi tepi putihnya sama tebal di seluruh panah. */
function arrow(ctx: ThumbCtx, size: number) {
  const L = size / 2, y = 0.16 * size, tip = [L, y] as const, bend = [0, -0.34 * size] as const, near = y + (bend[1] - y) * (2 / 3), back = Math.atan2(bend[1] - tip[1], bend[0] - tip[0]), wing = 0.36 * size;
  const trace = () => {
    ctx.beginPath(); ctx.moveTo(-L, y); ctx.bezierCurveTo(-L / 3, near, L / 3, near, ...tip); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tip[0] + Math.cos(back - 0.62) * wing, tip[1] + Math.sin(back - 0.62) * wing); ctx.lineTo(...tip); ctx.lineTo(tip[0] + Math.cos(back + 0.62) * wing, tip[1] + Math.sin(back + 0.62) * wing); ctx.stroke();
  };
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 0.06 * size; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.19 * size; trace(); ctx.restore();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.19 * size; trace();
  ctx.strokeStyle = '#e5202b'; ctx.lineWidth = 0.115 * size; trace();
}
/** Tanda tempelan. Garis putih di bawah garis merah membuatnya terlihat di gambar apa pun. */
function extraSheets(pen: Pen, e: ThumbExtra, accent: string, W: number, H: number): Sheet[] {
  const at = { x: e.x, y: e.y }, sh = (o: Partial<z.input<typeof ShapeOverlay>>) => shapeSheet(shape({ ...at, ...o }), W, H, 10), s = e.size;
  if (e.kind === 'lingkaran') return [sh({ shape: 'ellipse', width: s, height: s, fill: null, stroke: '#ffffff', strokeWidth: 0.026, shadow: true }), sh({ shape: 'ellipse', width: s, height: s, fill: null, stroke: '#e5202b', strokeWidth: 0.015 })];
  if (e.kind === 'ledakan') return [sh({ shape: 'burst', width: s, height: s, points: 16, fill: accent, stroke: '#101010', strokeWidth: 0.008, shadow: true }), textSheet(pen, text({ ...at, text: '!', font: 'Anton', bold: false, size: Math.min(0.5, s * 0.55), color: inkOn(accent), shadow: false }), W, H)];
  return [sh({ shape: 'ellipse', width: s, height: s, fill: '#101820', fillOpacity: 0.9, stroke: accent, strokeWidth: 0.012, shadow: true }), textSheet(pen, text({ ...at, text: '360°', font: 'Poppins', bold: true, size: Math.min(0.5, s * 0.3), color: '#ffffff', shadow: false, maxWidth: 1 }), W, H)];
}
