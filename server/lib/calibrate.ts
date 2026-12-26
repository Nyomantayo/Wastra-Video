/**
 * Penyetelan sambungan otomatis.
 *
 * Kedua lensa sama-sama melihat cincin selebar ~20 derajat di sekitar sambungan. Potongan kecil dari lensa
 * depan dicari pasangannya di lensa belakang, lalu:
 *   1. rotasi/skala lensa belakang disetel supaya sambungan bertemu pada jarak objek rata-rata,
 *   2. sisa pergeseran per arah (paralaks) disimpan sebagai tabel 36 bin yang berubah menurut waktu.
 * Hanya keyframe yang didekode, jadi cepat dan ringan memori.
 */
import { readFileSync, rmSync } from 'node:fs';
import { apply, DEG, mul, rotX, rotY, rotZ, transpose, type Mat3, type Vec3 } from '../../shared/math.ts';
import type { InsvInfo } from './insv.ts';
import { lensBlock, NEUTRAL_SEAM, SEAM_BINS, type SeamFit } from './params.ts';
import { ffmpeg, ffmpegFrames } from './ffmpeg.ts';

export interface SeamTrack extends SeamFit {
  /** detik; table[i] berlaku di times[i], diinterpolasi di antaranya */
  times: number[];
  /** `times` dibaca dari rekaman; versi lama menghitungnya dari nomor urut (lihat retimeSeam) */
  timed?: true;
  tables: number[][];
  matches: number;
}

const IMG = 1920;
const STEP = 0.2 * DEG;
const COLS = 1800;
const TH0 = 78 * DEG, ROWS = 121;
const HW = 12, HH = 10, SEARCH_X = 8, SEARCH_Y = 24;

interface Match { t: number; az: number; a: Vec3; b: Vec3; ratio: number }

function project(l: number[], v: Vec3): [number, number] {
  const p = apply(l.slice(10) as unknown as Mat3, v);
  const x = p[0] / (p[2] + l[0]!), y = p[1] / (p[2] + l[0]!), r2 = x * x + y * y;
  const k = 1 + r2 * (l[5]! + r2 * (l[6]! + r2 * l[7]!));
  return [
    (x * k + 2 * l[8]! * x * y + l[9]! * (r2 + 2 * x * x)) * l[1]! + l[3]!,
    (y * k + l[8]! * (r2 + 2 * y * y) + 2 * l[9]! * x * y) * l[2]! + l[4]!,
  ];
}

/** Peta sampel cincin sambungan untuk satu lensa: indeks piksel per (baris theta, kolom azimut). */
function stripMap(l: number[]): Float32Array {
  const m = new Float32Array(ROWS * COLS * 2);
  for (let r = 0; r < ROWS; r++) {
    const th = TH0 + r * STEP;
    for (let c = 0; c < COLS; c++) {
      const az = (c / COLS) * 2 * Math.PI;
      const [u, v] = project(l, [Math.sin(th) * Math.cos(az), Math.sin(th) * Math.sin(az), Math.cos(th)]);
      m[(r * COLS + c) * 2] = u * IMG - 0.5;
      m[(r * COLS + c) * 2 + 1] = v * IMG - 0.5;
    }
  }
  return m;
}
function sample(img: Uint8Array, map: Float32Array): Float32Array {
  const o = new Float32Array(ROWS * COLS);
  for (let i = 0; i < o.length; i++) {
    const x = map[i * 2]!, y = map[i * 2 + 1]!, x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= IMG - 1 || y0 >= IMG - 1) continue;
    const fx = x - x0, fy = y - y0, p = y0 * IMG + x0;
    o[i] = (img[p]! * (1 - fx) + img[p + 1]! * fx) * (1 - fy) + (img[p + IMG]! * (1 - fx) + img[p + IMG + 1]! * fx) * fy;
  }
  return o;
}

const ray = (row: number, col: number): Vec3 => {
  const th = TH0 + row * STEP, az = (col / COLS) * 2 * Math.PI;
  return [Math.sin(th) * Math.cos(az), Math.sin(th) * Math.sin(az), Math.cos(th)];
};

