/**
 * Perbaikan warna otomatis dari satu atau beberapa gambar. Sengaja ditahan: lebih baik kurang sedikit daripada
 * terlihat diedit. Rumus di apply() sama dengan grade() di server/kernel/reframe.cl.
 */
import { clamp } from '../../../shared/math.ts';
import type { Grade } from '../../../shared/project.ts';

/** `white` masuk ke color.white; sisanya grade biasa. */
export type AutoGrade = Pick<Grade, 'exposure' | 'contrast' | 'saturation' | 'temperature' | 'tint' | 'highlights' | 'shadows'> & { white: Rgb | null };
type Rgb = [number, number, number];
export interface Stats {
  /** luma 0..1 pada persentil 2, 25, 50, 75, 98 */
  p2: number; p25: number; p50: number; p75: number; p98: number;
  /** bagian gambar yang sudah putih habis / hitam habis */
  white: number; black: number;
  /** rata-rata Cb, Cr (-0,5..0,5) dari piksel yang nyaris netral, dan berapa bagian gambar yang netral */
  cb: number; cr: number; neutral: number;
  /** rata-rata kepekatan warna */
  chroma: number;
  /** warna cahaya: pengali merah, hijau, biru yang menetralkannya, dan bagian gambar yang mendukungnya */
  red: number; green: number; blue: number; proof: number;
}

/**
 * Menebak warna cahaya. Dicoba dari dua dugaan (gambarnya sudah netral, dan rata-rata bagian terangnya abu-abu), lalu masing-masing
 * dirapatkan ke titik-titik yang menjadi hampir abu-abu. Dugaan yang didukung lebih banyak titik yang dipakai, jadi daun,
 * langit, atau tembok berwarna tidak dikira warna cahaya.
 */
function light(pixels: Uint8ClampedArray | Uint8Array): { gain: Rgb; proof: number } {
  const list: Rgb[] = [], step = Math.max(1, Math.floor(pixels.length / 4 / 6000)) * 4, power: Rgb = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += step) {
    const c: Rgb = [pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255], max = Math.max(...c);
    if (max > 0.98 || max < 0.08) continue;
    list.push(c);
    for (let k = 0; k < 3; k++) power[k]! += c[k]! ** 5;
  }
  if (list.length < 50) return { gain: [1, 1, 1], proof: 0 };
  const level = (g: Rgb): Rgb => { const y = 0.2126 / g[0] + 0.7152 / g[1] + 0.0722 / g[2]; return g.map((v) => clamp(v * y, 0.55, 1.9)) as Rgb; }; // terang abu-abu tidak berubah
  const tighten = (start: Rgb) => {
    let gain = start, proof = 0;
    for (let round = 0; round < 8; round++) {
      const sum: Rgb = [0, 0, 0];
      let total = 0;
      for (const c of list) {
        const v = c.map((x, k) => x * gain[k]!) as Rgb, max = Math.max(...v), w = Math.exp(-(((max - Math.min(...v)) / max / 0.11) ** 2));
        total += w;
        for (let k = 0; k < 3; k++) sum[k]! += (w * c[k]!) / max;
      }
      proof = total / list.length;
      if (total < 1e-3) break;
      const mean = (sum[0] + sum[1] + sum[2]) / 3;
      gain = level(sum.map((v) => mean / v) as Rgb);
    }
    return { gain, proof };
  };
  const root = power.map((v) => v ** 0.2) as Rgb, mean = (root[0] + root[1] + root[2]) / 3, same = tighten([1, 1, 1]), other = tighten(level(root.map((v) => mean / v) as Rgb));
  return other.proof > same.proof * 1.15 ? other : same;
}

