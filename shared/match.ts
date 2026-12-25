/**
 * Menyamakan warna satu gambar dengan gambar acuan. Hasilnya bukan tabel rahasia melainkan pengaturan biasa: kepekatan, roda warna
 * untuk bagian gelap, tengah, dan terang, serta kurva terang. Semuanya masih bisa disetel lagi satu per satu.
 *
 * Yang disamakan adalah suasana (terang, kontras, dan rona per tingkat terang), bukan isi gambarnya: langit biru di acuan tidak boleh
 * membuat hutan ikut biru. Karena itu titik yang hampir netral dihitung jauh lebih berat, dan warna kulit dijaga.
 */
import { colorFn, gradeRgb, plainColor, toYuv, type Rgb } from './color.ts';
import { clamp } from './math.ts';
import { ColorPlus, Grade, type Wheels } from './project.ts';

export interface ColorMatch { grade: Grade; color: ColorPlus }
type Pixels = ArrayLike<number>;
const MARKS = [0.02, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98], ZONES = ['shadows', 'mids', 'highlights'] as const;
/** Bobot roda warna pada satu tingkat terang, sama dengan colorFn(). */
const zones = (y: number) => { const d = (1 - y) ** 2, b = y * y; return [d, (1 - d - b) * 1.4, b]; };

/** Kulit manusia dari yang gelap sampai yang terang berada di sekitar satu arah warna yang sama, yaitu garis kulit di vektorskop. */
export function skin(c: Rgb): number {
  const [y, u, v] = toYuv(c), size = Math.hypot(u, v);
  if (size < 0.02 || size > 0.3 || y < 0.1 || y > 0.92) return 0;
  const turn = Math.abs(((Math.atan2(v, u) * 180) / Math.PI - 123 + 540) % 360 - 180);
  return clamp((24 - turn) / 12, 0, 1);
}
/** Paling banyak ribuan titik yang tersebar rata; hitam pekat dan putih habis tidak ikut. */
function sample(px: Pixels, most = 5000): Rgb[] {
  const n = px.length / 4, step = Math.max(1, Math.floor(n / most)), out: Rgb[] = [];
  for (let i = 0; i < n; i += step) out.push([px[i * 4]! / 255, px[i * 4 + 1]! / 255, px[i * 4 + 2]! / 255]);
  return out;
}
interface Look { marks: number[]; tint: Rgb[]; share: number[]; chroma: number }
function study(list: readonly Rgb[]): Look {
  const light = list.map((c) => toYuv(c)[0]), sorted = [...light].sort((a, b) => a - b), at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const offs = list.map((c) => { const mean = (c[0] + c[1] + c[2]) / 3; return c.map((v) => v - mean) as Rgb; }), keep = list.map((c) => { const max = Math.max(...c); return max > 0.985 || max < 0.02 ? 0 : 1 - 0.75 * skin(c); });
  const share = [0, 0, 0];
  let tint: Rgb[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], chroma = 0, count = 0;
  /** Rona cahaya pada satu tingkat terang. */
  const cast = (y: number): Rgb => { const z = zones(y), all = z[0]! + z[1]! + z[2]!; return [0, 1, 2].map((m) => (tint[0]![m]! * z[0]! + tint[1]![m]! * z[1]! + tint[2]![m]! * z[2]!) / all) as Rgb; };
  const size = (c: Rgb, away: Rgb) => { const d = c.map((v, m) => v - away[m]!); return Math.max(...d) - Math.min(...d); };
  // Putaran kedua mencari "abu-abu" di sekitar rona dari putaran pertama: di bawah lampu kuning, dinding putih pun tampak kuning.
  for (let round = 0; round < 2; round++) {
    const next: Rgb[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], total = [0, 0, 0];
    offs.forEach((c, i) => {
      if (!keep[i]) return;
      const w = (Math.exp(-((size(c, cast(light[i]!)) / 0.14) ** 2)) + 0.06) * keep[i]!;
      zones(light[i]!).forEach((z, k) => { total[k]! += w * z; for (let m = 0; m < 3; m++) next[k]![m]! += w * z * c[m]!; });
    });
    tint = next.map((t, k) => t.map((v) => v / Math.max(1e-6, total[k]!)) as Rgb);
    total.forEach((t, k) => { share[k] = t / Math.max(1, list.length); });
  }
  // Kepekatan dihitung dari rona cahayanya, bukan dari abu-abu murni; kalau tidak, cahaya hangat terbaca sebagai warna yang pekat.
  // Kulit ikut penuh di sini: abu-abu di bawah lampu hangat mirip kulit, dan mengurangi bobotnya membuat acuan tampak lebih pekat.
  offs.forEach((c, i) => { if (!keep[i]) return; chroma += size(c, cast(light[i]!)); count++; });
  return { marks: MARKS.map(at), tint, share, chroma: chroma / Math.max(1, count) };
}
/** Geseran merah, hijau, biru yang berjumlah nol -> arah dan kuat pada roda (kebalikan tintOf). */
function toWheel([r, g, b]: Rgb): { hue: number; amount: number } {
  const y = (g - b) / Math.sqrt(3), size = Math.hypot(r, y) / 0.22;
  return size < 0.005 ? { hue: 0, amount: 0 } : { hue: Math.round(((Math.atan2(y, r) * 180) / Math.PI + 360) % 360), amount: Math.round(Math.min(0.6, size) * 1000) / 1000 };
}

