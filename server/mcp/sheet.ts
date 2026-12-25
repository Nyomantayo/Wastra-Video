/** Menyusun beberapa frame menjadi satu gambar berlabel dengan garis bantu derajat, untuk dilihat AI agent. */
import path from 'node:path';
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { projectionRadius, type CameraState } from '../../shared/camera.ts';
import { apply, DEG, mul, rotX, rotY, rotZ, transpose } from '../../shared/math.ts';
import type { TextOverlay } from '../../shared/project.ts';
import { measureText, type TextContext } from '../../shared/text.ts';
import { useFont } from '../lib/fonts.ts';

/** Sisi terpanjang gambar; di atas ini model bahasa mengecilkannya lagi sehingga label kabur. */
export const MAX_SIDE = 1568;
const HEAD = 24, GAP = 6, BG = '#15171c';
const font = (px: number, bold = true) => `${px}px "Inter-${bold ? 700 : 400}", "Segoe UI", sans-serif`;

export interface Tile { image: Buffer; label: string; grid?: { type: 'pano' } | { type: 'view'; cam: CameraState } }
export interface Wave { peaks: number[]; rate: number; from: number; to: number; marks?: number[] }

/** Jumlah kolom yang membuat kotak-kotak sebesar mungkin dalam batas ukuran. */
export function plan(count: number, aspect: number, maxH = MAX_SIDE): { cols: number; w: number; h: number } {
  let best = { cols: 1, w: 0, h: 0 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const w = Math.min((MAX_SIDE - (cols - 1) * GAP) / cols, ((maxH - rows * HEAD - (rows - 1) * GAP) / rows) * aspect);
    if (w > best.w + 1) best = { cols, w, h: w / aspect };
  }
  const even = (v: number) => Math.max(64, Math.floor(v / 2) * 2);
  return { cols: best.cols, w: even(best.w), h: even(best.h) };
}

function outlined(c: SKRSContext2D, s: string, x: number, y: number, color = '#ffffff') {
  c.lineJoin = 'round'; c.lineWidth = 3.5; c.strokeStyle = 'rgba(0,0,0,0.85)'; c.strokeText(s, x, y);
  c.fillStyle = color; c.fillText(s, x, y);
}
const signed = (v: number) => (v > 0 ? `+${v}` : `${v}`);

/** Panorama: tepi kiri yaw -180, tengah 0, kanan +180; atas pitch +90, bawah -90. */
function panoGrid(c: SKRSContext2D, w: number, h: number) {
  const fine = w > 1000 ? 10 : 15, size = w > 1000 ? 15 : 12;
  for (let yaw = -180 + fine; yaw < 180; yaw += fine) {
    const x = ((yaw + 180) / 360) * w, major = yaw % 30 === 0;
    c.strokeStyle = yaw === 0 ? 'rgba(255,214,10,0.8)' : `rgba(255,255,255,${major ? 0.32 : 0.1})`; c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
  }
  for (let pitch = -75; pitch <= 75; pitch += 15) {
    const y = ((90 - pitch) / 180) * h, major = pitch % 30 === 0;
    c.strokeStyle = pitch === 0 ? 'rgba(255,214,10,0.8)' : `rgba(255,255,255,${major ? 0.32 : 0.1})`;
    c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
  }
  c.font = font(size); c.textBaseline = 'middle'; c.textAlign = 'center';
  for (let yaw = -150; yaw <= 150; yaw += 30) {
    const x = ((yaw + 180) / 360) * w, color = yaw === 0 ? '#ffd60a' : '#ffffff';
    outlined(c, signed(yaw), x, size, color);
    outlined(c, signed(yaw), x, h / 2 - size * 0.75, color);
    outlined(c, signed(yaw), x, h - size, color);
  }
  for (const pitch of [60, 30, -30, -60]) {
    const y = ((90 - pitch) / 180) * h;
    c.textAlign = 'left'; outlined(c, `p${signed(pitch)}`, 4, y, '#7fe3ff');
    c.textAlign = 'right'; outlined(c, `p${signed(pitch)}`, w - 4, y, '#7fe3ff');
  }
}

