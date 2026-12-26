/** Menggambar teks overlay. Fungsi yang sama dipakai preview (Canvas 2D browser) dan ekspor (Skia di server). */
import { fontFace } from './fonts.ts';
import { drawRich, isPlain, layoutText } from './letters.ts';
import { backOut, easeOut, rgba, shadowOnly, type Pen } from './pen.ts';
import type { Captions, TextOverlay } from './project.ts';

/** Bagian Canvas 2D yang dibutuhkan; dipenuhi oleh browser maupun @napi-rs/canvas. */
export interface TextContext {
  font: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  measureText(s: string): { width: number };
  fillText(s: string, x: number, y: number): void;
  strokeText(s: string, x: number, y: number): void;
  beginPath(): void;
  roundRect(x: number, y: number, w: number, h: number, r: number): void;
  fill(): void;
  save(): void;
  restore(): void;
}
export interface TextBox { x: number; y: number; width: number; height: number; lines: string[]; fontSize: number }

const LINE = 1.22;
const fontOf = (o: TextOverlay, px: number) => `${px}px "${fontFace(o)}", "Segoe UI Emoji", sans-serif`;

/** Kotak teks dalam piksel (x,y = pojok kiri atas), termasuk ruang kotak latar. */
export function measureText(ctx: TextContext, o: TextOverlay, w: number, h: number): TextBox {
  if (!isPlain(o)) return layoutText(ctx as Pen, o, w, h);
  const fontSize = Math.max(4, o.size * Math.min(w, h)), limit = o.maxWidth * w;
  ctx.save();
  ctx.font = fontOf(o, fontSize);
  const lines: string[] = [];
  for (const para of o.text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > limit) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  const text = Math.max(...lines.map((l) => ctx.measureText(l).width));
  ctx.restore();
  const padX = fontSize * 0.45, padY = fontSize * 0.25;
  const width = text + padX * 2, height = lines.length * fontSize * LINE + padY * 2;
  return { x: o.x * w - width / 2, y: o.y * h - height / 2, width, height, lines, fontSize };
}

