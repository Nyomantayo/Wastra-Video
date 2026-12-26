/**
 * Warna sebagian: area (elips, kotak, garis langit) dan pilihan warna yang membatasi satu koreksi.
 * Rumus bobot dan koreksinya kembar dengan masks() di server/kernel/reframe.cl dan MASKS di web/src/engine/shaders.ts.
 *
 * Seperti sensor, area pada klip 360 menempel pada arah dunia (derajat), dan pada video biasa menempel pada gambarnya (persen lebar gambar).
 */
import { gradeLuma, toRgb, toYuv, type Rgb } from './color.ts';
import { apply, clamp, DEG, transpose, type Mat3, type Vec3 } from './math.ts';
import { MASK_SHAPES, type ColorPick, type Mask } from './project.ts';
import { pointAt } from './timeline.ts';

/** Banyaknya angka per area di kernel dan shader. */
export const MASK_FLOATS = 32;
const SHAPE = Object.fromEntries(MASK_SHAPES.map((s, i) => [s, i])) as Record<Mask['shape'], number>;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
export const maskActive = (m: Pick<Mask, 'from' | 'to'>, t: number) => (m.from === null || t >= m.from - 1e-3) && (m.to === null || t <= m.to + 1e-3);

/** Pusat, sumbu kanan, dan ukuran area pada waktu media t. `view` null = video biasa dengan tinggi `tall` x lebarnya. */
function frameOf(m: Mask, t: number, view: Mat3 | null, tall: number): { c: Vec3; r: Vec3; a: number; b: number } {
  const { yaw, pitch } = pointAt(m.keys, t), cos = Math.cos(m.turn * DEG), sin = Math.sin(m.turn * DEG);
  if (!view) {
    const c: Vec3 = [yaw / 100, (-pitch / 100) * tall, 1];
    if (m.shape === 'line') return { c, r: [sin, -cos, 0], a: c[0] * sin - c[1] * cos, b: Math.max(1e-3, m.height / 200) };
    return { c, r: [cos, sin, 0], a: m.width / 200, b: m.height / 200 };
  }
  const y = yaw * DEG, p = pitch * DEG, inv = transpose(view), c: Vec3 = [Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)], right: Vec3 = [Math.cos(y), 0, -Math.sin(y)];
  if (m.shape === 'line') {
    // Semua yang berada di atas garis datar, ke segala arah; kemiringan memutar sumbu tegaknya.
    const up: Vec3 = [sin * right[0], -cos, sin * right[2]];
    return { c: apply(inv, c), r: apply(inv, up), a: Math.asin(clamp(dot(c, up), -1, 1)), b: Math.max(1e-3, (m.height / 2) * DEG) };
  }
  const down = cross(c, right), r = right.map((v, i) => cos * v + sin * down[i]!) as Vec3;
  return { c: apply(inv, c), r: apply(inv, r), a: (m.width / 2) * DEG, b: (m.height / 2) * DEG };
}

/** Angka-angka semua area yang sedang berlaku, siap dikirim ke kernel dan shader. */
export function maskBlock(list: readonly Mask[], t: number, view: Mat3 | null, tall = 1): number[] {
  const out: number[] = [];
  for (const m of list) {
    if (!m.on || m.amount <= 0.001 || !maskActive(m, t)) continue;
    const { c, r, a, b } = frameOf(m, t, view, tall), p = m.pick, soft = p?.soft ?? 0, g = m.grade;
    out.push(
      SHAPE[m.shape], ...c, ...r, a, b, Math.max(1e-3, Math.min(a, b) * Math.max(0.02, m.soft)), m.invert ? 1 : 0, m.amount,
      p ? 1 : 0, p?.hue ?? 0, p?.range ?? 0, 4 + 40 * soft, p?.satLo ?? 0, p?.satHi ?? 1, 0.02 + 0.2 * soft, p?.lightLo ?? 0, p?.lightHi ?? 1, 0.02 + 0.2 * soft,
      g.exposure, g.contrast, g.saturation, g.temperature, g.tint, g.highlights, g.shadows, Math.cos(m.hue * DEG), Math.sin(m.hue * DEG), 0,
    );
  }
  return out;
}

