/** Menyusun "gambar parameter" per frame untuk kernel reframe.cl (lihat konstanta P_* di sana). */
import { DEG, mul, rotX, rotY, rotZ, type Mat3 } from '../../shared/math.ts';
import type { FlatView } from '../../shared/layers.ts';
import { warpRow } from '../../shared/warp.ts';
import type { Grade } from '../../shared/project.ts';
import type { InsvInfo, LensCalibration } from './insv.ts';

export const PARAM_W = 256;
/** gbrpf32: 3 plane float identik (kernel membaca plane sesuai plane output) */
export const PARAM_FRAME_FLOATS = PARAM_W * 3;
export const SEAM_BINS = 36;

/** Hasil penyetelan sambungan per media (lihat calibrate.ts). */
export interface SeamFit {
  /** pengali panjang fokus terhadap kalibrasi pabrik */
  scale: number;
  /** koreksi rotasi lensa belakang, derajat [x, y, z] */
  rot: [number, number, number];
  /** 36 bin, radian */
  table: number[];
  gainA: number;
  gainB: number;
}
export const NEUTRAL_SEAM: SeamFit = { scale: 1, rot: [0, 0, 0], table: new Array(SEAM_BINS).fill(0), gainA: 1, gainB: 1 };

/**
 * Kalibrasi pabrik -> 19 angka per lensa dalam koordinat gambar ternormalisasi (0..1).
 *
 * Konvensi hasil pengukuran pada rekaman X5 (galat tangensial di sambungan ~0,05 derajat):
 * sumbu y gambar kalibrasi terbalik terhadap gambar tersimpan, roll dihitung dari 90 derajat, dan
 * panjang fokus perlu dikali (cropSrc/cropDst)^2.
 */
export function lensBlock(info: InsvInfo, which: 0 | 1, seam: SeamFit): number[] {
  const l: LensCalibration = info.lenses![which];
  const size = info.calibSize, crop = (info.cropSrc - info.cropDst) / 2, dst = info.cropDst;
  const f = (info.cropSrc / info.cropDst) ** 2 * seam.scale;
  let R: Mat3 = mul(mul(rotZ(-(l.roll - 90) * DEG), rotX(l.pitch * DEG)), rotY(-l.yaw * DEG));
  if (which === 1) {
    const fix = mul(mul(rotZ(seam.rot[2] * DEG), rotX(seam.rot[0] * DEG)), rotY(seam.rot[1] * DEG));
    R = mul(mul(R, fix), rotY(Math.PI));
  }
  return [
    l.xi, (l.fx * f) / dst, (l.fy * f) / dst,
    (l.cx - crop) / dst, (size - l.cy - crop) / dst,
    l.k1, l.k2, l.k3, -l.p1, l.p2, ...R,
  ];
}

export interface FrameParams {
  mode: 'view' | 'equirect' | 'flat';
  supersample: number;
  /** bagian gambar sumber yang tampil (mode flat) */
  flat?: FlatView;
  /** jari-jari proyeksi pada setengah sisi terpanjang */
  rHalf: number;
  lens: number;
  /** arah pandang -> badan kamera */
  rot: Mat3;
  /** hasil steadyAt(): ayunan langkah dan rolling shutter */
  steady?: readonly number[];
  /** tabel paralaks pada waktu ini (radian, 36 bin) */
  seamTable?: number[];
  /** hasil censorBlock() */
  censors?: number[];
  /** hasil maskBlock(): area koreksi sebagian, dipakai langkah warna (lihat grading.ts) */
  masks?: number[];
}
export interface StaticParams {
  fullRange: boolean;
  /** setengah lebar blending, derajat */
  seamWidth: number;
  lensA?: number[];
  lensB?: number[];
  seam: SeamFit;
  grade: Grade;
  /** bulatkan hasilnya ke 8 atau 10 bit dengan butir halus; 0 = apa adanya */
  dither?: number;
}

/** Salin angka apa adanya ke satu baris (dipakai compose.cl). */
export function writeRow(out: Float32Array, frame: number, row: number, rows: number, values: readonly number[]): void {
  const plane = PARAM_W * rows, offset = frame * plane * 3 + row * PARAM_W;
  for (let k = 0; k < 3; k++) out.set(values, offset + k * plane);
}
/** Tulis satu baris parameter ke tiga plane sebuah frame gbrpf32 setinggi `rows` baris. */
export function writeParams(out: Float32Array, frame: number, row: number, rows: number, s: StaticParams, f: FrameParams): void {
  const plane = PARAM_W * rows, offset = frame * plane * 3 + row * PARAM_W;
  const p = out.subarray(offset, offset + PARAM_W);
  p.fill(0);
  p[0] = f.mode === 'view' ? 0 : f.mode === 'equirect' ? 1 : 2;
  p[1] = f.rHalf;
  p[2] = f.lens;
  p[3] = s.fullRange ? 1 : 0;
  p[4] = f.supersample;
  p[5] = s.seamWidth * DEG;
  p[6] = s.seam.gainA;
  p[7] = s.seam.gainB;
  p.set(f.rot, 8);
  if (s.lensA) p.set(s.lensA, 17);
  if (s.lensB) p.set(s.lensB, 36);
  p[55] = s.grade.exposure;
  p[56] = s.grade.contrast;
  p[57] = s.grade.saturation;
  p[58] = s.grade.temperature;
  p[59] = s.grade.tint;
  if (f.flat) { p[60] = f.flat.w; p[61] = f.flat.h; p[104] = f.flat.x; p[105] = f.flat.y; p[106] = f.flat.cos; p[107] = f.flat.sin; }
  // Gambar datar tidak memakai putaran pandangan dan kalibrasi lensa, jadi tempatnya dipakai untuk pembengkokan.
  if (f.flat?.warp) { p.set(f.flat.warp.turn, 8); p.set(warpRow(f.flat.warp), 17); }
  p[62] = (f.censors?.length ?? 0) / 8;
  p.set(f.seamTable ?? s.seam.table, 64);
  p[100] = s.grade.highlights;
  p[101] = s.grade.shadows;
  p[102] = s.grade.fade;
  p[103] = f.mode === 'equirect' ? 0 : s.grade.vignette;
  p[120] = s.dither ?? 0;
  if (f.steady) p.set(f.steady, 108);
  if (f.censors) p.set(f.censors, 128);
  out.copyWithin(offset + plane, offset, offset + PARAM_W);
  out.copyWithin(offset + 2 * plane, offset, offset + PARAM_W);
}
