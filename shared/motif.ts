/** Motif hias Nusantara yang digambar dari rumus. Semuanya buatan sendiri: terinspirasi bentuk dasar batik dan tenun, bukan salinan kain tertentu. */
import type { Pen } from './pen.ts';
import type { Motif } from './project.ts';

export const MOTIF_LABELS: Record<Motif, string> = { kawung: 'Kawung', parang: 'Parang', tumpal: 'Tumpal', tenun: 'Tenun ikat', songket: 'Songket', truntum: 'Truntum', megamendung: 'Mega mendung', poleng: 'Poleng' };
/** Lebar dan tinggi satu ulangan, dalam satuan besar motif. */
export const TILE: Record<Motif, [number, number]> = { kawung: [1, 1], parang: [1, 1], tumpal: [0.8, 1], tenun: [1, 1], songket: [1, 1], truntum: [1, 1], megamendung: [2, 1], poleng: [1, 1] };

type Cell = (p: Pen, x: number, y: number, c: number, col: number, row: number) => void;
const poly = (p: Pen, at: readonly (readonly [number, number])[]) => { at.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); };
const diamond = (p: Pen, x: number, y: number, rx: number, ry = rx) => poly(p, [[x, y - ry], [x + rx, y], [x, y + ry], [x - rx, y]]);
const dot = (p: Pen, x: number, y: number, r: number) => { p.moveTo(x + r, y); p.ellipse(x, y, r, r, 0, 0, Math.PI * 2); };
const filled = (draw: Cell, rule: 'nonzero' | 'evenodd' = 'evenodd'): Cell => (p, x, y, c, i, j) => { p.beginPath(); draw(p, x, y, c, i, j); p.fill(rule); };