/** Gambar teks di posisi o.x, o.y pada kanvas w x h, `local` detik sejak tampil. Transparansi & animasi seluruh teks diatur pemanggil lewat globalAlpha/translate. */
export function drawText(ctx: TextContext, o: TextOverlay, w: number, h: number, local = o.duration / 2): TextBox {
  if (!isPlain(o)) return drawRich(ctx as Pen, o, w, h, local);
  const b = measureText(ctx, o, w, h), { fontSize } = b, alpha = ctx.globalAlpha;
  ctx.save();
  if (o.boxColor) {
    ctx.fillStyle = o.boxColor;
    ctx.globalAlpha = alpha * o.boxOpacity;
    ctx.beginPath();
    ctx.roundRect(b.x, b.y, b.width, b.height, fontSize * 0.22);
    ctx.fill();
    ctx.globalAlpha = alpha;
  }
  ctx.font = fontOf(o, fontSize);
  ctx.textBaseline = 'middle';
  ctx.textAlign = o.align;
  ctx.lineJoin = 'round';
  const padX = fontSize * 0.45;
  const x = o.align === 'left' ? b.x + padX : o.align === 'right' ? b.x + b.width - padX : b.x + b.width / 2;
  b.lines.forEach((line, i) => {
    const y = b.y + fontSize * 0.25 + (i + 0.5) * fontSize * LINE;
    const shadow = () => { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = fontSize * 0.18; ctx.shadowOffsetY = fontSize * 0.05; };
    if (o.shadow) shadow();
    if (o.outline) {
      ctx.strokeStyle = o.outline;
      ctx.lineWidth = fontSize * 0.14;
      ctx.strokeText(line, x, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = o.color;
    ctx.fillText(line, x, y);
  });
  ctx.restore();
  return b;
}

/** Waktu sekarang terhadap mulainya tiap kata (detik timeline), untuk gaya yang bergerak. */
export interface CaptionNow { t: number; times: readonly number[]; end: number }
/** Gaya yang bergerak mengikuti ucapan; sisanya hanya berganti gambar per kata atau per kalimat. */
const MOVING: Partial<Record<Captions['style'], number>> = { membesar: 0.14, muncul: 0.22, garis: 0.16, karaoke: Infinity };
const BIG = new Set<Captions['style']>(['tebal', 'sorot', 'membesar', 'muncul', 'karaoke', 'warna']);
export const captionMoves = (style: Captions['style']) => style in MOVING;
export const captionByWord = (style: Captions['style']) => style === 'sorot' || style === 'warna' || style === 'neon' || captionMoves(style);
/** Penanda keadaan gambar teks otomatis; penanda sama = gambar sama. */
export const captionKey = (style: Captions['style'], word: number, now: CaptionNow) => (now.t - now.times[word]! < MOVING[style]! ? `${word} ${now.t.toFixed(4)}` : `${word}`);

/** Satu kelompok baris teks otomatis: ukurannya dihitung dulu, lalu digambar dengan titik tengah vertikal `middle`. */
function captionBlock(ctx: TextContext, c: Captions, text: string, w: number, h: number): { height: number; paint: (middle: number, word: number, now?: CaptionNow) => TextBox } {
  const style = c.style, size = Math.max(6, c.size * Math.min(w, h) * (BIG.has(style) ? 1.12 : 1));
  const face = c.font ? fontFace({ font: c.font, bold: style !== 'minimal', italic: false }) : BIG.has(style) ? 'Poppins-700' : style === 'neon' ? 'Fredoka-700' : style === 'minimal' ? 'Inter-400' : 'Inter-700';
  const words = (style === 'tebal' ? text.toLocaleUpperCase('id') : text).split(/\s+/).filter(Boolean);
  const pen = () => { ctx.save(); ctx.font = `${size}px "${face}", "Segoe UI Emoji", sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; };
  pen();
  const gap = ctx.measureText(' ').width * (style === 'sorot' ? 1.25 : 1), widths = words.map((x) => ctx.measureText(x).width), limit = w * 0.86;
  // Baris seimbang: isi tiap baris mendekati rata-rata supaya tidak ada satu kata tersisa sendirian.
  const total = widths.reduce((s, x) => s + x + gap, -gap), rows = Math.max(1, Math.ceil(total / limit)), target = Math.min(limit, (total / rows) * 1.08);
  const lines: { from: number; to: number; width: number }[] = [];
  let from = 0, width = -gap;
  widths.forEach((x, i) => {
    if (i > from && width + gap + x > (lines.length < rows - 1 ? target : limit)) { lines.push({ from, to: i, width }); from = i; width = -gap; }
    width += gap + x;
  });
  lines.push({ from, to: words.length, width });
  const line = size * 1.28, padX = size * 0.5, padY = size * 0.24, bw = Math.max(...lines.map((l) => l.width)) + padX * 2, bh = lines.length * line + padY * 2;
  ctx.restore();
  const paint = (middle: number, word: number, now?: CaptionNow): TextBox => {
    const box: TextBox = { x: (w - bw) / 2, y: middle - bh / 2, width: bw, height: bh, lines: lines.map((l) => words.slice(l.from, l.to).join(' ')), fontSize: size };
    pen();
    if (style === 'kotak') {
      ctx.fillStyle = '#000000';
      ctx.globalAlpha = 0.68;
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, bw, bh, size * 0.28);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (captionMoves(style) || style === 'warna' || style === 'neon') { drawMoving(ctx as Pen, c, words, widths, gap, lines, box, word, now ?? { t: Infinity, times: words.map(() => 0), end: Infinity }, w, line, padY); ctx.restore(); return box; }
    lines.forEach((l, row) => {
      const y = box.y + padY + (row + 0.5) * line;
      let x = (w - l.width) / 2;
      for (let i = l.from; i < l.to; i++) {
        const active = style === 'sorot' && i === word;
        if (active) {
          ctx.fillStyle = c.accent;
          ctx.beginPath();
          ctx.roundRect(x - size * 0.18, y - size * 0.62, widths[i]! + size * 0.36, size * 1.24, size * 0.24);
          ctx.fill();
        } else if (style !== 'kotak') {
          ctx.shadowColor = 'rgba(0,0,0,0.6)';
          ctx.shadowBlur = size * (style === 'minimal' ? 0.22 : 0.12);
          ctx.shadowOffsetY = size * 0.04;
          if (style !== 'minimal') {
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = size * (style === 'tebal' ? 0.24 : 0.16);
            ctx.strokeText(words[i]!, x, y);
            ctx.shadowColor = 'transparent';
          }
        }
        ctx.fillStyle = active ? '#000000' : c.color;
        ctx.fillText(words[i]!, x, y);
        ctx.shadowColor = 'transparent';
        x += widths[i]! + gap;
      }
    });
    ctx.restore();
    return box;
  };
  return { height: bh, paint };
}
/**
 * Teks otomatis (caption). `word` = nomor kata yang sedang diucapkan, dipakai gaya yang menandai kata.
 * `below` = terjemahannya, digambar lebih kecil di bawahnya; keduanya bersama-sama berpusat di c.y.
 */
export function drawCaption(ctx: TextContext, c: Captions, text: string, word: number, w: number, h: number, now?: CaptionNow, below = ''): TextBox {
  const top = captionBlock(ctx, c, text, w, h);
  if (!below) return top.paint(c.y * h, word, now);
  const under = captionBlock(ctx, { ...c, size: c.size * 0.74, style: c.style === 'kotak' || c.style === 'minimal' ? c.style : 'klasik' }, below, w, h), gap = c.style === 'kotak' ? c.size * Math.min(w, h) * 0.12 : 0;
  const total = top.height + gap + under.height, y = Math.max(0, Math.min(c.y * h - total / 2, h * 0.985 - total));
  const a = top.paint(y + top.height / 2, word, now), b = under.paint(y + top.height + gap + under.height / 2, -1), x = Math.min(a.x, b.x);
  return { x, y: a.y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: total, lines: [...a.lines, ...b.lines], fontSize: a.fontSize };
}
/** Gaya yang mengikuti kata demi kata: membesar, berwarna, karaoke, muncul, neon, dan garis berjalan. */
function drawMoving(pen: Pen, c: Captions, words: readonly string[], widths: readonly number[], gap: number, lines: readonly { from: number; to: number; width: number }[], box: TextBox, word: number, now: CaptionNow, w: number, line: number, padY: number): void {
  const size = box.fontSize, style = c.style, since = (i: number) => now.t - now.times[i]!, ramp = (i: number, long: number) => Math.max(0, Math.min(1, since(i) / long));
  const at = lines.flatMap((l, row) => { let x = (w - l.width) / 2; return words.slice(l.from, l.to).map((text, k) => { const i = l.from + k, r = { i, text, x, y: box.y + padY + (row + 0.5) * line, w: widths[i]!, scale: 1, alpha: 1 }; x += widths[i]! + gap; return r; }); });
  for (const a of at) {
    // Kata yang selesai diucapkan mengecil kembali saat kata berikutnya mulai membesar.
    if (style === 'membesar') a.scale = 1 + 0.17 * (a.i === word ? easeOut(ramp(a.i, 0.14)) : a.i === word - 1 ? 1 - easeOut(ramp(word, 0.14)) : 0);
    if (style === 'muncul') { const p = ramp(a.i, 0.22); a.alpha = since(a.i) <= 0 && a.i > 0 ? 0 : Math.min(1, p * 3 + 0.05); a.scale = Math.max(0.01, backOut(p)); }
  }
  const each = (draw: (a: (typeof at)[number]) => void) => { for (const a of at) { if (a.alpha <= 0) continue; pen.save(); pen.globalAlpha = a.alpha; if (a.scale !== 1) { const cx = a.x + a.w / 2; pen.translate(cx, a.y); pen.scale(a.scale, a.scale); pen.translate(-cx, -a.y); } draw(a); pen.restore(); } };
  if (style === 'neon') {
    for (const k of [0.75, 0.3]) shadowOnly(pen, rgba(c.accent, 0.95), size * k, 0, 0, () => each((a) => pen.fillText(a.text, a.x, a.y)));
    each((a) => { pen.fillStyle = a.i === word ? c.color : rgba(c.color, 0.72); pen.fillText(a.text, a.x, a.y); });
    return;
  }
  const edge = style === 'garis' ? 0 : size * 0.2;
  shadowOnly(pen, 'rgba(0,0,0,0.6)', size * (edge ? 0.12 : 0.22), 0, size * 0.04, () => each((a) => { pen.lineWidth = edge; pen.strokeStyle = '#000000'; if (edge) pen.strokeText(a.text, a.x, a.y); else pen.fillText(a.text, a.x, a.y); }));
  if (edge) each((a) => { pen.lineWidth = edge; pen.strokeStyle = '#000000'; pen.strokeText(a.text, a.x, a.y); });
  if (style === 'garis') {
    const a = at[word]!, prev = at[word - 1], k = easeOut(ramp(word, 0.16)), same = prev && prev.y === a.y, x = same ? prev.x + (a.x - prev.x) * k : a.x, wide = same ? prev.w + (a.w - prev.w) * k : a.w * k;
    pen.fillStyle = c.accent; pen.beginPath(); pen.roundRect(x, a.y + size * 0.5, Math.max(1, wide), size * 0.12, size * 0.06); pen.fill();
  }
  each((a) => { pen.fillStyle = (style === 'membesar' || style === 'warna') && a.i === word ? c.accent : c.color; pen.fillText(a.text, a.x, a.y); });
  if (style === 'karaoke') {
    pen.save(); pen.beginPath();
    for (const a of at) { const until = now.times[a.i + 1] ?? now.end, k = Math.max(0, Math.min(1, since(a.i) / Math.max(0.05, until - now.times[a.i]!))); if (k > 0) pen.rect(a.x - gap / 2, a.y - size * 0.7, (a.w + gap) * k, size * 1.4); }
    pen.clip(); pen.fillStyle = c.accent; each((a) => pen.fillText(a.text, a.x, a.y)); pen.restore();
  }
}
