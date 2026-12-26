/**
 * Bayangan lembut di belakang bingkai klip. Rumus yang sama dipakai ekspor (digambar ke PNG) dan preview (SHADOW_GLSL);
 * ubah keduanya bersamaan. Semua ukuran relatif terhadap sisi terpendek kanvas supaya sama di semua resolusi.
 */
import { clamp } from './math.ts';

export const SHADOW = { spread: 0.055, drop: 0.018, dark: 0.62 };
export interface Box { x: number; y: number; width: number; height: number; corner: number }

/** Kegelapan 0..1 pada titik (px, py) di kanvas W x H untuk bingkai `b`; semua dalam piksel. */
export function shadowAt(px: number, py: number, b: Box, W: number, H: number, amount: number): number {
  const S = Math.min(W, H), s = SHADOW.spread * S, hx = b.width / 2, hy = b.height / 2, r = Math.max(b.corner, s * 0.5);
  const qx = Math.abs(px - b.x - hx) - hx + r, qy = Math.abs(py - b.y - SHADOW.drop * S - hy) - hy + r;
  const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r, k = clamp((d + s) / (2 * s), 0, 1);
  return amount * SHADOW.dark * (1 - k * k * (3 - 2 * k));
}
export const SHADOW_GLSL = `
uniform vec4 box;      // kiri, atas, lebar, tinggi bingkai dalam piksel
uniform vec2 dim;      // ukuran kanvas dalam piksel
uniform float corner, amount;
void main() {
  float S = min(dim.x, dim.y), s = ${SHADOW.spread} * S, r = max(corner, s * 0.5);
  vec2 h = box.zw * 0.5, q = abs(uv * dim - box.xy - vec2(0.0, ${SHADOW.drop} * S) - h) - h + r;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r, k = clamp((d + s) / (2.0 * s), 0.0, 1.0);
  color = vec4(0.0, 0.0, 0.0, amount * ${SHADOW.dark} * (1.0 - k * k * (3.0 - 2.0 * k)));
}`;
