/**
 * Gambar bergerak (GIF, WebP, APNG): semua gambarnya disusun di lembar-lembar besar saat diimpor, lalu tiap frame
 * mengambil satu kotak. Preview dan ekspor memakai lembar dan rumus yang sama, jadi gambarnya selalu sama.
 */
export interface Anim {
  /** ukuran satu gambar di lembar */
  width: number; height: number;
  cols: number; rows: number; sheets: number;
  /** lama tampil tiap gambar, milidetik */
  delays: number[];
}
/** Jarak antarkotak di lembar, supaya penghalusan tepi tidak ikut membaca gambar tetangganya. */
export const ANIM_GAP = 2;
export const animSeconds = (a: Anim) => a.delays.reduce((s, d) => s + d, 0) / 1000;

/** Nomor gambar yang tampil pada detik ke-`local` overlay. Bila tidak diulang, gambar terakhir ditahan. */
export function animFrame(a: Anim, local: number, o: { speed: number; repeat: boolean }): number {
  const total = animSeconds(a) * 1000;
  let t = Math.max(0, local) * 1000 * o.speed;
  if (o.repeat) t %= total; else if (t >= total) return a.delays.length - 1;
  // Sisa pembulatan tidak boleh membuat frame hasil mundur satu gambar tepat di pergantiannya.
  t += 1e-3;
  for (let i = 0; i < a.delays.length; i++) if ((t -= a.delays[i]!) < 0) return i;
  return a.delays.length - 1;
}
export function animCell(a: Anim, i: number): { sheet: number; x: number; y: number } {
  const per = a.cols * a.rows, k = i % per;
  return { sheet: Math.floor(i / per), x: (k % a.cols) * (a.width + ANIM_GAP) + 1, y: Math.floor(k / a.cols) * (a.height + ANIM_GAP) + 1 };
}
/** Susunan lembar untuk `frames` gambar: sisi lembar paling besar 4096, dan jumlah pikselnya dibatasi supaya kartu grafis tua pun kuat. */
export function animSheets(width: number, height: number, frames: number): Omit<Anim, 'delays'> {
  const k = Math.min(1, 1280 / Math.max(width, height), Math.sqrt(48e6 / (width * height * frames))), w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
  const cols = Math.min(frames, Math.floor(4096 / (w + ANIM_GAP))), rows = Math.min(Math.ceil(frames / cols), Math.floor(4096 / (h + ANIM_GAP)));
  return { width: w, height: h, cols, rows, sheets: Math.ceil(frames / (cols * rows)) };
}