/** pixels = RGBA 8-bit */
export function measure(pixels: Uint8ClampedArray | Uint8Array): Stats {
  const hist = new Float64Array(256), n = pixels.length / 4;
  let cbSum = 0, crSum = 0, neutral = 0, chroma = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]! / 255, g = pixels[i + 1]! / 255, b = pixels[i + 2]! / 255, y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const cb = (b - y) / 1.8556, cr = (r - y) / 1.5748, c = Math.hypot(cb, cr);
    hist[Math.min(255, Math.round(y * 255))]!++;
    chroma += c;
    // Hanya warna pudar di tengah rentang terang yang bisa dipercaya sebagai petunjuk white balance.
    if (y > 0.2 && y < 0.9 && c < 0.09) { neutral++; cbSum += cb; crSum += cr; }
  }
  const at = (p: number) => { let s = 0; for (let i = 0; i < 256; i++) { s += hist[i]!; if (s >= p * n) return i / 255; } return 1; };
  const { gain, proof } = light(pixels), share = (a: number, b: number) => { let s = 0; for (let i = a; i <= b; i++) s += hist[i]!; return s / n; };
  return { p2: at(0.02), p25: at(0.25), p50: at(0.5), p75: at(0.75), p98: at(0.98), white: share(250, 255), black: share(0, 5), cb: neutral ? cbSum / neutral : 0, cr: neutral ? crSum / neutral : 0, neutral: neutral / n, chroma: chroma / n, red: gain[0], green: gain[1], blue: gain[2], proof };
}

/** Luma setelah koreksi, sama dengan kernel (tanpa fade dan vignette). */
export function applyLuma(y0: number, g: Pick<Grade, 'exposure' | 'contrast' | 'shadows' | 'highlights'>): number {
  let y = clamp((y0 * g.exposure - 0.5) * g.contrast + 0.5, 0, 1);
  y += (g.shadows > 0 ? 1.6 : 0.9) * g.shadows * y * (1 - y) ** 2;
  y += (g.highlights > 0 ? 0.9 : 1.6) * g.highlights * y * y * (1 - y);
  return y;
}

export function autoGrade(s: Stats): AutoGrade {
  // Malam: gelap, tetapi lampunya terang atau hampir semuanya hitam. Suasana gelapnya dipertahankan.
  const night = s.p75 < 0.16 || (s.p50 < 0.12 && s.black > 0.15);
  const target = night ? Math.min(0.2, s.p50 * 1.35) : 0.43;
  let exposure = Math.sqrt(target / Math.max(0.04, s.p50)); // akar = koreksi setengah jalan
  exposure = clamp(exposure, 0.88, night ? 1.15 : 1.3);
  // Bagian terang tidak boleh habis karena dinaikkan.
  if (exposure > 1) exposure = Math.max(1, Math.min(exposure, 1.03 / Math.max(0.5, s.p98)));
  const highlights = -clamp((s.p98 * exposure - 0.86) * 1.6 + s.white * 3, 0, night ? 0.25 : 0.5);
  const dark = clamp((0.3 - s.p25 * exposure) / 0.3, 0, 1);
  const shadows = night ? 0.1 : clamp(dark * 0.5 - (s.p50 > 0.5 ? 0.1 : 0), 0, 0.4);
  // Gambar pudar (hitamnya abu-abu) diberi kontras; yang hitamnya sudah pekat tidak, supaya bagian gelap tidak hilang.
  const span = s.p98 - s.p2, contrast = night ? 1 : clamp(1 + Math.min((0.78 - span) * 0.35, s.p2 * 0.9), 1, 1.14);
  // Warna cahaya dibetulkan dengan pengali per warna (seperti pipet putih), bukan dengan digeser rata: bagian gelap tidak ikut berubah rona.
  // Selisih kecil sering disengaja (senja, lampu hangat), jadi hanya sebagian; yang jelas salah dibetulkan hampir penuh.
  const pull = [s.red, s.green, s.blue].map((v) => Math.log(v)), size = Math.max(...pull) - Math.min(...pull), k = clamp((s.proof - 0.03) / 0.12, 0, 1) * clamp(0.35 + size * 1.1, 0, 0.85) * (night ? 0.4 : 1);
  const white = size * k < 0.03 ? null : (pull.map((v) => Math.round(Math.exp(v * k) * 1000) / 1000) as Rgb);
  const saturation = night ? 1 : clamp(1 + (0.075 - s.chroma) * 1.6, 1, 1.12);
  const r = (v: number) => Math.round(v * 100) / 100 + 0; // + 0 menghilangkan -0
  return { exposure: r(exposure), contrast: r(contrast), saturation: r(saturation), temperature: 0, tint: 0, highlights: r(highlights), shadows: r(shadows), white };
}

/** Gabungkan ukuran beberapa gambar (nilai tengah tiap ukuran), supaya satu frame aneh tidak menentukan. */
export function combine(list: Stats[]): Stats {
  const mid = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
  return Object.fromEntries((Object.keys(list[0]!) as (keyof Stats)[]).map((k) => [k, mid(list.map((s) => s[k]))])) as unknown as Stats;
}
