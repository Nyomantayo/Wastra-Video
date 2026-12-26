/** Uji baca kode QR pada gambar hasil ekspor yang sebenarnya, di komputer ini juga. */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { anchorPoint } from '../../shared/layers.ts';
import type { Project, ShapeOverlay } from '../../shared/project.ts';
import { QR_QUIET, qrOf, qrWarnings, readQr, type Qr } from '../../shared/qr.ts';
import { layoutClips, overlayState } from '../../shared/timeline.ts';
import { on } from '../http.ts';
import { findMedia, getProject } from '../lib/store.ts';
import { projectFrame } from '../render.ts';

export interface QrCheck { id: string; ok: boolean; problem: string | null; /** bagian kemampuan koreksi yang sudah terpakai, 0..1 */ damage: number; warnings: string[] }

/** Baca kotak kode dari piksel gambar (RGBA) pada letak yang sudah diketahui: tengah tiap modul dibandingkan dengan yang paling gelap dan paling terang. */
export function sampleQr(px: Uint8ClampedArray, W: number, H: number, qr: Qr, at: { x: number; y: number; side: number; turn: number }): ReturnType<typeof readQr> {
  const count = qr.size + QR_QUIET * 2, u = at.side / count, c = Math.cos(at.turn), s = Math.sin(at.turn), light = new Float32Array(qr.size * qr.size);
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
    let sum = 0;
    for (const [dx, dy] of [[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]] as const) {
      const a = (x + QR_QUIET + 0.5 + dx) * u - at.side / 2, b = (y + QR_QUIET + 0.5 + dy) * u - at.side / 2, X = Math.round(at.x + a * c - b * s - 0.5), Y = Math.round(at.y + a * s + b * c - 0.5), i = (Y * W + X) * 4;
      sum += X >= 0 && Y >= 0 && X < W && Y < H ? 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]! : 128;
    }
    light[y * qr.size + x] = sum / 5;
  }
  const sorted = light.toSorted(), low = sorted[Math.floor(sorted.length * 0.1)]!, high = sorted[Math.floor(sorted.length * 0.9)]!;
  // Aplikasi pembaca butuh beda terang yang nyata; di bawah ini dianggap tidak terbaca walau hitungannya masih bisa.
  return high - low < 40 ? null : readQr(Uint8Array.from(light, (v) => (v < (low + high) / 2 ? 1 : 0)), qr.size);
}
export async function checkQr(id: string, p: Project, o: ShapeOverlay): Promise<QrCheck> {
  const warnings = qrWarnings(o), say = (problem: string | null, damage = 0): QrCheck => ({ id: o.id, ok: !problem, problem, damage, warnings });
  let qr: Qr;
  try { qr = qrOf(o.code); } catch (e) { return say((e as Error).message); }
  if (p.output === '360') return say('Di video 360, kode ini hanya terbaca saat penonton menghadap ke arahnya, jadi tidak bisa diuji dari sini. Coba pindai hasil ekspornya.');
  const t = o.start + o.duration / 2, W = Math.min(1920, p.canvas.width), img = await loadImage(await projectFrame(id, t, W)), H = img.height, k = createCanvas(img.width, H), ctx = k.getContext('2d'), s = overlayState(o, t), S = Math.min(img.width, H);
  ctx.drawImage(img, 0, 0);
  const pin = anchorPoint(o, layoutClips(p.clips), t, findMedia, img.width, H);
  if (pin && !pin.visible) return say('Tempat kode ini ditempel sedang di luar layar.');
  const at = { x: s.pose.x * img.width + s.dx * H + (pin ? pin.x - img.width / 2 : 0), y: s.pose.y * H + s.dy * H + (pin ? pin.y - H / 2 : 0), side: Math.min(o.width, o.height) * S * s.scale, turn: ((s.pose.rotation + s.turn) * Math.PI) / 180 };
  const r = sampleQr(ctx.getImageData(0, 0, img.width, H).data, img.width, H, qr, at), half = at.side / 2;
  if (at.x - half < -1 || at.y - half < -1 || at.x + half > img.width + 1 || at.y + half > H + 1) return say('Sebagian kodenya keluar dari layar.');
  if (!r || r.text !== o.code) return say('Kode tidak terbaca di hasilnya. Periksa warnanya, dan pastikan tidak ada teks atau gambar yang menutupinya.');
  return say(null, r.room ? r.fixed / r.room : 0);
}

on('GET', '/api/projects/:id/qr', async ({ p }) => {
  const { project } = getProject(p[0]!), out: QrCheck[] = [];
  for (const o of project.overlays) if (o.type === 'shape' && o.shape === 'qr') out.push(await checkQr(project.id, project, o));
  return { codes: out };
});
