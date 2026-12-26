/** Bagian Canvas 2D yang dipakai untuk menggambar teks, bentuk, dan motif; dipenuhi oleh browser maupun @napi-rs/canvas. */
export interface Pen {
  font: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  lineCap: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
  globalCompositeOperation: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  measureText(s: string): { width: number };
  fillText(s: string, x: number, y: number): void;
  strokeText(s: string, x: number, y: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number): void;
  ellipse(x: number, y: number, rx: number, ry: number, turn: number, from: number, to: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, r: number): void;
  setLineDash(v: number[]): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop(at: number, color: string): void };
  fill(rule?: 'nonzero' | 'evenodd'): void;
  stroke(): void;
  clip(rule?: 'nonzero' | 'evenodd'): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(a: number): void;
  scale(x: number, y: number): void;
}
export const rgba = (hex: string, a: number) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
/** Gradasi lurus menutupi kotak; sudut seperti CSS (180 = atas ke bawah). */
export function gradient(pen: Pen, from: string, to: string, angle: number, x: number, y: number, w: number, h: number): unknown {
  const a = (angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a), l = (Math.abs(dx) * w + Math.abs(dy) * h) / 2, cx = x + w / 2, cy = y + h / 2;
  const g = pen.createLinearGradient(cx - dx * l, cy - dy * l, cx + dx * l, cy + dy * l);
  g.addColorStop(0, from); g.addColorStop(1, to);
  return g;
}
export const easeOut = (x: number) => 1 - (1 - x) ** 3;
/** Melewati ukuran akhir sedikit lalu kembali, seperti stiker yang ditempel. */
export const backOut = (x: number) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
/** Jatuh lalu memantul beberapa kali. */
export function bounceOut(x: number): number {
  const n = 7.5625, d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}
/** Angka acak tetap 0..1 dari dua bilangan bulat; sama di browser dan server. */
export function noise(a: number, b: number): number {
  let x = (Math.imul(a + 11, 73856093) ^ Math.imul(b + 7, 19349663)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 8) / 16777216;
}
/** Bayangan tanpa bendanya: benda digambar jauh di luar kanvas, bayangannya digeser kembali. */
export const FAR = 16000;
export function shadowOnly(pen: Pen, color: string, blur: number, dx: number, dy: number, draw: () => void): void {
  pen.save();
  pen.shadowColor = color; pen.shadowBlur = blur; pen.shadowOffsetX = dx + FAR; pen.shadowOffsetY = dy;
  pen.translate(-FAR, 0);
  draw();
  pen.restore();
}
