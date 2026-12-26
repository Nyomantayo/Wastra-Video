/**
 * Rekaman log ke warna biasa (Rec.709), memakai rumus yang diterbitkan pembuat kameranya:
 *   Sony      "Technical Summary for S-Gamut3.Cine/S-Log3 and S-Gamut3/S-Log3"
 *   Canon     "Canon Log 3" pada Input Transform Version 202007 for EOS C300 Mark II
 *   Panasonic "VARICAM V-Log/V-Gamut" (2014)
 *   Apple     "Apple Log Profile White Paper" (2023)
 *   DJI       "White Paper on D-Log and D-Gamut" (2017)
 * Hanya angka dari dokumen itu yang dipakai; tidak ada file LUT milik pabrikan di sini.
 */
import type { LogKind } from './project.ts';
import { clamp, mul, type Mat3 } from './math.ts';

type Xy = readonly [number, number];
interface Camera { linear: (x: number) => number; primaries: readonly [Xy, Xy, Xy]; /** angka log dihitung dari kode 10-bit utuh (0..1023), bukan dari sinyal video */ code: boolean }

const REC2020 = [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]] as const;
const CAMERAS: Record<LogKind, Camera> = {
  slog3: { code: true, primaries: [[0.766, 0.275], [0.225, 0.8], [0.089, -0.087]], linear: (y) => (y >= 171.2102946929 / 1023 ? 10 ** ((y * 1023 - 420) / 261.5) * 0.19 - 0.01 : ((y * 1023 - 95) * 0.01125) / (171.2102946929 - 95)) },
  clog3: { code: true, primaries: [[0.74, 0.27], [0.17, 1.14], [0.08, -0.1]], linear: (y) => 0.9 * (y < 0.097465473 ? -(10 ** ((0.12783901 - y) / 0.36726845) - 1) / 14.98325 : y <= 0.15277891 ? (y - 0.12512219) / 1.9754798 : (10 ** ((y - 0.12240537) / 0.36726845) - 1) / 14.98325) },
  vlog: { code: true, primaries: [[0.73, 0.28], [0.165, 0.84], [0.1, -0.03]], linear: (y) => (y < 0.181 ? (y - 0.125) / 5.6 : 10 ** ((y - 0.598206) / 0.241514) - 0.00873) },
  applelog: { code: false, primaries: REC2020, linear: (y) => (y >= 47.28711236 * (0.01 + 0.05641088) ** 2 ? 2 ** ((y - 0.69336945) / 0.08550479) - 0.00964052 : y >= 0 ? Math.sqrt(y / 47.28711236) - 0.05641088 : -0.05641088) },
  dlog: { code: true, primaries: [[0.71, 0.31], [0.21, 0.88], [0.09, -0.08]], linear: (y) => (y <= 0.14 ? (y - 0.0929) / 6.025 : (10 ** (3.89616 * y - 2.27752) - 0.0108) / 0.9892) },
};
/** Terang yang dipantulkan benda (0,18 = abu-abu tengah) dari sinyal video 0..1. `wide` = berkasnya memakai seluruh rentang angka. */
export function logToLinear(kind: LogKind, v: number, wide = false): number {
  const c = CAMERAS[kind];
  return c.linear(c.code && !wide ? (64 + 876 * v) / 1023 : v);
}

function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, k = 1 / (a * A + b * B + c * C);
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
}
/** RGB linear dengan warna dasar tertentu (putih D65) ke XYZ. */
function toXyz(p: readonly [Xy, Xy, Xy]): Mat3 {
  const col = ([x, y]: Xy) => [x / y, 1, (1 - x - y) / y] as const, [r, g, b] = p.map(col) as [ReturnType<typeof col>, ReturnType<typeof col>, ReturnType<typeof col>], w = col([0.3127, 0.329]);
  const m: Mat3 = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]], i = invert(m);
  const s = [0, 3, 6].map((o) => i[o]! * w[0] + i[o + 1]! * w[1] + i[o + 2]! * w[2]);
  return m.map((v, k) => v * s[k % 3]!) as Mat3;
}
const REC709: Mat3 = invert(toXyz([[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]]));

/** Sampai setengah terang putih dipertahankan apa adanya; di atasnya dilandaikan supaya langit dan lampu tidak langsung habis. */
const KNEE = 0.5, PEAK = 12;
function shoulder(x: number): number {
  if (x <= KNEE) return x;
  const s = (x - KNEE) / (1 - KNEE), w = (PEAK - KNEE) / (1 - KNEE);
  return Math.min(1, KNEE + ((1 - KNEE) * s * (1 + s / (w * w))) / (1 + s));
}
const signal = (x: number) => (x < 0.018 ? 4.5 * x : 1.099 * x ** 0.45 - 0.099);

/** Fungsi warna: sinyal log 0..1 dari videonya -> sinyal Rec.709 0..1. */
export function fromLog(kind: LogKind, wide = false): (c: readonly [number, number, number]) => [number, number, number] {
  const m = mul(REC709, toXyz(CAMERAS[kind].primaries));
  return (c) => {
    const [r, g, b] = c.map((v) => logToLinear(kind, v, wide)) as [number, number, number];
    const v = [0, 3, 6].map((o) => m[o]! * r + m[o + 1]! * g + m[o + 2]! * b) as [number, number, number], y = Math.max(0, 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]), low = Math.min(...v);
    // Warna yang terlalu pekat untuk Rec.709 dipudarkan sampai muat; memotongnya begitu saja menggeser warnanya.
    const k = low < 0 ? y / Math.max(1e-9, y - low) : 1;
    return v.map((x) => clamp(signal(shoulder(Math.max(0, y + (x - y) * k))), 0, 1)) as [number, number, number];
  };
}
