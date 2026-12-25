/**
 * Perbaikan warna otomatis dari satu atau beberapa gambar. Sengaja ditahan: lebih baik kurang sedikit daripada
 * terlihat diedit. Rumus di apply() sama dengan grade() di server/kernel/reframe.cl.
 */
import { clamp } from '../../../shared/math.ts';
import type { Grade } from '../../../shared/project.ts';

export type AutoGrade = Pick<Grade, 'exposure' | 'contrast' | 'saturation' | 'temperature' | 'tint' | 'highlights' | 'shadows'>;
export interface Stats {
  /** luma 0..1 pada persentil 2, 25, 50, 75, 98 */
  p2: number; p25: number; p50: number; p75: number; p98: number;
  /** bagian gambar yang sudah putih habis / hitam habis */
  white: number; black: number;
  /** rata-rata Cb, Cr (-0,5..0,5) dari piksel yang nyaris netral, dan berapa bagian gambar yang netral */
  cb: number; cr: number; neutral: number;
  /** rata-rata kepekatan warna */
  chroma: number;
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
  const share = (a: number, b: number) => { let s = 0; for (let i = a; i <= b; i++) s += hist[i]!; return s / n; };
  return { p2: at(0.02), p25: at(0.25), p50: at(0.5), p75: at(0.75), p98: at(0.98), white: share(250, 255), black: share(0, 5), cb: neutral ? cbSum / neutral : 0, cr: neutral ? crSum / neutral : 0, neutral: neutral / n, chroma: chroma / n };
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
  // temperature t menggeser (Cb, Cr) sebesar (-0,06t, +0,06t); tint g sebesar (+0,03g, +0,03g). Dikoreksi separuhnya saja.
  const trust = clamp((s.neutral - 0.04) / 0.2, 0, 1) * (night ? 0.4 : 1);
  const temperature = clamp(((s.cb - s.cr) / 0.12) * 0.5 * trust, -0.3, 0.3), tint = clamp((-(s.cb + s.cr) / 0.06) * 0.25 * trust, -0.1, 0.1);
  const saturation = night ? 1 : clamp(1 + (0.075 - s.chroma) * 1.6, 1, 1.12);
  const r = (v: number) => Math.round(v * 100) / 100 + 0; // + 0 menghilangkan -0
  return { exposure: r(exposure), contrast: r(contrast), saturation: r(saturation), temperature: r(temperature), tint: r(tint), highlights: r(highlights), shadows: r(shadows) };
}

/** Gabungkan ukuran beberapa gambar (nilai tengah tiap ukuran), supaya satu frame aneh tidak menentukan. */
export function combine(list: Stats[]): Stats {
  const mid = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
  return Object.fromEntries((Object.keys(list[0]!) as (keyof Stats)[]).map((k) => [k, mid(list.map((s) => s[k]))])) as unknown as Stats;
}
