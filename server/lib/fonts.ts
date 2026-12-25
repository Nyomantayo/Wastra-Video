/** Font untuk teks video: bawaan (assets/fonts), milik pengguna (workspace/fonts), dan yang terpasang di Windows (hanya dibaca). */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { addFonts, BUILTIN_FONTS, faceName, findFont, type FontFamily } from '../../shared/fonts.ts';
import { UserError } from './errors.ts';
import { DIR } from './paths.ts';

export interface FontInfo { family: string; bold: boolean; italic: boolean }
/** Baca nama dan gaya dari file TTF/OTF. null = bukan font teks Latin yang bisa dipakai. */
export function readFont(read: (at: number, len: number) => Buffer): FontInfo | null {
  const head = read(0, 12), kind = head.length < 12 ? 0 : head.readUInt32BE(0);
  if (kind !== 0x00010000 && kind !== 0x4f54544f /* OTTO */ && kind !== 0x74727565 /* true */) return null;
  const count = head.readUInt16BE(4), dir = read(12, count * 16), table = new Map<string, { at: number; len: number }>();
  if (dir.length < count * 16) return null;
  for (let i = 0; i < count; i++) table.set(dir.toString('latin1', i * 16, i * 16 + 4), { at: dir.readUInt32BE(i * 16 + 8), len: dir.readUInt32BE(i * 16 + 12) });
  const name = table.get('name'), cmap = table.get('cmap'), mac = table.get('head');
  if (!name || !cmap || !mac || name.len > 2e6 || cmap.len > 8e6) return null;
  if (!hasLatin(read(cmap.at, cmap.len))) return null;
  const n = read(name.at, name.len), strings = n.readUInt16BE(4);
  let family = '';
  for (let i = 0; i < n.readUInt16BE(2); i++) {
    const r = 6 + i * 12, platform = n.readUInt16BE(r), lang = n.readUInt16BE(r + 4);
    if (n.readUInt16BE(r + 6) !== 1) continue;
    const raw = Buffer.from(n.subarray(strings + n.readUInt16BE(r + 10), strings + n.readUInt16BE(r + 10) + n.readUInt16BE(r + 8)));
    if (platform === 3 && raw.length % 2 === 0 && (lang === 0x409 || !family)) family = raw.swap16().toString('utf16le');
    else if (platform === 1 && !family) family = raw.toString('latin1');
  }
  family = family.replace(/["\\\x00-\x1f]/g, '').trim().slice(0, 100);
  const style = read(mac.at + 44, 2).readUInt16BE(0);
  return family ? { family, bold: (style & 1) !== 0, italic: (style & 2) !== 0 } : null;
}
/** Font simbol (Wingdings dan sejenisnya) tidak punya huruf biasa, jadi tidak ditawarkan. */
function hasLatin(c: Buffer): boolean {
  for (let i = 0; i < c.readUInt16BE(2); i++) {
    const r = 4 + i * 8, s = c.readUInt32BE(r + 4), format = c.readUInt16BE(s);
    if (c.readUInt16BE(r) === 3 && c.readUInt16BE(r + 2) === 0) return false;
    const within = (u: number) => {
      if (format === 4) {
        const n = c.readUInt16BE(s + 6) / 2;
        for (let k = 0; k < n; k++) if (u <= c.readUInt16BE(s + 14 + k * 2)) return u >= c.readUInt16BE(s + 16 + n * 2 + k * 2);
      }
      if (format === 12) for (let k = 0; k < c.readUInt32BE(s + 12); k++) if (u >= c.readUInt32BE(s + 16 + k * 12) && u <= c.readUInt32BE(s + 20 + k * 12)) return true;
      return false;
    };
    if (within(65) && within(97) && within(48)) return true;
  }
  return false;
}
function readFontFile(file: string): FontInfo | null {
  const fd = openSync(file, 'r');
  try { return readFont((at, len) => { const b = Buffer.alloc(len); return b.subarray(0, readSync(fd, b, 0, len, at)); }); } catch { return null; } finally { closeSync(fd); }
}

const files = new Map<string, string>();
for (const f of BUILTIN_FONTS) for (const x of f.faces) { const file = join(DIR.fonts, `${x.face}.ttf`); files.set(x.face, file); GlobalFonts.registerFromPath(file, x.face); }

const usable = (f: string) => /\.(ttf|otf)$/i.test(f);
const list = (dir: string) => { try { return readdirSync(dir).filter(usable).map((f) => join(dir, f)); } catch { return []; } };
function collect(paths: string[], source: 'mine' | 'system'): FontFamily[] {
  const out = new Map<string, FontFamily>();
  for (const file of paths) {
    const i = readFontFile(file);
    if (!i || BUILTIN_FONTS.some((b) => b.name === i.family)) continue;
    const f = out.get(i.family) ?? { name: i.family, source, faces: [] }, face = faceName(i.family, i.bold, i.italic);
    if (f.faces.some((x) => x.face === face)) continue;
    f.faces.push({ face, bold: i.bold, italic: i.italic });
    out.set(i.family, f);
    files.set(face, file);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

let extra: FontFamily[] | null = null;
function scan(): FontFamily[] {
  const mine = collect(list(DIR.myFonts), 'mine'), local = process.env.LOCALAPPDATA, names = new Set(mine.map((f) => f.name));
  // Font milik pengguna didahulukan; karena itu file-nya didaftarkan paling akhir.
  const system = collect([...list(join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts')), ...(local ? list(join(local, 'Microsoft', 'Windows', 'Fonts')) : [])], 'system').filter((f) => !names.has(f.name));
  collect(list(DIR.myFonts), 'mine');
  addFonts([...mine, ...system]);
  return [...mine, ...system];
}
export const allFonts = (): FontFamily[] => [...BUILTIN_FONTS, ...(extra ??= scan())];
/** Font milik pengguna ikut berpindah saat tempat penyimpanan diganti. */
export const rescanFonts = () => { extra = null; };

const loaded = new Set<string>();
/** Siapkan font sebelum dipakai menggambar. false = font itu tidak ada di komputer ini. */
export function useFont(name: string): boolean {
  if (!findFont(name)) allFonts();
  const f = findFont(name);
  if (!f) return false;
  if (f.source !== 'builtin' && !loaded.has(name)) { for (const x of f.faces) GlobalFonts.registerFromPath(files.get(x.face)!, x.face); loaded.add(name); }
  return true;
}
export function fontFile(face: string): string {
  if (!files.has(face)) allFonts();
  const file = files.get(face);
  if (!file) throw new UserError('Font tidak ditemukan', 404);
  return file;
}
export function saveFont(name: string, data: Buffer): FontFamily {
  if (!usable(name)) throw new UserError(`File ${extname(name) || 'ini'} belum bisa dipakai. Pilih font berformat TTF atau OTF.`);
  let i: FontInfo | null = null;
  try { i = readFont((at, len) => data.subarray(at, at + len)); } catch { /* file rusak */ }
  if (!i) throw new UserError('File ini rusak atau tidak berisi huruf biasa, jadi tidak bisa dipakai untuk teks.');
  if (BUILTIN_FONTS.some((b) => b.name === i.family)) throw new UserError(`Font ${i.family} sudah ada di daftar bawaan.`, 409);
  const clean = basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-120), had = findFont(i.family);
  let file = join(DIR.myFonts, clean);
  for (let k = 2; existsSync(file) && !readFileSync(file).equals(data); k++) file = join(DIR.myFonts, clean.replace(/(\.\w+)$/, ` (${k})$1`));
  if (!existsSync(file)) writeFileSync(file, data);
  // Gaya baru (mis. tebal) untuk font yang sudah pernah dipakai ikut didaftarkan.
  if (had) loaded.delete(i.family);
  extra = scan();
  return findFont(i.family)!;
}
