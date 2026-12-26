/** Template judul buatan pemakai: satu berkas JSON per template di workspace, jadi bisa dipakai di semua proyek dan ikut dicadangkan. */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { newId } from '../../shared/ops.ts';
import { mediaOf } from '../../shared/project.ts';
import { builtinTemplates, Template } from '../../shared/templates.ts';
import { UserError } from './errors.ts';
import { DIR } from './paths.ts';
import { findMedia } from './store.ts';

const file = (id: string) => { if (!/^[\w-]{1,64}$/.test(id)) throw new UserError('Id template tidak valid'); return join(DIR.templates, `${id}.json`); };
/** Berkas yang rusak dilewati, supaya satu berkas tidak menghilangkan seluruh daftar. */
export function listTemplates(): Template[] {
  if (!existsSync(DIR.templates)) return [];
  return readdirSync(DIR.templates).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try { return [Template.parse(JSON.parse(readFileSync(join(DIR.templates, f), 'utf8')))]; } catch (e) { console.warn(`Template ${f} dilewati: ${e instanceof Error ? e.message.slice(0, 200) : e}`); return []; }
  }).sort((a, b) => a.name.localeCompare(b.name));
}
export const findTemplate = (id: string): Template => {
  const t = builtinTemplates().find((x) => x.id === id) ?? listTemplates().find((x) => x.id === id);
  if (!t) throw new UserError(`Template "${id}" tidak ditemukan`, 404);
  return t;
};
export function saveTemplate(input: unknown): Template {
  const raw = Template.partial({ id: true }).safeParse(input);
  if (!raw.success) throw new UserError(`Template tidak valid: ${z.prettifyError(raw.error)}`);
  const t: Template = { ...raw.data, id: raw.data.id ?? newId('tpl') };
  if (builtinTemplates().some((x) => x.id === t.id)) throw new UserError('Template bawaan tidak bisa ditimpa. Simpan dengan nama lain.');
  for (const o of t.items) { const m = mediaOf(o); if (m && !findMedia(m)) throw new UserError('Gambar atau video di template ini sudah tidak ada di media'); }
  // Ditulis ke berkas sementara dulu: listrik padam di tengah jalan tidak merusak template yang lama.
  const to = file(t.id);
  writeFileSync(`${to}.tmp`, JSON.stringify(t, null, 1));
  renameSync(`${to}.tmp`, to);
  return t;
}
/** Dipindah ke tempat sampah workspace, tidak dihapus dari disk. */
export function removeTemplate(id: string): void {
  if (!existsSync(file(id))) throw new UserError('Template itu sudah tidak ada', 404);
  renameSync(file(id), join(DIR.trash, `template-${id}-${Date.now()}.json`));
}
