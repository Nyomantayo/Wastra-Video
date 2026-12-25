/** Gaya warna: bawaan aplikasi dan milik pemakai, beserta cara mengenali gaya yang sedang dipakai. */
import { create } from 'zustand';
import { blendLook } from '../../../../shared/color.ts';
import { ColorPlus, Grade, LOOKS, type LookGroup } from '../../../../shared/project.ts';
import { ApiError } from '../../lib/api.ts';

export interface Look { grade: Grade; color: ColorPlus }
export interface NamedLook extends Look { id: string; label: string; group: LookGroup | 'milikku' }
export const PLAIN: Look = { grade: Grade.parse({}), color: ColorPlus.parse({}) };
export const LOOK_LIST: NamedLook[] = Object.entries(LOOKS).map(([id, l]) => ({ id, label: l.label, group: l.group, grade: { ...PLAIN.grade, ...l.grade }, color: ColorPlus.parse(l.color ?? {}) }));

export const useStyles = create<{ list: NamedLook[] | null }>(() => ({ list: null }));
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/styles${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }), data = await res.json().catch(() => null) as { error?: string } | null;
  if (!res.ok) throw new ApiError(data?.error ?? `Permintaan gagal (${res.status})`, res.status);
  return data as T;
}
export async function loadStyles() {
  const { styles } = await call<{ styles: { name: string; grade: Grade; color: ColorPlus }[] }>('GET', '');
  useStyles.setState({ list: styles.map((s) => ({ id: `milikku:${s.name}`, label: s.name, group: 'milikku', grade: s.grade, color: s.color })) });
}
export async function saveStyle(style: unknown): Promise<string> { const { name } = await call<{ name: string }>('PUT', '', style); await loadStyles(); return name; }
export async function removeStyle(name: string) { await call('DELETE', `/${encodeURIComponent(name)}`); await loadStyles(); }
/** Isi file .cube untuk aplikasi lain. */
export const styleCube = async (l: Look) => (await call<{ cube: string }>('POST', '/cube', { grade: l.grade, color: l.color })).cube;

const KEYS = Object.keys(PLAIN.grade) as (keyof Grade)[];
/** Putih yang dibetulkan milik klipnya, bukan milik gayanya. LUT hanya dibandingkan bila gayanya sendiri membawa LUT. */
const strip = (c: ColorPlus, lut: boolean) => JSON.stringify({ ...c, white: null, lut: lut ? c.lut : null, hues: Object.fromEntries(Object.entries(c.hues).filter(([, h]) => h && (h.hue || h.saturation || h.light)).sort()) });
const alike = (a: Look, b: Look, lut: boolean) => KEYS.every((k) => Math.abs(a.grade[k] - b.grade[k]) < 0.006) && strip(a.color, lut) === strip(b.color, lut);

/** Gaya yang sedang dipakai beserta kekuatannya; null bila sudah diubah sendiri. */
export function findLook(now: Look, list: readonly NamedLook[] = LOOK_LIST): { look: NamedLook; k: number } | null {
  for (const look of list) if (alike(now, look, look.color.lut !== null)) return { look, k: 1 };
  for (const look of list) {
    // Kekuatan dibaca dari pengaturan yang paling jauh dari netral, lalu dicocokkan seluruhnya.
    const key = KEYS.reduce((a, b) => (Math.abs(look.grade[b] - PLAIN.grade[b]) > Math.abs(look.grade[a] - PLAIN.grade[a]) ? b : a)), full = look.grade[key] - PLAIN.grade[key];
    if (Math.abs(full) < 0.02) continue;
    const k = Math.round(((now.grade[key] - PLAIN.grade[key]) / full) * 100) / 100;
    if (k > 0 && k < 1 && alike(now, blendLook(look.grade, look.color, k), look.color.lut !== null)) return { look, k };
  }
  return null;
}
/** Pasang gaya dengan kekuatan k tanpa membuang putih yang sudah dibetulkan dan LUT pilihan pemakai. */
export function wear(look: Look, k: number, now: Look): Look {
  const b = k >= 0.999 ? look : blendLook(look.grade, look.color, k);
  return { grade: b.grade, color: { ...b.color, white: now.color.white, lut: b.color.lut ?? now.color.lut } };
}
