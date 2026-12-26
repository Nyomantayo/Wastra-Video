/**
 * Teks bergaya lengkap dan animasi per huruf, kata, atau baris. Semuanya fungsi murni dari waktu, dan digambar dengan
 * perintah kanvas yang sama di preview (browser) dan ekspor (Skia), jadi tiap bingkainya sama persis.
 */
import { fontFace } from './fonts.ts';
import { backOut, bounceOut, easeOut, gradient, FAR, noise, rgba, shadowOnly, type Pen } from './pen.ts';
import type { Letters, TextOverlay } from './project.ts';

const seg = new Intl.Segmenter('id', { granularity: 'grapheme' });
export const graphemes = (s: string) => Array.from(seg.segment(s), (x) => x.segment);
export const plainLetters = (l: Letters) => l.in === 'none' && l.out === 'none' && l.loop === 'none';
/** Teks tanpa gaya baru digambar seperti versi pertama, sampai ke pikselnya. */
export const isPlain = (o: TextOverlay) => o.origin === 'center' && !o.gradient && o.outlineWidth === 0.14 && !(o.shadow && o.shadowStyle) && !o.glow && !o.spacing && o.lineHeight === 1.22 && !o.uppercase && !o.underline && o.boxRadius === 0.22 && o.boxPadX === 0.45 && o.boxPadY === 0.25 && !o.boxLines && !o.curve && !o.accent && !o.count && !o.route && plainLetters(o.letters);

// ---------- angka berjalan ----------
type Count = NonNullable<TextOverlay['count']>;
export function formatCount(c: Count, v: number): string {
  const down = c.to < c.from, p = 10 ** (c.clock ? 0 : c.decimals), n = (down ? Math.ceil(v * p - 1e-6) : Math.floor(v * p + 1e-6)) / p, abs = Math.abs(n);
  if (c.clock) { const s = abs % 60, m = Math.floor(abs / 60) % 60, h = Math.floor(abs / 3600), two = (x: number) => String(x).padStart(2, '0'); return `${n < 0 ? '-' : ''}${h ? `${h}:${two(m)}` : two(m)}:${two(s)}`; }
  const [whole, part] = abs.toFixed(c.decimals).split('.') as [string, string?];
  // Ditulis sendiri, bukan toLocaleString, supaya browser dan server selalu sama.
  return `${n < 0 ? '-' : ''}${whole.replace(/\B(?=(\d{3})+$)/g, '.')}${part ? `,${part}` : ''}`;
}
export function countAt(c: Count, local: number): string {
  const k = Math.max(0, Math.min(1, local / c.time)), e = c.ease ? 1 - (1 - k) ** 3 : k;
  return formatCount(c, k >= 1 ? c.to : c.from + (c.to - c.from) * e);
}
/** Tulisan angka terpanjang selama berjalan; menentukan tempat yang disediakan. */
const widest = (c: Count) => [c.from, c.to].map((v) => formatCount(c, v)).reduce((a, b) => (b.length > a.length ? b : a));

/** Isi tiap {nama} di dalam teks pada satu saat. {tempat} ditulis seperti teks biasa; selebihnya angka, yang lebarnya dibuat tetap. */
export type Values = Record<string, string>;
const NONE: Values = {};
const countNow = (o: TextOverlay, local: number): Values => (o.count ? { n: countAt(o.count, local) } : NONE);
export const restValues = (o: TextOverlay): Values => (o.count ? { n: widest(o.count) } : NONE);