function matchStrips(A: Float32Array, B: Float32Array, t: number, out: Match[]): void {
  const size = (2 * HW + 1) * (2 * HH + 1);
  const wrap = (c: number) => (c + COLS) % COLS;
  const fine = new Float32Array(25);
  const tpl = new Float32Array(size);
  for (let row = HH + SEARCH_Y; row < ROWS - HH - SEARCH_Y; row += 10) {
    for (let col = 0; col < COLS; col += 12) {
      let mean = 0, i = 0;
      for (let y = -HH; y <= HH; y++) for (let x = -HW; x <= HW; x++) mean += tpl[i++] = A[(row + y) * COLS + wrap(col + x)]!;
      mean /= size;
      let energy = 0;
      for (i = 0; i < size; i++) { tpl[i]! -= mean; energy += tpl[i]! * tpl[i]!; }
      if (energy / size < 20) continue; // terlalu polos (langit, dinding)
      // Tahap kasar: tiap piksel & posisi kedua (16x lebih ringan). Tahap halus: 5x5 posisi di sekitar puncak.
      const ncc = (dx: number, dy: number, st: number): number => {
        let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
        for (let y = -HH; y <= HH; y += st) {
          const base = (row + dy + y) * COLS;
          let k = (y + HH) * (2 * HW + 1);
          for (let x = -HW, c = wrap(col + dx - HW); x <= HW; x += st, k += st) {
            const v = B[base + c]!, u = tpl[k]!;
            sa += u; sb += v; saa += u * u; sbb += v * v; sab += u * v; n++;
            c += st; if (c >= COLS) c -= COLS;
          }
        }
        return (sab - (sa * sb) / n) / Math.sqrt(Math.max(1, saa - (sa * sa) / n) * Math.max(1, sbb - (sb * sb) / n));
      };
      let cb = -1, cx = 0, cy = 0;
      for (let dy = -SEARCH_Y; dy <= SEARCH_Y; dy += 2) for (let dx = -SEARCH_X; dx <= SEARCH_X; dx += 2) {
        const v = ncc(dx, dy, 2);
        if (v > cb) { cb = v; cx = dx; cy = dy; }
      }
      if (cb < 0.7) continue;
      let best = -1, bx = 0, by = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = cx + dx, y = cy + dy;
        const v = Math.abs(x) > SEARCH_X || Math.abs(y) > SEARCH_Y ? -1 : ncc(x, y, 1);
        fine[(dy + 2) * 5 + dx + 2] = v;
        if (v > best) { best = v; bx = dx; by = dy; }
      }
      if (best < 0.86 || Math.abs(bx) === 2 || Math.abs(by) === 2) continue;
      const bi = (by + 2) * 5 + bx + 2;
      if (Math.min(fine[bi - 5]!, fine[bi + 5]!, fine[bi - 1]!, fine[bi + 1]!) < 0) continue;
      const peak = (p: number, q: number, r: number) => { const d = p - 2 * q + r; return d < 0 ? (0.5 * (p - r)) / d : 0; };
      const dy = cy + by + peak(fine[bi - 5]!, best, fine[bi + 5]!);
      const dx = cx + bx + peak(fine[bi - 1]!, best, fine[bi + 1]!);
      let mb = 0;
      const ry = Math.round(dy), rx = Math.round(dx);
      for (let y = -HH; y <= HH; y++) for (let x = -HW; x <= HW; x++) mb += B[(row + ry + y) * COLS + wrap(col + rx + x)]!;
      out.push({ t, az: (col / COLS) * 2 * Math.PI, a: ray(row, col), b: ray(row + dy, col + dx), ratio: mean / Math.max(1, mb / size) });
    }
  }
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1]! : 0; };

/** Selesaikan sistem linear kecil (eliminasi Gauss). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r]![i]!) > Math.abs(A[p]![i]!)) p = r;
    [A[i], A[p]] = [A[p]!, A[i]!]; [b[i], b[p]] = [b[p]!, b[i]!];
    for (let r = i + 1; r < n; r++) {
      const k = A[r]![i]! / A[i]![i]!;
      for (let c = i; c < n; c++) A[r]![c]! -= k * A[i]![c]!;
      b[r]! -= k * b[i]!;
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]!;
    for (let c = i + 1; c < n; c++) s -= A[i]![c]! * x[c];
    x[i] = s / A[i]![i]!;
  }
  return x;
}

/** Jarak terpendek antargambar yang dibaca, detik. */
const spacing = (duration: number) => Math.max(1, duration / 60);