/** Kebalikan screenToAngles: arah dunia -> posisi layar ternormalisasi (-1..1 pada sisi terpanjang), null bila di luar proyeksi. */
export function anglesToScreen(yaw: number, pitch: number, cam: CameraState): { nx: number; ny: number } | null {
  const y = yaw * DEG, p = pitch * DEG;
  const v = apply(transpose(mul(mul(rotY(cam.yaw * DEG), rotX(cam.pitch * DEG)), rotZ(cam.roll * DEG))), [Math.cos(p) * Math.sin(y), -Math.sin(p), Math.cos(p) * Math.cos(y)]);
  const d = cam.lens + v[2];
  if (d < 0.04) return null;
  const k = (1 + cam.lens) / d / projectionRadius(cam.fov, cam.lens);
  return { nx: v[0] * k, ny: v[1] * k };
}

function viewGrid(c: SKRSContext2D, w: number, h: number, cam: CameraState) {
  const half = Math.max(w, h) / 2, step = cam.fov <= 45 ? 5 : cam.fov <= 80 ? 10 : cam.fov <= 130 ? 15 : 30;
  const at = (yaw: number, pitch: number) => { const s = anglesToScreen(yaw, pitch, cam); return s && { x: w / 2 + s.nx * half, y: h / 2 + s.ny * half }; };
  const inside = (p: { x: number; y: number } | null, m = 0): p is { x: number; y: number } => !!p && p.x >= m && p.x <= w - m && p.y >= m && p.y <= h - m;
  const labels: { s: string; x: number; y: number; color: string }[] = [];
  const line = (pts: ({ x: number; y: number } | null)[], color: string) => {
    c.strokeStyle = color; c.lineWidth = 1; c.beginPath();
    pts.forEach((p, i) => { const q = pts[i - 1]; if (p && q && (inside(p) || inside(q)) && Math.hypot(p.x - q.x, p.y - q.y) < half) { c.moveTo(q.x, q.y); c.lineTo(p.x, p.y); } });
    c.stroke();
  };
  const range = (lo: number, hi: number, s: number) => Array.from({ length: Math.round((hi - lo) / s) + 1 }, (_, i) => lo + i * s);
  for (const yaw of range(-180, 180 - step, step)) {
    const pts = range(-88, 88, 2).map((p) => at(yaw, p));
    line(pts, yaw === 0 ? 'rgba(255,214,10,0.7)' : 'rgba(255,255,255,0.3)');
    // Titik kaki/langit di dalam layar: semua garis yaw bertemu di sana, jadi angkanya ditaruh di ujung satunya.
    const seen = pts.filter((p) => inside(p, 14)), rim = at(yaw, 0), foot = inside(rim, 14) && cam.lens >= 0.5 ? rim : inside(at(0, -89), 0) ? seen.at(-1) : seen[0];
    if (foot) labels.push({ s: signed(yaw), ...foot, color: '#ffffff' });
  }
  for (const pitch of range(-90 + step, 90 - step, step)) {
    const pts = range(-180, 180, 2).map((y) => at(y + Math.round(cam.yaw / 2) * 2, pitch));
    line(pts, pitch === 0 ? 'rgba(255,214,10,0.7)' : 'rgba(127,227,255,0.3)');
    const left = pts.filter((p) => inside(p, 14)).sort((a, b) => a!.x - b!.x)[0];
    if (left) labels.push({ s: `p${signed(pitch)}`, x: left.x + 8, y: left.y, color: '#7fe3ff' });
  }
  c.font = font(12); c.textAlign = 'center'; c.textBaseline = 'middle';
  const used: { x: number; y: number }[] = [];
  for (const l of labels) if (!used.some((u) => Math.abs(u.x - l.x) < 30 && Math.abs(u.y - l.y) < 14)) { used.push(l); outlined(c, l.s, l.x, l.y, l.color); }
  c.strokeStyle = '#ff453a'; c.lineWidth = 2; c.beginPath();
  c.moveTo(w / 2 - 9, h / 2); c.lineTo(w / 2 + 9, h / 2); c.moveTo(w / 2, h / 2 - 9); c.lineTo(w / 2, h / 2 + 9); c.stroke();
}