const step = (lo: number, hi: number, x: number) => { const u = clamp((x - lo) / (hi - lo), 0, 1); return u * u * (3 - 2 * u); };
/** Seberapa kuat satu area berlaku di arah v; o = awal angkanya di dalam blok. */
function areaWeight(k: readonly number[], o: number, v: readonly number[], flat: boolean): number {
  const shape = k[o]!, c = k.slice(o + 1, o + 4) as Vec3, r = k.slice(o + 4, o + 7) as Vec3, a = k[o + 7]!, b = k[o + 8]!, f = k[o + 9]!;
  if (shape === SHAPE.all) return 1;
  if (shape === SHAPE.line) return step(-b, b, (flat ? v[0]! * r[0] + v[1]! * r[1] : Math.asin(clamp(dot(v, r), -1, 1))) - a);
  let qx: number, qy: number;
  if (flat) { const x = v[0]! - c[0], y = v[1]! - c[1]; qx = x * r[0] + y * r[1]; qy = y * r[0] - x * r[1]; } else {
    const u = cross(c, r), x = dot(v, r), y = dot(v, u), n = Math.hypot(x, y), s = n > 1e-6 ? Math.acos(clamp(dot(v, c), -1, 1)) / n : 1;
    qx = x * s; qy = y * s;
  }
  if (shape === SHAPE.box) return step(0, f, a - Math.abs(qx)) * step(0, f, b - Math.abs(qy));
  return step(0, f, (1 - Math.hypot(qx / a, qy / b)) * Math.min(a, b));
}
/** Hue (derajat), kepekatan, dan terang yang dipakai pilihan warna. */
export function pickValues(c: Rgb): { hue: number; sat: number; light: number; chroma: number } {
  const max = Math.max(...c), chroma = max - Math.min(...c), light = toYuv(c)[0];
  if (chroma < 1e-5) return { hue: 0, sat: 0, light, chroma };
  const h = max === c[0] ? ((c[1] - c[2]) / chroma) * 60 : max === c[1] ? 120 + ((c[2] - c[0]) / chroma) * 60 : 240 + ((c[0] - c[1]) / chroma) * 60;
  return { hue: (h + 360) % 360, sat: chroma / Math.max(max, 1e-4), light, chroma };
}
function pickWeight(k: readonly number[], o: number, c: Rgb): number {
  if (k[o + 12]! < 0.5) return 1;
  const p = pickValues(c), range = k[o + 14]!, d = Math.abs(((p.hue - k[o + 13]! + 900) % 360) - 180);
  const hue = range >= 179.5 ? 1 : (1 - step(range, range + k[o + 15]!, d)) * step(0.015, 0.05, p.chroma);
  const band = (x: number, lo: number, hi: number, s: number) => step(lo - s, lo, x) * (1 - step(hi, hi + s, x));
  return hue * band(p.sat, k[o + 16]!, k[o + 17]!, k[o + 18]!) * band(p.light, k[o + 19]!, k[o + 20]!, k[o + 21]!);
}
export const maskWeight = (k: readonly number[], o: number, c: Rgb, v: readonly number[], flat: boolean) => { const w = areaWeight(k, o, v, flat) * pickWeight(k, o, c); return (k[o + 10]! > 0.5 ? 1 - w : w) * k[o + 11]!; };
/** Semua koreksi sebagian pada satu titik gambar; dipakai tes sebagai acuan kernel dan shader. */
export function applyMasks(k: readonly number[], c: Rgb, v: readonly number[], flat: boolean): Rgb {
  for (let o = 0; o < k.length; o += MASK_FLOATS) {
    const w = maskWeight(k, o, c, v, flat);
    if (w <= 0) continue;
    const [exposure, contrast, saturation, temperature, tint, highlights, shadows, cos, sin] = k.slice(o + 22, o + 31) as [number, number, number, number, number, number, number, number, number];
    const [y, u0, v0] = toYuv(c), e = exposure * contrast * saturation, u = clamp(u0 * e - 0.06 * temperature + 0.03 * tint, -0.5, 0.5), z = clamp(v0 * e + 0.06 * temperature + 0.03 * tint, -0.5, 0.5);
    const to = toRgb([gradeLuma(y, { exposure, contrast, highlights, shadows }), cos * u - sin * z, sin * u + cos * z]);
    c = c.map((x, i) => x + (to[i]! - x) * w) as Rgb;
  }
  return c;
}