// ---------- keadaan tiap satuan ----------
/** Keadaan satu huruf/kata/baris. Jarak dalam pecahan tinggi huruf, putaran dalam derajat. */
export interface UnitState { a: number; dx: number; dy: number; sx: number; sy: number; r: number; blur: number; clip: boolean }
/** p: 0 = belum ada, 1 = di tempatnya. Animasi keluar memakai p yang turun, dengan arah dibalik supaya gerakannya berlanjut. */
function enter(s: UnitState, kind: Letters['in'], p: number, way: 1 | -1): void {
  if (kind === 'none' || p >= 1) return;
  const e = easeOut(p), rest = 1 - e;
  if (p <= 0) { s.a = 0; return; }
  if (kind === 'type') return;
  if (kind === 'fade') s.a *= p;
  else if (kind === 'rise') { s.a *= Math.min(1, p * 2); s.dy += 0.7 * rest * way; }
  else if (kind === 'drop') { s.a *= Math.min(1, p * 3); s.dy -= way > 0 ? 1.1 * (1 - bounceOut(p)) : -1.1 * rest; }
  else if (kind === 'pop') { const k = Math.max(0.01, backOut(p)); s.a *= Math.min(1, p * 4); s.sx *= k; s.sy *= k; }
  else if (kind === 'blur') { s.a *= p; s.blur = 0.4 * (1 - p); }
  else if (kind === 'slide') { s.a *= p; s.dx -= 0.9 * rest * way; }
  else if (kind === 'flip') { s.a *= Math.min(1, p * 3); s.sy *= Math.max(0.01, Math.sin((p * Math.PI) / 2)); }
  else if (kind === 'spin') { s.a *= p; s.r -= 120 * rest * way; s.sx *= Math.max(0.01, e); s.sy *= Math.max(0.01, e); }
  else if (kind === 'reveal') { s.dy += 1.25 * rest * way; s.clip = true; }
}
const spans = (l: Letters, duration: number): [number, number] => [l.in === 'none' ? 0 : Math.min(l.inTime, duration / 2), l.out === 'none' ? 0 : Math.min(l.outTime, duration / 2)];
/** Kemajuan satuan ke-i dari n saat seluruh animasi berjalan k (0..1). Tiap satuan memakai 45% waktunya sendiri, sisanya untuk bergiliran. */
const share = (kind: Letters['in'], k: number, i: number, n: number) => {
  if (kind === 'type') return k * n >= i + (n > 1 ? 0 : 0.001) && k > 0 ? 1 : 0;
  const own = n > 1 ? 0.45 : 1, from = n > 1 ? ((1 - own) * i) / (n - 1) : 0;
  return Math.max(0, Math.min(1, (k - from) / own));
};
export function unitState(l: Letters, i: number, n: number, local: number, duration: number): UnitState {
  const s: UnitState = { a: 1, dx: 0, dy: 0, sx: 1, sy: 1, r: 0, blur: 0, clip: false }, [tin, tout] = spans(l, duration), left = duration - local;
  if (tin && local < tin) enter(s, l.in, share(l.in, local / tin, i, n), 1);
  // Keluar: yang masuk lebih dulu juga pergi lebih dulu.
  if (tout && left < tout) enter(s, l.out, 1 - share(l.out, 1 - left / tout, i, n), -1);
  const turn = local / l.loopTime;
  if (l.loop === 'wave') s.dy -= 0.13 * Math.sin(Math.PI * 2 * (turn - i * 0.09));
  else if (l.loop === 'pulse') { const k = 1 + 0.13 * Math.max(0, Math.sin(Math.PI * 2 * (turn - i * 0.09))); s.sx *= k; s.sy *= k; }
  else if (l.loop === 'shake') { const step = Math.floor(local * 14); s.dx += (noise(i, step) - 0.5) * 0.07; s.dy += (noise(i + 500, step) - 0.5) * 0.09; s.r += (noise(i + 900, step) - 0.5) * 9; }
  else if (l.loop === 'blink') s.a *= (((turn - i * 0.08) % 1) + 1) % 1 < 0.6 ? 1 : 0.18;
  return s;
}

// ---------- susunan ----------
interface Bit { text: string; accent: boolean; num: boolean }
interface Part { text: string; accent: boolean; x: number; y: number; w: number; turn: number }
interface Unit { order: number; line: number; cx: number; cy: number; parts: Part[] }
interface Row { x: number; y: number; width: number; accents: { x: number; w: number; units: number[] }[]; units: number[] }
export interface Layout { x: number; y: number; width: number; height: number; fontSize: number; rows: Row[]; units: Unit[]; orders: number; lines: string[]; radius: number }

