/** Gaya warna milik pengguna: satu file JSON per gaya di folder styles. */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { ColorPlus, Grade } from '../../shared/project.ts';
import { UserError } from './errors.ts';
import { DIR } from './paths.ts';

export const Style = z.object({ name: z.string().trim().min(1).max(80), grade: Grade.prefault({}), color: ColorPlus.prefault({}) });
export type Style = z.infer<typeof Style>;
const clean = (name: string) => basename(name).replace(/[^\p{L}\p{N} ._()&+-]/gu, '').trim().slice(0, 80);
const fileOf = (name: string) => join(DIR.styles, `${clean(name) || 'Gaya'}.json`);

export function listStyles(): Style[] {
  if (!existsSync(DIR.styles)) return [];
  return readdirSync(DIR.styles).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b)).flatMap((f) => {
    const r = (() => { try { return Style.safeParse(JSON.parse(readFileSync(join(DIR.styles, f), 'utf8'))); } catch { return null; } })();
    // Nama filenya yang berlaku, supaya file yang disalin atau diganti namanya tetap bisa dipakai dan dihapus.
    return r?.success ? [{ ...r.data, name: f.replace(/\.json$/, '') }] : [];
  });
}
/** Nama yang sudah dipakai diberi nomor, kecuali memang diminta mengganti. */
export function saveStyle(input: unknown, replace = false): Style {
  const r = Style.safeParse(input);
  if (!r.success) throw new UserError('Ini bukan file gaya warna Wastra Video, atau isinya rusak.');
  const base = clean(r.data.name) || 'Gaya';
  let name = base;
  for (let i = 2; !replace && existsSync(fileOf(name)); i++) name = `${base} ${i}`;
  const style = { ...r.data, name }, file = fileOf(name);
  writeFileSync(`${file}.tmp`, JSON.stringify(style, null, 1));
  renameSync(`${file}.tmp`, file);
  return style;
}
/** Dipindah ke tempat sampah, bukan dihapus. */
export function trashStyle(name: string): void {
  const file = fileOf(name);
  if (!existsSync(file)) throw new UserError(`Gaya "${name}" tidak ada`, 404);
  renameSync(file, join(DIR.trash, `gaya-${Date.now()}-${basename(file)}`));
}