/** Pilihan warna dari satu warna yang diklik di gambar. */
export function pickFrom(c: Rgb): ColorPick {
  const { hue, sat, light, chroma } = pickValues(c), r = (v: number) => Math.round(clamp(v, 0, 1) * 100) / 100;
  // Warna yang nyaris abu-abu tidak punya hue yang bisa dipercaya: pakai terang dan kepekatannya saja.
  if (chroma < 0.05) return { hue: 0, range: 180, satLo: 0, satHi: r(sat + 0.12), lightLo: r(light - 0.18), lightHi: r(light + 0.18), soft: 0.4 };
  return { hue: Math.round(hue), range: 20, satLo: r(sat * 0.45), satHi: 1, lightLo: r(light - 0.35), lightHi: r(light + 0.4), soft: 0.4 };
}
/** Titik-titik tepi area (yaw, pitch dengan satuan keys) untuk digambar di preview. Garis: hanya sekitar arah tengahnya. */
export function maskOutline(m: Mask, t: number, is360: boolean, tall: number, scale = 1): { yaw: number; pitch: number }[] {
  const { yaw, pitch } = pointAt(m.keys, t), cos = Math.cos(m.turn * DEG), sin = Math.sin(m.turn * DEG), a = (m.width / 2) * scale, b = (m.height / 2) * scale, out: { yaw: number; pitch: number }[] = [];
  const edge: [number, number][] = m.shape === 'box'
    ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([x, y], i, all) => { const [nx, ny] = all[(i + 1) % 4]!; return Array.from({ length: 12 }, (_, k): [number, number] => [(x! + ((nx! - x!) * k) / 12) * a, (y! + ((ny! - y!) * k) / 12) * b]); })
    : Array.from({ length: 64 }, (_, i): [number, number] => [Math.cos((i / 32) * Math.PI) * a, Math.sin((i / 32) * Math.PI) * b]);
  const y0 = yaw * DEG, p0 = pitch * DEG, c: Vec3 = [Math.sin(y0) * Math.cos(p0), -Math.sin(p0), Math.cos(y0) * Math.cos(p0)], right: Vec3 = [Math.cos(y0), 0, -Math.sin(y0)], down = cross(c, right);
  for (const [px, py] of edge) {
    const x = cos * px - sin * py, y = sin * px + cos * py;
    if (!is360) { out.push({ yaw: yaw + x, pitch: pitch - y / tall }); continue; }
    const n = Math.hypot(x, y) * DEG, k = n > 1e-9 ? Math.sin(n) / (n / DEG) : 0, v = c.map((q, i) => q * Math.cos(n) + (right[i]! * x + down[i]! * y) * k) as Vec3;
    out.push({ yaw: Math.atan2(v[0], v[2]) / DEG, pitch: -Math.asin(clamp(v[1], -1, 1)) / DEG });
  }
  return out;
}
/** Titik-titik garis langit yang digeser `offset` satuan ke atas garisnya, sepanjang `span` ke kiri dan kanan pusatnya. */
export function lineOutline(m: Mask, t: number, is360: boolean, tall: number, offset: number, span: number): { yaw: number; pitch: number }[] {
  const { yaw, pitch } = pointAt(m.keys, t), cos = Math.cos(m.turn * DEG), sin = Math.sin(m.turn * DEG), n = is360 ? 180 : 48;
  if (!is360) return Array.from({ length: n + 1 }, (_, i) => { const s = ((i / n) * 2 - 1) * span; return { yaw: yaw + cos * s + sin * offset, pitch: pitch - (sin * s - cos * offset) / tall }; });
  const { r: up, a } = frameOf(m, t, [1, 0, 0, 0, 1, 0, 0, 0, 1], tall), h = a + offset * DEG, y0 = yaw * DEG, front: Vec3 = [Math.sin(y0), 0, Math.cos(y0)], side = cross(front, up);
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = ((i / n) * 2 - 1) * span * DEG, v = up.map((q, k) => q * Math.sin(h) + (front[k]! * Math.cos(s) + side[k]! * Math.sin(s)) * Math.cos(h)) as Vec3;
    return { yaw: Math.atan2(v[0], v[2]) / DEG, pitch: -Math.asin(clamp(v[1], -1, 1)) / DEG };
  });
}