const fontOf = (o: TextOverlay, px: number, accent: boolean) => `${px}px "${fontFace(accent && o.accent ? { font: o.accent.font ?? o.font, bold: o.accent.bold, italic: o.italic } : o)}", "Segoe UI Emoji", sans-serif`;
/** Pecah satu paragraf menjadi kata; tiap kata bisa berisi bagian biasa, bagian yang ditonjolkan, dan angka berjalan. */
function wordsOf(o: TextOverlay, para: string, values: Values): Bit[][] {
  if (values.tempat !== undefined) para = para.replaceAll('{tempat}', values.tempat);
  const words: Bit[][] = [[]], spans: [string, boolean][] = [];
  if (o.accent) { let at = 0; for (const m of para.matchAll(/\*([^*]+)\*/g)) { spans.push([para.slice(at, m.index), false], [m[1]!, true]); at = m.index + m[0].length; } spans.push([para.slice(at), false]); } else spans.push([para, false]);
  for (const [text, accent] of spans) text.split(/(\s+)/).forEach((w) => {
    if (!w) return;
    if (/^\s+$/.test(w)) { if (words.at(-1)!.length) words.push([]); return; }
    w.split(values === NONE ? /(?!)/ : /(\{\w+\})/).forEach((b) => { if (b) words.at(-1)!.push(/^\{\w+\}$/.test(b) && values[b.slice(1, -1)] !== undefined ? { text: values[b.slice(1, -1)]!, accent, num: true } : { text: o.uppercase ? b.toLocaleUpperCase('id') : b, accent, num: false }); });
  });
  if (words.length > 1 && !words.at(-1)!.length) words.pop();
  return words;
}
/** Gabungkan kata menjadi bagian sepanjang mungkin supaya jarak antarhurufnya mengikuti font. */
function join(words: readonly Bit[][]): Bit[] {
  const out: Bit[] = [];
  words.forEach((w, i) => w.forEach((b, k) => {
    const last = out.at(-1), space = i > 0 && k === 0;
    if (space && last) { const both = last.accent && b.accent; if (last.num || last.accent !== both) out.push({ text: ' ', accent: both, num: false }); else last.text += ' '; }
    const prev = out.at(-1);
    if (prev && prev.accent === b.accent && !prev.num && !b.num) prev.text += b.text; else out.push({ ...b });
  }));
  return out;
}

