/**
 * Warna lanjutan: file LUT, warna per bagian (merah, hijau, ...), roda warna, dan kurva.
 * Semuanya dijadikan satu tabel warna 3D, jadi preview (tekstur WebGL) dan ekspor (lut3d FFmpeg) memakai angka yang sama persis.
 */
import { HUES, type ColorPlus, type Curves, type Wheels } from './project.ts';
import { clamp } from './math.ts';

export interface Lut {
  size: number;
  /** r, g, b berurutan; merah berubah paling cepat, seperti isi file .cube */
  data: Float32Array;
}
/** Ukuran tabel hasil gabungan per sumbu. */
export const LUT_SIZE = 33;
type Rgb = [number, number, number];

// ---------- file .cube ----------
/** Membaca file .cube (3D, atau 1D yang diubah menjadi 3D). Melempar Error dengan pesan yang bisa dimengerti. */
export function parseCube(text: string): Lut {
  let size = 0, line1 = 0, lo: number[] = [0, 0, 0], hi: number[] = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.trim();
    if (!s || s.startsWith('#')) continue;
    const word = s.split(/\s+/), key = word[0]!.toUpperCase(), nums = word.slice(1).map(Number);
    if (key === 'LUT_3D_SIZE') size = nums[0]!;
    else if (key === 'LUT_1D_SIZE') line1 = nums[0]!;
    else if (key === 'DOMAIN_MIN') lo = nums;
    else if (key === 'DOMAIN_MAX') hi = nums;
    else if (key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') { lo = [nums[0]!, nums[0]!, nums[0]!]; hi = [nums[1]!, nums[1]!, nums[1]!]; }
    else if (/^[-+.\d]/.test(s)) { const v = word.map(Number); if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error('Isi file LUT ini rusak'); values.push(...v); }
  }
  const n = size || line1;
  if (!Number.isInteger(n) || n < 2 || n > (size ? 129 : 65536)) throw new Error('Ini bukan file LUT .cube yang dikenal');
  if (values.length !== (size ? n ** 3 : n) * 3) throw new Error('File LUT ini tidak lengkap');
  const plain = lo.every((v) => v === 0) && hi.every((v) => v === 1);
  if (size && plain) return { size: n, data: new Float32Array(values) };
  // LUT 1D atau rentang masukan tidak biasa: susun ulang menjadi tabel 3D 0..1.
  const src = size ? { size: n, data: new Float32Array(values) } : null, out = new Float32Array(LUT_SIZE ** 3 * 3);
  const at1 = (x: number, k: number) => { const p = clamp(x, 0, 1) * (n - 1), i = Math.min(n - 2, Math.floor(p)); return values[i * 3 + k]! * (1 - p + i) + values[i * 3 + 3 + k]! * (p - i); };
  eachCell((o, c) => { const q = c.map((v, k) => (v - lo[k]!) / (hi[k]! - lo[k]!)) as Rgb; out.set(src ? sampleLut(src, q) : [at1(q[0], 0), at1(q[1], 1), at1(q[2], 2)], o); });
  return { size: LUT_SIZE, data: out };
}
export function writeCube(l: Lut): string {
  const out = [`LUT_3D_SIZE ${l.size}`];
  for (let i = 0; i < l.data.length; i += 3) out.push(`${l.data[i]!.toFixed(6)} ${l.data[i + 1]!.toFixed(6)} ${l.data[i + 2]!.toFixed(6)}`);
  return `${out.join('\n')}\n`;
}
function eachCell(fn: (offset: number, c: Rgb) => void, n = LUT_SIZE): void {
  for (let b = 0, o = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, o += 3) fn(o, [r / (n - 1), g / (n - 1), b / (n - 1)]);
}
/** Warna pada tabel, trilinear (sama dengan tekstur 3D GPU dan lut3d interp=trilinear). */
export function sampleLut(l: Lut, c: Rgb): Rgb {
  const n = l.size, p = c.map((v) => clamp(v, 0, 1) * (n - 1)) as Rgb, i = p.map((v) => Math.min(n - 2, Math.floor(v))) as Rgb, f = p.map((v, k) => v - i[k]!) as Rgb, out: Rgb = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const x = k & 1, y = (k >> 1) & 1, z = k >> 2, w = (x ? f[0] : 1 - f[0]) * (y ? f[1] : 1 - f[1]) * (z ? f[2] : 1 - f[2]);
    if (!w) continue;
    const o = (i[0] + x + (i[1] + y) * n + (i[2] + z) * n * n) * 3;
    for (let m = 0; m < 3; m++) out[m]! += w * l.data[o + m]!;
  }
  return out;
}

