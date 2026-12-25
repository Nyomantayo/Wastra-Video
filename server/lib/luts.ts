/** File LUT (.cube) milik pengguna dan tabel warna gabungan untuk FFmpeg. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { bakeColor, parseCube, writeCube, type Lut } from '../../shared/color.ts';
import type { ColorPlus } from '../../shared/project.ts';
import { UserError } from './errors.ts';
import { filterPath } from './ffmpeg.ts';
import { DIR } from './paths.ts';

const cache = new Map<string, { at: number; lut: Lut }>();
const clean = (name: string) => basename(name).replace(/[^\p{L}\p{N} ._()&+-]/gu, '').trim();
export const listLuts = () => readdirSync(DIR.luts).filter((f) => /\.cube$/i.test(f)).sort((a, b) => a.localeCompare(b)).map((f) => f.replace(/\.cube$/i, ''));
export const lutPath = (name: string) => {
  const file = readdirSync(DIR.luts).find((f) => f.toLowerCase() === `${clean(name).toLowerCase()}.cube`);
  if (!file) throw new UserError(`LUT "${name}" tidak ada. Tambahkan dulu file .cube-nya.`, 404);
  return join(DIR.luts, file);
};
export function readLut(name: string): Lut {
  const file = lutPath(name), at = statSync(file).mtimeMs, hit = cache.get(file);
  if (hit?.at === at) return hit.lut;
  const lut = parseCube(readFileSync(file, 'utf8'));
  cache.set(file, { at, lut });
  return lut;
}
/** Simpan file .cube setelah isinya terbukti benar; nama yang sudah dipakai isi lain diberi nomor. */
export function saveLut(name: string, data: Buffer): string {
  try { parseCube(data.toString('utf8')); } catch (e) { throw new UserError((e as Error).message); }
  const base = clean(name).replace(/\.cube$/i, '').slice(0, 120) || 'LUT';
  let out = base;
  for (let i = 2; existsSync(join(DIR.luts, `${out}.cube`)) && !readFileSync(join(DIR.luts, `${out}.cube`)).equals(data); i++) out = `${base} ${i}`;
  const file = join(DIR.luts, `${out}.cube`);
  writeFileSync(`${file}.tmp`, data);
  renameSync(`${file}.tmp`, file);
  return out;
}
/** Tabel warna gabungan sebuah klip sebagai file untuk filter lut3d (alamatnya siap dipakai di teks filter); null = warnanya tidak diubah. */
export function colorFile(c: ColorPlus): string | null {
  const baked = bakeColor(c, c.lut ? readLut(c.lut.name) : null);
  if (!baked) return null;
  const text = writeCube(baked), file = join(DIR.render, 'img', `${createHash('sha1').update(text).digest('hex').slice(0, 20)}.cube`);
  if (!existsSync(file)) { writeFileSync(`${file}.tmp`, text); renameSync(`${file}.tmp`, file); }
  return filterPath(file);
}