/**
 * `from` = gambar yang akan diubah, tanpa koreksinya sendiri; `to` = acuan seperti yang terlihat. Keduanya RGBA 8-bit.
 * strength 0..1 mengencerkan hasilnya.
 */
export function matchColor(from: Pixels, to: Pixels, strength = 1): ColorMatch {
  const src = sample(from), want = study(sample(to));
  const push: Rgb[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let saturation = 1, curve: [number, number][] = [];
  const build = (k: number): ColorMatch => {
    const wheels = Object.fromEntries(ZONES.map((z, i) => [z, { ...toWheel(push[i]!.map((v) => v * k) as Rgb), level: 0 }])) as Wheels;
    const all = curve.map(([x, y]): [number, number] => [x, Math.round((x + (y - x) * k) * 1000) / 1000]);
    return { grade: Grade.parse({ saturation: Math.round((1 + (saturation - 1) * k) * 100) / 100 }), color: ColorPlus.parse({ wheels, curves: { all: all.every(([x, y]) => Math.abs(x - y) < 0.006) ? [] : all } }) };
  };
  const run = (m: ColorMatch, list: readonly Rgb[]) => { const f = plainColor(m.color) ? (v: Rgb) => v : colorFn(m.color, null); return list.map((c) => f(gradeRgb(c, m.grade))); };
  // Kurva, roda, dan kepekatan saling memengaruhi, jadi dicocokkan bergantian beberapa kali.
  for (let round = 0; round < 5; round++) {
    const bare = build(1);
    const before = study(run({ grade: bare.grade, color: { ...bare.color, curves: { all: [], r: [], g: [], b: [] } } }, src)).marks;
    curve = tone(before, want.marks);
    const now = study(run(build(1), src));
    // Geseran roda terjadi sebelum kurva, jadi dibagi kemiringan kurva di tingkat terang itu.
    const slope = (y: number) => { const i = clamp(curve.findIndex(([, v]) => v >= y), 1, Math.max(1, curve.length - 1)), a = curve[i - 1], b = curve[i]; return a && b ? clamp((b[1] - a[1]) / Math.max(0.01, b[0] - a[0]), 0.5, 2) : 1; };
    [0.2, 0.5, 0.8].forEach((y, k) => {
      const trust = clamp(Math.min(now.share[k]!, want.share[k]!) / 0.04, 0, 1);
      for (let m = 0; m < 3; m++) push[k]![m] = clamp(push[k]![m]! + ((want.tint[k]![m]! - now.tint[k]![m]!) * 0.6 * trust) / slope(y), -0.12, 0.12);
    });
    saturation = clamp(saturation * Math.sqrt(Math.max(0.01, want.chroma) / Math.max(0.01, now.chroma)), 0.6, 1.5);
  }
  // Kulit boleh menghangat atau mendingin sedikit, tetapi tidak sampai kehijauan atau keunguan.
  let k = 1;
  const faces: Rgb[] = [[0.86, 0.68, 0.58], [0.72, 0.52, 0.42], [0.45, 0.31, 0.24]];
  const off = (m: ColorMatch) => Math.max(...run(m, faces).map((c) => { const [, u, v] = toYuv(c); return Math.hypot(u, v) < 0.015 ? 0 : Math.abs(((Math.atan2(v, u) * 180) / Math.PI - 123 + 540) % 360 - 180); }));
  const full = push.map((p) => [...p] as Rgb);
  while (k > 0.3 && off(build(1)) > 32) { k -= 0.1; push.forEach((p, i) => p.forEach((_, m) => { p[m] = full[i]![m]! * k; })); }
  return build(clamp(strength, 0, 1));
}
/** Kurva terang dari persentil: selalu naik, tidak terlalu curam, dan ujungnya tidak ditarik habis. */
function tone(from: readonly number[], to: readonly number[]): [number, number][] {
  const pts: [number, number][] = [];
  from.forEach((x, i) => {
    const y = clamp(to[i]!, x - 0.3, x + 0.3), last = pts.at(-1);
    if (last && x - last[0] < 0.05) return;
    pts.push([x, last ? clamp(y, last[1] + (x - last[0]) * 0.35, last[1] + (x - last[0]) * 2.6) : y]);
  });
  const [a, b] = [pts[0]!, pts.at(-1)!], r = (v: number) => Math.round(clamp(v, 0, 1) * 1000) / 1000;
  const out: [number, number][] = pts.map(([x, y]) => [r(x), r(y)]);
  // Di luar rentang isi gambarnya kurva kembali pelan ke hitam dan putih murni.
  if (a[0] > 0.04) out.unshift([0, r(Math.max(0, a[1] - a[0] * 1.2))]);
  if (b[0] < 0.96) out.push([1, r(Math.max(b[1], Math.min(1, b[1] + (1 - b[0]) * 1.2)))]);
  return out;
}

/** Pengali merah, hijau, biru yang membuat warna c menjadi abu-abu tanpa mengubah terangnya. null = bukan warna yang bisa dipercaya. */
export function whiteFrom(c: Rgb): Rgb | null {
  const y = toYuv(c)[0];
  if (y < 0.06 || Math.max(...c) > 0.995 || Math.min(...c) < 0.02) return null;
  return c.map((v) => Math.round(clamp(y / v, 0.25, 4) * 1000) / 1000) as Rgb;
}
