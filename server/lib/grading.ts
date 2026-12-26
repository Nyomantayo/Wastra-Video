/**
 * Bahan langkah warna di kernel reframe.cl (tone_*): satu gambar berisi semua tabel warna, dan satu baris parameter per frame.
 * Rumus warnanya ada di shared/color.ts dan shared/mask.ts; tata letak baris harus sama dengan C_* di kernel.
 */
import { createHash } from 'node:crypto';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bakeColor, bakeLayers, bakeStyle, logTable, plainColor, plainLayer, writeCube, type Lut, type Toning } from '../../shared/color.ts';
import { MAX_MASK, type Grade, type ImageOverlay } from '../../shared/project.ts';
import { warpRow } from '../../shared/warp.ts';
import type { FrameParams } from './params.ts';
import { filterPath } from './ffmpeg.ts';
import { readLut } from './luts.ts';
import { DIR } from './paths.ts';

export interface ToneSetup {
  /** rgba64le mentah: tiap tabel berupa n lembar n x n berjajar, tabel berikutnya di bawahnya */
  file: string; width: number; height: number;
  /** baris awal dan ukuran tiap tabel (log, klip, seluruh video) */
  tables: number[];
}
export const tonePlain = (t: Toning) => !t.log && plainColor(t.color) && !t.masks.length && !t.after.length;

export function toneTables(t: Toning): ToneSetup {
  const list: (Lut | null)[] = [t.log ? logTable(t.log, t.wide) : null, bakeColor(t.color, t.color.lut ? readLut(t.color.lut.name) : null), bakeLayers(t.after, readLut)];
  const width = Math.max(4, ...list.map((l) => (l ? l.size ** 2 : 0))), tables: number[] = [];
  let height = 0;
  for (const l of list) { tables.push(height, l?.size ?? 0); height += l?.size ?? 0; }
  height = Math.max(2, height);
  const px = new Uint16Array(width * height * 4);
  list.forEach((l, i) => {
    if (!l) return;
    const n = l.size, top = tables[i * 2]!;
    for (let k = 0; k < n ** 3; k++) {
      const x = (k % n) + Math.floor(k / (n * n)) * n, y = top + (Math.floor(k / n) % n), o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) px[o + c] = Math.round(Math.min(1, Math.max(0, l.data[k * 3 + c]!)) * 65535);
      px[o + 3] = 65535;
    }
  });
  const data = Buffer.from(px.buffer), file = join(DIR.render, 'img', `${createHash('sha1').update(data).update(`${width}`).digest('hex').slice(0, 20)}.lut`);
  if (!existsSync(file)) { writeFileSync(`${file}.tmp`, data); renameSync(`${file}.tmp`, file); }
  return { file, width, height, tables };
}

/** Warna gambar tempelan sebagai file untuk filter lut3d (alamatnya siap dipakai di teks filter); null = warnanya tidak diubah. */
export function imageTable(o: Pick<ImageOverlay, 'grade' | 'tone'>): string | null {
  if (plainLayer({ amount: 1, grade: { ...o.grade, vignette: 0, sharpness: 0 }, color: o.tone })) return null;
  const text = writeCube(bakeStyle(o.grade, o.tone, readLut)), file = join(DIR.render, 'img', `${createHash('sha1').update(text).digest('hex').slice(0, 20)}.cube`);
  if (!existsSync(file)) { writeFileSync(`${file}.tmp`, text); renameSync(`${file}.tmp`, file); }
  return filterPath(file);
}

const HEAD = 32;
/** Satu baris parameter; `late` = grade klip dikerjakan di langkah ini, bukan oleh kernel sebelumnya. */
export function toneRow(f: FrameParams, setup: ToneSetup, t: Toning, late: Grade | null, bits: number): number[] {
  const g = late, v = f.flat, masks = f.masks ?? [];
  const row = [
    f.mode === 'view' ? 0 : f.mode === 'equirect' ? 1 : 2, f.rHalf, f.lens, v?.w ?? 1, v?.h ?? 1, v?.x ?? 0, v?.y ?? 0, v?.cos ?? 1, v?.sin ?? 0,
    ...(g ? [g.exposure, g.contrast, g.saturation, g.temperature, g.tint, g.highlights, g.shadows, g.fade, f.mode === 'equirect' ? 0 : g.vignette] : [1, 1, 1, 0, 0, 0, 0, 0, 0]),
    g ? 1 : 0, f.mode === 'equirect' ? 0 : t.edge, ...setup.tables, bits, masks.length / HEAD,
  ];
  while (row.length < HEAD) row.push(0);
  row.push(...masks);
  // Area menempel pada gambar rekamannya, jadi langkah ini perlu tahu bagaimana gambarnya dibengkokkan.
  if (v?.warp && masks.length) { while (row.length < HEAD * (1 + MAX_MASK)) row.push(0); row.push(...warpRow(v.warp), ...v.warp.turn); }
  return row;
}