const WAVE_H = 74;
function drawWave(c: SKRSContext2D, v: Wave, y: number, w: number) {
  const span = Math.max(0.01, v.to - v.from), x = (t: number) => ((t - v.from) / span) * w, base = y + 16, h = WAVE_H - 34;
  c.fillStyle = '#0c0d10'; c.fillRect(0, y, w, WAVE_H);
  const loudest = v.peaks.reduce((a, b) => Math.max(a, b), 0.02); // bukan Math.max(...): rekaman lebih dari satu jam membuatnya gagal
  c.fillStyle = '#5ac8a8';
  for (let i = 0; i < w; i += 2) {
    const a = Math.floor((v.from + (i / w) * span) * v.rate), b = Math.max(a + 1, Math.floor((v.from + ((i + 2) / w) * span) * v.rate));
    let p = 0;
    for (let k = a; k < b && k < v.peaks.length; k++) p = Math.max(p, v.peaks[k]! / loudest);
    c.fillRect(i, base + (h * (1 - p)) / 2, 1.5, Math.max(1, h * p));
  }
  c.font = font(12, false); c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = '#9aa0aa'; c.fillText(`AUDIO level (tallest = loudest moment, ${Math.round(20 * Math.log10(loudest))} dBFS)`, 4, y + 9);
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600], step = steps.find((s) => span / s <= 16) ?? 1800;
  c.textAlign = 'center';
  for (let t = Math.ceil(v.from / step) * step; t <= v.to + 1e-6; t += step) { c.fillStyle = '#3a3e47'; c.fillRect(x(t), base, 1, h); c.fillStyle = '#c9cdd5'; c.fillText(`${Math.round(t * 10) / 10}s`, Math.min(w - 16, Math.max(12, x(t))), y + WAVE_H - 9); }
  c.fillStyle = '#ffd60a';
  for (const m of v.marks ?? []) c.fillRect(x(m) - 1, base, 2, h);
}

export async function sheet(tiles: Tile[], o: { cols: number; w: number; h: number; wave?: Wave }): Promise<Buffer> {
  const rows = Math.ceil(tiles.length / o.cols), width = tiles.length ? o.cols * o.w + (o.cols - 1) * GAP : MAX_SIDE, grid = rows * (o.h + HEAD) + Math.max(0, rows - 1) * GAP;
  const cv = createCanvas(width, grid + (o.wave ? WAVE_H : 0)), c = cv.getContext('2d');
  c.fillStyle = BG; c.fillRect(0, 0, cv.width, cv.height);
  for (const [i, t] of tiles.entries()) {
    const x = (i % o.cols) * (o.w + GAP), y = Math.floor(i / o.cols) * (o.h + HEAD + GAP), img = await loadImage(t.image);
    c.save(); c.beginPath(); c.rect(x, y, o.w, o.h + HEAD); c.clip(); c.translate(x, y);
    c.fillStyle = '#262a33'; c.fillRect(0, 0, o.w, HEAD);
    c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.textBaseline = 'middle';
    let px = 14;
    do c.font = font(px); while (c.measureText(t.label).width > o.w - 12 && --px > 9);
    c.fillText(t.label, 6, HEAD / 2 + 1);
    c.translate(0, HEAD);
    c.beginPath(); c.rect(0, 0, o.w, o.h); c.clip();
    c.drawImage(img, 0, 0, o.w, o.h);
    if (t.grid?.type === 'pano') panoGrid(c, o.w, o.h);
    if (t.grid?.type === 'view') viewGrid(c, o.w, o.h, t.grid.cam);
    c.restore();
  }
  if (o.wave) drawWave(c, o.wave, grid, cv.width);
  return cv.toBuffer('image/jpeg', 82);
}

/** Ukuran kotak teks sebagai pecahan layar, supaya teks bisa ditempel rapi ke tepi. */
export function textBox(o: TextOverlay, w: number, h: number): { w: number; h: number; lines: number } {
  useFont(o.font);
  const b = measureText(createCanvas(8, 8).getContext('2d') as unknown as TextContext, o, w, h);
  return { w: b.width / w, h: b.height / h, lines: b.lines.length };
}