export function layoutText(pen: Pen, o: TextOverlay, W: number, H: number, values = restValues(o), like?: Layout): Layout {
  const fs = Math.max(4, o.size * Math.min(W, H)), gap = o.spacing * fs, step = fs * o.lineHeight, limit = o.maxWidth * W;
  pen.save();
  pen.textAlign = 'left';
  let face = '';
  const use = (accent: boolean) => { const f = fontOf(o, fs, accent); if (f !== face) { pen.font = f; face = f; } };
  const size = (s: string, accent: boolean) => { use(accent); return pen.measureText(s).width; };
  let digit = 0;
  /** Lebar tiap huruf angka dibuat sama supaya angka yang berjalan tidak bergoyang. */
  const cell = (ch: string, accent: boolean) => { if (!/\d/.test(ch)) return size(ch, accent); digit ||= Math.max(...'0123456789'.split('').map((d) => size(d, accent))); return digit; };
  const bitWidth = (b: Bit) => (b.num ? graphemes(b.text).reduce((s, c) => s + cell(c, b.accent) + gap, 0) : size(b.text, b.accent) + (gap ? gap * graphemes(b.text).length : 0));
  const lineWidth = (w: readonly Bit[][]) => Math.max(0, join(w).reduce((s, b) => s + bitWidth(b), 0) - gap);

  const lines: Bit[][][] = [];
  for (const para of (o.text || ' ').split('\n')) {
    let line: Bit[][] = [];
    for (const word of wordsOf(o, para, values)) { if (line.length && lineWidth([...line, word]) > limit) { lines.push(line); line = [word]; } else line.push(word); }
    lines.push(line);
  }
  const widths = lines.map(lineWidth), inner = like ? like.width - 2 * o.boxPadX * fs : Math.max(...widths), padX = o.boxPadX * fs, padY = o.boxPadY * fs;
  const width = inner + padX * 2, height = lines.length * step + padY * 2, edge = o.curve || o.origin === 'center' ? null : o.boxColor ? 0 : padX, left = edge === null ? o.x * W - width / 2 : o.origin === 'left' ? o.x * W - edge : o.x * W - width + edge, top = o.y * H - height / 2;
  const arc = (o.curve * Math.PI) / 180, radius = arc ? inner / arc : 0;
  const by = plainLetters(o.letters) ? 'line' : o.letters.by, split = by === 'letter' || !!gap || !!radius;
  const units: Unit[] = [], rows: Row[] = [];
  let order = -1;
  lines.forEach((words, li) => {
    const w = widths[li]!, x0 = o.align === 'left' ? left + padX : o.align === 'right' ? left + width - padX - w : left + (width - w) / 2, y = top + padY + (li + 0.5) * step;
    const row: Row = { x: x0, y, width: w, accents: [], units: [] };
    let x = x0, open = false;
    if (by === 'line') order++;
    /** satuan baru; kata yang terdiri dari dua gaya tetap satu satuan */
    const unit = (fresh: boolean) => { if (fresh || !row.units.length) { units.push({ order, line: li, cx: 0, cy: 0, parts: [] }); row.units.push(units.length - 1); } return units.at(-1)!; };
    for (const b of join(words)) {
      const total = bitWidth(b), mark = b.accent ? { x, w: total - (gap ? gap : 0), units: [] as number[] } : null, from = units.length;
      if (mark) row.accents.push(mark);
      const put = (text: string, at: number, wide: number, fresh: boolean) => { const u = unit(fresh); u.parts.push({ text, accent: b.accent, x: at, y, w: wide, turn: 0 }); };
      if (b.num) {
        if (by !== 'line' && !open) order++;
        let at = x, first = by !== 'line' && !open;
        for (const c of graphemes(b.text)) { const wide = cell(c, b.accent), own = size(c, b.accent); put(c, at + (wide - own) / 2, own, first); at += wide + gap; first = false; }
        open = true;
      } else if (split || by === 'word') {
        const g = graphemes(b.text);
        let before = '', word = '', wordAt = x;
        const flush = () => { if (!word) return; if (!open) order++; put(word, wordAt, size(word, b.accent), !open); open = true; word = ''; };
        g.forEach((c, i) => {
          const at = x + (before ? size(before, b.accent) : 0) + i * gap;
          before += c;
          if (/^\s+$/.test(c)) { if (!split) flush(); open = false; return; }
          if (!split) { if (!word) wordAt = at; word += c; return; }
          const fresh = by === 'letter' ? true : by === 'word' ? !open : false;
          if (by === 'letter' || (by === 'word' && fresh)) order++;
          put(c, at, size(c, b.accent), fresh);
          open = true;
        });
        if (!split) flush();
      } else put(b.text, x, total, false);
      if (mark) for (let i = Math.max(0, from - (from && units.length === from ? 1 : 0)); i < units.length; i++) mark.units.push(i);
      x += total;
    }
    rows.push(row);
  });
  const box: Layout = { x: left, y: top, width, height, fontSize: fs, rows, units, orders: Math.max(1, order + 1), lines: lines.map((l) => join(l).map((b) => b.text).join('')), radius };
  if (radius) bend(box, o, W, H);
  for (const u of units) {
    const xs = u.parts.flatMap((p) => [p.x, p.x + p.w]);
    u.cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    u.cy = u.parts.reduce((s, p) => s + p.y, 0) / Math.max(1, u.parts.length);
  }
  pen.restore();
  return box;
}
/** Letakkan huruf di sepanjang busur; kotaknya dihitung ulang supaya titik tengahnya tetap di o.x, o.y. */
function bend(b: Layout, o: TextOverlay, W: number, H: number): void {
  const cx = o.x * W, mid = b.y + b.height / 2, h = b.fontSize * 0.62;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const u of b.units) for (const p of u.parts) {
    const r = b.radius - (p.y - mid), a = (p.x + p.w / 2 - cx) / b.radius, px = cx + r * Math.sin(a), py = mid + b.radius - r * Math.cos(a), reach = Math.hypot(p.w / 2, h);
    p.x = px - p.w / 2; p.y = py; p.turn = a;
    x0 = Math.min(x0, px - reach); x1 = Math.max(x1, px + reach); y0 = Math.min(y0, py - reach); y1 = Math.max(y1, py + reach);
  }
  if (x0 > x1) return;
  const dy = o.y * H - (y0 + y1) / 2;
  for (const u of b.units) for (const p of u.parts) p.y += dy;
  b.x = Math.min(x0, 2 * cx - x1); b.width = 2 * (cx - b.x); b.y = y0 + dy; b.height = y1 - y0;
}
/** Ruang di luar kotak teks untuk bayangan, cahaya, garis tepi, dan huruf yang sedang bergerak. */
export function textPad(o: TextOverlay, fs: number): number {
  const s = o.shadow ? o.shadowStyle : null, l = o.letters, moves = plainLetters(l) ? 0 : 1.5;
  return Math.ceil(fs * Math.max(0.5, moves, (o.outline ? o.outlineWidth / 2 : 0) + Math.max(s ? s.distance + s.blur * 1.2 : 0.35, (o.glow?.size ?? 0) * 1.7)));
}
/** Penanda keadaan gambar: dua waktu dengan penanda sama menghasilkan gambar yang sama persis. */
export function textKey(o: TextOverlay, orders: number, local: number, live?: Values): string {
  const l = o.letters, [tin, tout] = spans(l, o.duration), left = o.duration - local, out: (string | number)[] = [];
  if (tin && local < tin) out.push(l.in === 'type' ? `i${Math.floor((local / tin) * orders + 1e-9)}` : `i${local.toFixed(4)}`);
  if (tout && left < tout) out.push(l.out === 'type' ? `o${Math.floor((1 - left / tout) * orders + 1e-9)}` : `o${left.toFixed(4)}`);
  if (l.loop === 'shake') out.push(`g${Math.floor(local * 14)}`);
  else if (l.loop === 'blink') out.push(Array.from({ length: orders }, (_, i) => (unitState({ ...l, in: 'none', out: 'none' }, i, orders, local, o.duration).a === 1 ? 1 : 0)).join(''));
  else if (l.loop === 'sweep') { const k = (local / l.loopTime) % 1; out.push(k < 0.55 ? `s${local.toFixed(4)}` : 's'); }
  else if (l.loop !== 'none') out.push(`l${local.toFixed(4)}`);
  if (o.count) out.push(countAt(o.count, local));
  if (live) for (const k in live) if (o.text.includes(`{${k}}`)) out.push(live[k]!);
  return out.join(' ');
}

