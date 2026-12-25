/** Menggambar teks overlay. Fungsi yang sama dipakai preview (Canvas 2D browser) dan ekspor (Skia di server). */
import { fontFace } from './fonts.ts';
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

/** Gambar teks di posisi o.x, o.y pada kanvas w x h. Transparansi & animasi diatur pemanggil lewat globalAlpha/translate. */
export function drawText(ctx: TextContext, o: TextOverlay, w: number, h: number): TextBox {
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

/** Teks otomatis (caption). `word` = nomor kata yang sedang diucapkan, dipakai gaya "sorot". */
export function drawCaption(ctx: TextContext, c: Captions, text: string, word: number, w: number, h: number): TextBox {
  const style = c.style, size = Math.max(6, c.size * Math.min(w, h) * (style === 'tebal' || style === 'sorot' ? 1.12 : 1));
  const face = c.font ? fontFace({ font: c.font, bold: style !== 'minimal', italic: false }) : style === 'tebal' || style === 'sorot' ? 'Poppins-700' : style === 'minimal' ? 'Inter-400' : 'Inter-700';
  const words = (style === 'tebal' ? text.toLocaleUpperCase('id') : text).split(/\s+/).filter(Boolean);
  ctx.save();
  ctx.font = `${size}px "${face}", "Segoe UI Emoji", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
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
  const box: TextBox = { x: (w - bw) / 2, y: c.y * h - bh / 2, width: bw, height: bh, lines: lines.map((l) => words.slice(l.from, l.to).join(' ')), fontSize: size };
  if (style === 'kotak') {
    ctx.fillStyle = '#000000';
    ctx.globalAlpha = 0.68;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, bw, bh, size * 0.28);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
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
}