// ---------- kurva ----------
/** Kurva mulus lewat titik-titiknya tanpa melampaui (kubik monoton). Kosong = garis lurus. */
export function curveAt(points: readonly (readonly [number, number])[]): (x: number) => number {
  if (!points.length) return (x) => x;
  const p = [...points].sort((a, b) => a[0] - b[0]).filter((q, i, all) => !i || q[0] - all[i - 1]![0] > 1e-4), n = p.length;
  if (n === 1) { const [px, py] = p[0]!; return (x) => clamp(x + py - px, 0, 1); }
  const d = p.slice(1).map((q, i) => (q[1] - p[i]![1]) / (q[0] - p[i]![0]));
  const m = p.map((_, i) => (i === 0 ? d[0]! : i === n - 1 ? d[n - 2]! : d[i - 1]! * d[i]! <= 0 ? 0 : (2 * d[i - 1]! * d[i]!) / (d[i - 1]! + d[i]!)));
  return (x) => {
    if (x <= p[0]![0]) return p[0]![1];
    if (x >= p[n - 1]![0]) return p[n - 1]![1];
    let i = 0;
    while (x > p[i + 1]![0]) i++;
    const h = p[i + 1]![0] - p[i]![0], u = (x - p[i]![0]) / h, u2 = u * u, u3 = u2 * u;
    return clamp((2 * u3 - 3 * u2 + 1) * p[i]![1] + (u3 - 2 * u2 + u) * h * m[i]! + (3 * u2 - 2 * u3) * p[i + 1]![1] + (u3 - u2) * h * m[i + 1]!, 0, 1);
  };
}
const flatCurves = (c: Curves) => !c.all.length && !c.r.length && !c.g.length && !c.b.length;

// ---------- roda warna ----------
/** Warna murni pada sudut hue, digeser supaya rata-ratanya nol: menambah warna tanpa menambah terang. */
export function tintOf(hue: number): Rgb {
  const a = (hue * Math.PI) / 180;
  return [Math.cos(a), Math.cos(a - (2 * Math.PI) / 3), Math.cos(a + (2 * Math.PI) / 3)];
}
const wheelParts = (w: Wheels) => [w.shadows, w.mids, w.highlights].map((k) => tintOf(k.hue).map((v) => v * k.amount * 0.22 + k.level * 0.24) as Rgb);