/**
 * Betulkan waktu tabel dari versi lama, yang menganggap jaraknya selalu tepat `spacing`. Tiap tabel berasal dari satu
 * gambar, jadi cukup waktunya yang diganti. Yang dibaca hanya daftar keyframe, bukan isi rekamannya.
 */
export async function retimeSeam(file: string, s: SeamTrack, duration: number): Promise<SeamTrack> {
  const every = spacing(duration), out: Buffer[] = [], picked: number[] = [];
  await ffmpeg({ args: ['-discard', 'nokey', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'mkvtimestamp_v2', '-'], onStdout: (x) => out.push(Buffer.from(x)) });
  for (const x of Buffer.concat(out).toString('utf8').split('\n')) if (/^\d/.test(x)) { const t = Number(x) / 1000; if (!picked.length || t - picked.at(-1)! >= +every.toFixed(3)) picked.push(t); }
  const times = s.times.map((t) => picked[Math.round(t / every)]);
  if (times.includes(undefined)) throw new Error('jumlah keyframe tidak cocok');
  return { ...s, times: times as number[], timed: true };
}

/** `clock` = alamat file sementara untuk waktu tiap gambar yang dibaca; dihapus lagi sesudahnya. */
export async function calibrateSeam(file: string, info: InsvInfo, duration: number, clock: string): Promise<SeamTrack> {
  const neutral: SeamTrack = { ...NEUTRAL_SEAM, times: [0], tables: [NEUTRAL_SEAM.table], matches: 0, timed: true };
  if (!info.lenses) return neutral;
  const mapA = stripMap(lensBlock(info, 0, NEUTRAL_SEAM)), mapB = stripMap(lensBlock(info, 1, NEUTRAL_SEAM));
  const matches: Match[] = [];
  const every = spacing(duration);
  const chain = (i: number, l: string, cuda: boolean) => `[0:v:${i}]select='isnan(prev_selected_t)+gte(t-prev_selected_t,${every.toFixed(3)})',${cuda ? `scale_cuda=${IMG}:${IMG}:format=nv12,hwdownload,format=nv12` : `scale=${IMG}:${IMG}:flags=bilinear`},format=gray[${l}]`;
  let idx = 0;
  const read = (cuda: boolean) => ffmpegFrames({
    args: [...(cuda ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'] : []), '-skip_frame', 'nokey', '-i', file,
      '-filter_complex', `${chain(0, 'a', cuda)};${chain(1, 'b', cuda)};[a][b]vstack,split[v][w]`, '-map', '[v]', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-', '-map', '[w]', '-fps_mode', 'passthrough', '-f', 'mkvtimestamp_v2', clock],
    frameBytes: IMG * IMG * 2,
    onFrame: (buf) => {
      const A = sample(buf.subarray(0, IMG * IMG), mapA), B = sample(buf.subarray(IMG * IMG), mapB);
      matchStrips(A, B, idx++, matches);
    },
  });
  try {
    // Tanpa kartu NVIDIA keyframe-nya didekode prosesor: lebih lama, hasilnya setara.
    await read(true).catch(() => { matches.length = idx = 0; return read(false); });
    // Yang terbaca hanya keyframe, jadi jaraknya bisa hampir dua kali `every`: waktunya diambil dari FFmpeg, bukan dihitung dari nomor urut.
    const at = readFileSync(clock, 'utf8').split('\n').filter((x) => /^\d/.test(x)).map((x) => Number(x) / 1000);
    for (const m of matches) m.t = at[m.t]!;
  } finally { rmSync(clock, { force: true }); }
  if (matches.length < 40) return neutral;

  // Setel rotasi lensa belakang (x,y,z) dengan Gauss-Newton + bobot Huber; prior menahan nilai yang tak teramati.
  let fix: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const rot: Vec3 = [0, 0, 0];
  const setFix = () => { fix = mul(mul(rotZ(rot[2]), rotX(rot[0])), rotY(rot[1])); };
  const residual = (m: Match): [number, number] => {
    const b = apply(transpose(fix), m.b);
    let d = Math.atan2(b[1], b[0]) - Math.atan2(m.a[1], m.a[0]);
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    return [d, Math.acos(Math.max(-1, Math.min(1, b[2]))) - Math.acos(Math.max(-1, Math.min(1, m.a[2])))];
  };
  const PRIOR = 1 / (1.5 * DEG) ** 2, SIG_T = 0.08 * DEG, SIG_R = 0.6 * DEG;
  for (let it = 0; it < 8; it++) {
    setFix();
    const H = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? PRIOR : 0)));
    const g = rot.map((r) => -r * PRIOR);
    const base = matches.map(residual), eps = 1e-4, J: [number, number][][] = [];
    for (let k = 0; k < 3; k++) {
      rot[k]! += eps; setFix();
      J.push(matches.map((m, i) => { const r = residual(m); return [(r[0] - base[i]![0]) / eps, (r[1] - base[i]![1]) / eps]; }));
      rot[k]! -= eps;
    }
    setFix();
    for (let i = 0; i < matches.length; i++) for (const [c, sig] of [[0, SIG_T], [1, SIG_R]] as const) {
      const r = base[i]![c] / sig, w = (Math.abs(r) > 1.5 ? 1.5 / Math.abs(r) : 1) / (sig * sig);
      for (let p = 0; p < 3; p++) {
        g[p]! -= w * J[p]![i]![c] * base[i]![c];
        for (let q = 0; q < 3; q++) H[p]![q]! += w * J[p]![i]![c] * J[q]![i]![c];
      }
    }
    const d = solve(H, g);
    for (let k = 0; k < 3; k++) rot[k]! += d[k]!;
  }
  setFix();

  // Tabel paralaks per arah: gabungan semua waktu dulu, lalu per waktu ditarik ke tabel gabungan.
  const good = matches.map((m) => ({ m, r: residual(m) })).filter((x) => Math.abs(x.r[0]) < 0.6 * DEG);
  const binOf = (az: number) => Math.round((az / (2 * Math.PI)) * SEAM_BINS) % SEAM_BINS;
  const smooth = (v: number[]) => v.map((_, i) => (v[(i + 35) % 36]! + 2 * v[i]! + v[(i + 1) % 36]!) / 4);
  const build = (src: typeof good, prior: number[] | null): number[] => {
    const val: (number | null)[] = Array.from({ length: SEAM_BINS }, (_, b) => {
      const v = src.filter((x) => binOf(x.m.az) === b).map((x) => x.r[1]);
      if (prior) return (median(v) * v.length + prior[b]! * 2) / (v.length + 2);
      return v.length >= 3 ? median(v) : null;
    });
    // isi bin kosong dari tetangga terdekat yang ada datanya
    return smooth(val.map((v, i) => {
      if (v !== null) return v;
      let l = 1, r = 1;
      while (l < 36 && val[(i - l + 72) % 36] === null) l++;
      while (r < 36 && val[(i + r) % 36] === null) r++;
      if (l >= 36) return 0;
      return (val[(i - l + 72) % 36]! * r + val[(i + r) % 36]! * l) / (l + r);
    }));
  };
  const global = build(good, null);
  const times = [...new Set(matches.map((m) => m.t))].sort((a, b) => a - b);
  const raw = times.map((t) => build(good.filter((x) => x.m.t === t), global));
  const tables = raw.map((_, i) => global.map((_, b) => median([raw[Math.max(0, i - 1)]![b]!, raw[i]![b]!, raw[Math.min(raw.length - 1, i + 1)]![b]!])));
  const g = Math.sqrt(Math.max(0.7, Math.min(1.4, median(good.map((x) => x.m.ratio)))));
  return {
    scale: 1, rot: [rot[0] / DEG, rot[1] / DEG, rot[2] / DEG], table: global,
    gainA: 1 / g, gainB: g, times, tables, matches: good.length, timed: true,
  };
}

/** Tabel sambungan pada waktu t (detik), interpolasi linear. */
export function seamAt(s: SeamTrack, t: number): number[] {
  const { times, tables } = s;
  if (t <= times[0]!) return tables[0]!;
  for (let i = 1; i < times.length; i++) if (t < times[i]!) {
    const k = (t - times[i - 1]!) / (times[i]! - times[i - 1]!);
    return tables[i]!.map((v, b) => tables[i - 1]![b]! * (1 - k) + v * k);
  }
  return tables.at(-1)!;
}