export function drawRich(pen: Pen, o: TextOverlay, W: number, H: number, local: number, rest = layoutText(pen, o, W, H), live?: Values): Layout {
  const b = o.count || live ? layoutText(pen, o, W, H, { ...countNow(o, local), ...live }, rest) : rest, fs = b.fontSize, l = o.letters, alpha = pen.globalAlpha;
  const state = b.units.map((u) => unitState(l, u.order, b.orders, local, o.duration)), shownOf = (list: readonly number[]) => (list.length ? list.reduce((s, i) => s + Math.min(1, state[i]!.a * Math.min(1, state[i]!.sx)), 0) / list.length : 1);
  pen.save();
  pen.textBaseline = 'middle'; pen.textAlign = 'left'; pen.lineJoin = 'round'; pen.lineCap = 'round';

  // ---- kotak latar ----
  if (o.boxColor) {
    pen.fillStyle = o.boxColor; pen.globalAlpha = alpha * o.boxOpacity;
    pen.beginPath();
    const r = o.boxRadius * fs, px = o.boxPadX * fs, py = o.boxPadY * fs, full = rest;
    if (b.radius) {
      const at = b.units.flatMap((u) => u.parts), thick = b.rows.length * fs * o.lineHeight + py * 2;
      const flat = at.length ? at.reduce((s, p) => s + p.y - (b.radius - b.radius * Math.cos(p.turn)), 0) / at.length : 0, cx = o.x * W, edge = Math.abs(Math.max(...at.map((p) => Math.abs(p.turn)), 0.01)) + (px / Math.abs(b.radius)), n = 64;
      pen.strokeStyle = o.boxColor; pen.lineWidth = thick; pen.lineCap = 'butt';
      for (let i = 0; i <= n; i++) { const a = -edge + (2 * edge * i) / n, x = cx + b.radius * Math.sin(a), y = flat + b.radius - b.radius * Math.cos(a); if (i) pen.lineTo(x, y); else pen.moveTo(x, y); }
      pen.stroke(); pen.lineCap = 'round';
    } else if (o.boxLines) {
      b.rows.forEach((row, i) => { if (row.units.length) { const h = fs * o.lineHeight + py * 2; pen.roundRect(row.x - px, full.y + i * fs * o.lineHeight, row.width + px * 2, h, Math.min(r, h / 2)); } });
      pen.fill('nonzero');
    } else { pen.roundRect(full.x, full.y, full.width, full.height, Math.min(r, full.height / 2)); pen.fill(); }
    pen.globalAlpha = alpha;
  }
  // ---- sorotan kata penting: tumbuh dari kiri mengikuti munculnya kata itu ----
  if (o.accent?.box && !b.radius) for (const row of b.rows) for (const a of row.accents) {
    const k = easeOut(shownOf(a.units));
    if (k <= 0) continue;
    pen.fillStyle = o.accent.box; pen.beginPath(); pen.roundRect(a.x - fs * 0.13, row.y - fs * 0.58, (a.w + fs * 0.26) * k, fs * 1.16, Math.min(fs * 0.16, (a.w * k) / 2)); pen.fill();
  }

  const fill = o.gradient ? gradient(pen, o.color, o.gradient.to, o.gradient.angle, b.x + o.boxPadX * fs, b.y + o.boxPadY * fs, b.width - 2 * o.boxPadX * fs, b.height - 2 * o.boxPadY * fs) : o.color;
  let face = '';
  /** Gambar semua huruf menurut keadaannya. `ink` mengatur kuas sebelum tiap bagian; mengembalikan cara menggambarnya. */
  const pass = (ink: (accent: boolean, s: UnitState) => 'fill' | 'stroke' | null) => {
    pen.save();
    b.units.forEach((u, i) => {
      const s = state[i]!, row = b.rows[u.line]!;
      if (s.a <= 0.002) return;
      pen.save(); face = '';
      pen.globalAlpha = alpha * s.a;
      if (s.clip) { pen.beginPath(); pen.rect(row.x - fs, row.y - (fs * o.lineHeight) / 2, row.width + fs * 2, fs * o.lineHeight); pen.clip(); }
      if (s.dx || s.dy || s.r || s.sx !== 1 || s.sy !== 1) { pen.translate(u.cx + s.dx * fs, u.cy + s.dy * fs); if (s.r) pen.rotate((s.r * Math.PI) / 180); if (s.sx !== 1 || s.sy !== 1) pen.scale(s.sx, s.sy); pen.translate(-u.cx, -u.cy); }
      for (const p of u.parts) {
        const how = ink(p.accent, s);
        if (!how) continue;
        const f = fontOf(o, fs, p.accent);
        if (f !== face) { pen.font = f; face = f; }
        const put = (x: number, y: number) => (how === 'fill' ? pen.fillText(p.text, x, y) : pen.strokeText(p.text, x, y));
        if (p.turn) { pen.save(); pen.translate(p.x + p.w / 2, p.y); pen.rotate(p.turn); put(-p.w / 2, 0); pen.restore(); } else put(p.x, p.y);
      }
      pen.restore();
    });
    pen.restore();
  };
  const edge = o.outline && o.outlineWidth > 0 ? o.outlineWidth * fs : 0, body = (accent: boolean): 'fill' | 'stroke' | null => { if (accent && o.accent?.box) return null; pen.fillStyle = '#000000'; pen.strokeStyle = '#000000'; pen.lineWidth = edge; return edge ? 'stroke' : 'fill'; };
  const line = (k = 1) => { for (const row of b.rows) { const v = shownOf(row.units) * k; if (v > 0) { pen.beginPath(); pen.rect(row.x, row.y + fs * 0.44, row.width * v, fs * 0.075); pen.fill(); } } }, under = o.underline && !b.radius;
  if (o.glow) for (const k of [1, 0.45]) shadowOnly(pen, rgba(o.glow.color, o.glow.strength), o.glow.size * fs * k * 1.6, 0, 0, () => pass(body));
  if (o.shadow) {
    const s = o.shadowStyle ?? { color: '#000000', opacity: 0.55, blur: 0.18, distance: 0.05, angle: 180 }, a = (s.angle * Math.PI) / 180;
    shadowOnly(pen, rgba(s.color, s.opacity), s.blur * fs, Math.sin(a) * s.distance * fs, -Math.cos(a) * s.distance * fs, () => { pass(body); if (under) line(); });
  }
  if (edge) pass((_a, s) => { pen.strokeStyle = o.outline; pen.lineWidth = edge; return s.blur > 0.02 ? null : 'stroke'; });
  const blurry = state.some((s) => s.blur > 0.02), solid = (accent: boolean) => (accent && o.accent?.color ? o.accent.color : o.color);
  // Huruf yang masih buram digambar sebagai bayangannya sendiri: hasilnya sama di semua browser dan tidak memerlukan filter kanvas.
  if (blurry) { pen.save(); pen.shadowOffsetX = FAR; pen.translate(-FAR, 0); pass((accent, s) => { if (s.blur <= 0.02) return null; pen.shadowColor = solid(accent); pen.shadowBlur = s.blur * fs; pen.fillStyle = solid(accent); return 'fill'; }); pen.restore(); }
  pass((accent, s) => { pen.fillStyle = accent && o.accent?.color ? o.accent.color : fill; return s.blur > 0.02 ? null : 'fill'; });
  if (under) { pen.fillStyle = fill; line(); }

  // ---- sapuan warna ----
  if (l.loop === 'sweep') {
    const k = ((local / l.loopTime) % 1) / 0.55, x0 = b.x, w = b.width, band = Math.max(fs * 1.1, w * 0.16);
    if (k < 1) {
      const at = x0 - band + (w + band * 2) * k, g = pen.createLinearGradient(at - band, b.y, at + band, b.y + b.height * 0.35);
      for (const [p, a] of [[0, 0], [0.5, 1], [1, 0]] as const) g.addColorStop(p, rgba(l.color, a));
      pass(() => { pen.fillStyle = g; return 'fill'; });
    }
  } else if (l.loop === 'karaoke') {
    const [tin, tout] = spans(l, o.duration), k = Math.max(0, Math.min(1, (local - tin) / Math.max(0.1, o.duration - tin - tout))), sum = b.rows.reduce((s, r) => s + r.width, 0);
    let left = k * sum;
    pen.save(); pen.beginPath();
    for (const row of b.rows) { const w = Math.min(row.width, left); if (w > 0) pen.rect(row.x - (w >= row.width ? fs : 0) - fs * 0.2, row.y - (fs * o.lineHeight) / 2, w + fs * 0.2 + (w >= row.width ? fs * 2 : 0), fs * o.lineHeight); left -= row.width; }
    pen.clip();
    pass(() => { pen.fillStyle = l.color; return 'fill'; });
    pen.restore();
  }
  // ---- kursor mesin tik ----
  if (l.in === 'type' && local < spans(l, o.duration)[0] && !b.radius) {
    const i = state.findLastIndex((s) => s.a > 0.5), u = b.units[i], p = u?.parts.at(-1), row = b.rows[u?.line ?? 0]!;
    pen.fillStyle = o.color; pen.beginPath(); pen.rect((p ? p.x + p.w : row.x) + fs * 0.06, row.y - fs * 0.48, fs * 0.07, fs * 0.94); pen.fill();
  }
  pen.restore();
  return rest;
}