// ---------- warna per bagian ----------
const CENTRES = Object.entries(HUES) as [keyof typeof HUES, { at: number }][];
function hueWeights(h: number): [keyof typeof HUES, number][] {
  for (let i = 0; i < CENTRES.length; i++) {
    const [name, { at }] = CENTRES[i]!, [next, b] = CENTRES[(i + 1) % CENTRES.length]!, end = b.at > at ? b.at : b.at + 360;
    const x = h >= at ? h : h + 360;
    if (x >= at && x < end) { const u = (x - at) / (end - at), s = u * u * (3 - 2 * u); return [[name, 1 - s], [next, s]]; }
  }
  return [];
}
function shiftHues(c: Rgb, hues: ColorPlus['hues']): Rgb {
  const max = Math.max(...c), min = Math.min(...c), chroma = max - min, l = (max + min) / 2;
  if (chroma < 1e-5) return c;
  const s = chroma / (1 - Math.abs(2 * l - 1) + 1e-9);
  let h = max === c[0] ? ((c[1] - c[2]) / chroma) * 60 : max === c[1] ? 120 + ((c[2] - c[0]) / chroma) * 60 : 240 + ((c[0] - c[1]) / chroma) * 60;
  h = (h + 360) % 360;
  let turn = 0, sat = 0, light = 0;
  for (const [name, w] of hueWeights(h)) { const k = hues[name]; if (k) { turn += w * k.hue; sat += w * k.saturation; light += w * k.light; } }
  // Warna yang hampir abu-abu tidak ikut berubah, supaya awan dan jalan tidak belang.
  const u = clamp((chroma - 0.02) / 0.13, 0, 1), k = u * u * (3 - 2 * u);
  const H = (h + turn * 40 * k + 360) % 360, S = clamp(s * (1 + sat * k), 0, 1), L = clamp(l + light * 0.25 * k * Math.min(1, chroma * 2.5), 0, 1);
  const C = (1 - Math.abs(2 * L - 1)) * S, X = C * (1 - Math.abs(((H / 60) % 2) - 1)), m = L - C / 2, r = Math.floor(H / 60) % 6;
  const v = ([[C, X, 0], [X, C, 0], [0, C, X], [0, X, C], [X, 0, C], [C, 0, X]] as Rgb[])[r]!;
  return [v[0] + m, v[1] + m, v[2] + m];
}

// ---------- gabungan ----------
const idleWheels = (w: Wheels) => [w.shadows, w.mids, w.highlights].every((k) => k.amount < 0.001 && Math.abs(k.level) < 0.001);
const idleHues = (h: ColorPlus['hues']) => Object.values(h).every((k) => !k || (Math.abs(k.hue) < 0.001 && Math.abs(k.saturation) < 0.001 && Math.abs(k.light) < 0.001));
/** true bila tidak ada yang mengubah warna; ekspor dan preview melewatinya tanpa biaya. */
export const plainColor = (c: ColorPlus) => (!c.lut || c.lut.amount < 0.001) && flatCurves(c.curves) && idleWheels(c.wheels) && idleHues(c.hues);

/** Semua pengaturan menjadi satu tabel. `lut` = isi file yang dipilih (bila ada). null = tidak ada perubahan. */
export function bakeColor(c: ColorPlus, lut: Lut | null): Lut | null {
  if (plainColor(c)) return null;
  const data = new Float32Array(LUT_SIZE ** 3 * 3), all = curveAt(c.curves.all), each = [curveAt(c.curves.r), curveAt(c.curves.g), curveAt(c.curves.b)];
  const mix = c.lut && lut ? c.lut.amount : 0, wheels = idleWheels(c.wheels) ? null : wheelParts(c.wheels), hues = !idleHues(c.hues);
  eachCell((o, start) => {
    let v = start;
    if (mix > 0) { const t = sampleLut(lut!, v); v = v.map((x, k) => clamp(x + (t[k]! - x) * mix, 0, 1)) as Rgb; }
    if (hues) v = shiftHues(v, c.hues);
    if (wheels) {
      const y = clamp(0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2], 0, 1), dark = (1 - y) ** 2, bright = y * y, mid = 1 - dark - bright;
      // Hitam dan putih murni tetap di tempatnya untuk nada tengah; bayangan dan sorotan boleh bergeser.
      v = v.map((x, k) => clamp(x + wheels[0]![k]! * dark + wheels[1]![k]! * mid * 1.4 + wheels[2]![k]! * bright, 0, 1)) as Rgb;
    }
    data.set(v.map((x, k) => each[k]!(all(clamp(x, 0, 1)))), o);
  });
  return { size: LUT_SIZE, data };
}