/** Semua fungsi menggambar satu ulangan dengan titik tengah x, y. */
const CELLS: Record<Exclude<Motif, 'parang'>, Cell> = {
  // Empat biji aren menyilang, dengan belahan di tengahnya.
  kawung: filled((p, x, y, c) => {
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2, px = x + Math.cos(a) * c * 0.345, py = y + Math.sin(a) * c * 0.345;
      for (const [rx, ry] of [[0.27, 0.165], [0.15, 0.045]] as const) { p.moveTo(px + Math.cos(a) * rx * c, py + Math.sin(a) * rx * c); p.ellipse(px, py, rx * c, ry * c, a, 0, Math.PI * 2); }
    }
    diamond(p, x, y, c * 0.055);
    diamond(p, x + c / 2, y, c * 0.055);
    diamond(p, x, y + c / 2, c * 0.055);
  }),
  // Barisan segitiga bersusun seperti pinggiran sarung.
  tumpal: filled((p, x, y, c) => {
    const w = c * 0.4, h = c * 0.46;
    poly(p, [[x - w, y + h], [x, y - h], [x + w, y + h]]);
    poly(p, [[x - w * 0.66, y + h * 0.82], [x, y - h * 0.5], [x + w * 0.66, y + h * 0.82]]);
    poly(p, [[x - w * 0.42, y + h * 0.68], [x, y - h * 0.12], [x + w * 0.42, y + h * 0.68]]);
    diamond(p, x, y + h * 0.36, w * 0.13, h * 0.17);
    diamond(p, x + w, y - h * 0.62, w * 0.16, h * 0.2);
  }),
  // Belah ketupat bertangga seperti benang tenun ikat.
  tenun: filled((p, x, y, c) => {
    const n = 12, s = c / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const d = Math.abs(i - (n - 1) / 2) + Math.abs(j - (n - 1) / 2);
      if (d <= 1 || (d >= 3 && d <= 4) || (d >= 6 && d <= 6.5) || d >= 9) p.rect(x + (i - n / 2) * s, y + (j - n / 2) * s, s * 1.02, s * 1.02);
    }
  }, 'nonzero'),
  // Bintang delapan di dalam jala.
  songket: filled((p, x, y, c) => {
    const star: [number, number][] = Array.from({ length: 16 }, (_, k) => { const a = (k * Math.PI) / 8, r = c * (k % 2 ? 0.17 : 0.34); return [x + Math.cos(a) * r, y + Math.sin(a) * r]; });
    poly(p, star);
    diamond(p, x, y, c * 0.09);
    for (const [dx, dy] of [[0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]] as const) { diamond(p, x + dx * c, y + dy * c, c * 0.12); diamond(p, x + dx * c, y + dy * c, c * 0.05); }
    for (const [dx, dy] of [[0.5, 0], [0, 0.5]] as const) diamond(p, x + dx * c, y + dy * c, c * 0.035);
  }),
  // Taburan bunga kecil bergaris jari-jari.
  truntum: filled((p, x, y, c, _i, j) => {
    const ox = j % 2 ? x + c / 2 : x;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, r = c * (k % 2 ? 0.2 : 0.29), w = c * 0.035, cx = Math.cos(a), sx = Math.sin(a);
      poly(p, [[ox + cx * c * 0.075, y + sx * c * 0.075], [ox + cx * r * 0.62 - sx * w, y + sx * r * 0.62 + cx * w], [ox + cx * r, y + sx * r], [ox + cx * r * 0.62 + sx * w, y + sx * r * 0.62 - cx * w]]);
    }
    dot(p, ox, y, c * 0.045);
    dot(p, ox + c / 2, y, c * 0.03);
  }, 'nonzero'),
  // Awan berlapis: garis yang sama, mengecil ke dalam.
  megamendung: (p, x, y, c, _i, j) => {
    const ox = j % 2 ? x + c : x;
    p.lineWidth = c * 0.045;
    for (const k of [1, 0.74, 0.5, 0.28]) {
      const s = c * 0.92 * k, cy = y + c * 0.16 * (1 - k);
      p.beginPath();
      p.moveTo(ox - s, cy + s * 0.34);
      p.bezierCurveTo(ox - s * 1.02, cy, ox - s * 0.66, cy - s * 0.1, ox - s * 0.56, cy + s * 0.06);
      p.bezierCurveTo(ox - s * 0.64, cy - s * 0.38, ox - s * 0.14, cy - s * 0.62, ox + s * 0.04, cy - s * 0.24);
      p.bezierCurveTo(ox + s * 0.24, cy - s * 0.5, ox + s * 0.68, cy - s * 0.3, ox + s * 0.54, cy + s * 0.04);
      p.bezierCurveTo(ox + s * 0.74, cy - s * 0.1, ox + s * 1.02, cy + s * 0.04, ox + s, cy + s * 0.34);
      p.bezierCurveTo(ox + s * 0.5, cy + s * 0.2, ox - s * 0.5, cy + s * 0.2, ox - s, cy + s * 0.34);
      p.closePath();
      p.stroke();
    }
  },
  // Kotak gelap terang bergantian.
  poleng: (p, x, y, c) => {
    const a = p.globalAlpha, h = c / 2;
    p.beginPath(); p.rect(x - h, y - h, h, h); p.fill();
    p.globalAlpha = a * 0.45;
    p.beginPath(); p.rect(x, y - h, h, h); p.rect(x - h, y, h, h); p.fill();
    p.globalAlpha = a;
  },
};
/** Pita miring berisi bilah yang meliuk, dipisah deretan belah ketupat. */
function parang(p: Pen, x0: number, y0: number, x1: number, y1: number, c: number): void {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.hypot(x1 - x0, y1 - y0) / 2 + c, step = c * 0.42;
  p.save();
  p.translate(cx, cy);
  p.rotate(-Math.PI / 4);
  for (let row = Math.floor(-r / c); row * c <= r; row++) {
    const y = row * c, from = Math.floor(-r / step);
    p.beginPath();
    for (let i = from; i * step <= r; i++) {
      const x = i * step, h = c * 0.36;
      p.moveTo(x, y + h);
      p.bezierCurveTo(x + step * 0.1, y + h * 0.2, x + step * 0.62, y + h * 0.35, x + step * 0.52, y - h * 0.35);
      p.bezierCurveTo(x + step * 0.5, y - h * 0.72, x + step * 0.82, y - h * 0.8, x + step * 0.92, y - h * 0.45);
      p.bezierCurveTo(x + step * 1.12, y - h * 0.85, x + step * 0.92, y - h * 1.12, x + step * 0.5, y - h);
      p.bezierCurveTo(x + step * 0.04, y - h * 0.84, x + step * 0.3, y - h * 0.1, x + step * 0.14, y + h * 0.12);
      p.bezierCurveTo(x + step * 0.02, y + h * 0.35, x - step * 0.04, y + h * 0.6, x, y + h);
      p.closePath();
      diamond(p, x + step / 2, y + c / 2, c * 0.06, c * 0.06);
    }
    p.fill('nonzero');
    p.beginPath();
    for (const d of [0.41, 0.59]) p.rect(-r, y + c * d - c * 0.012, r * 2, c * 0.024);
    p.fill();
  }
  p.restore();
}
/**
 * Isi kotak x0..x1, y0..y1 dengan motif sebesar `c` piksel. Pemanggil yang membatasi areanya dengan clip.
 * Ulangan dihitung dari titik tengah kotak, jadi motifnya selalu setangkup.
 */
export function drawMotif(p: Pen, motif: Motif, x0: number, y0: number, x1: number, y1: number, c: number, color: string): void {
  p.save();
  p.fillStyle = color;
  p.strokeStyle = color;
  p.lineJoin = 'round';
  if (motif === 'parang') parang(p, x0, y0, x1, y1, c);
  else {
    const [tw, th] = TILE[motif], w = tw * c, h = th * c, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, nx = Math.ceil((x1 - x0) / w / 2 + 0.5), ny = Math.ceil((y1 - y0) / h / 2 + 0.5);
    for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) CELLS[motif](p, cx + i * w, cy + j * h, c, Math.abs(i), Math.abs(j));
  }
  p.restore();
}
