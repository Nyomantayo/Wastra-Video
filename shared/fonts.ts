/** Daftar font untuk teks di video. Dipakai server, UI, dan MCP. */
export type FontCategory = 'judul' | 'bersih' | 'elegan' | 'tangan' | 'lucu' | 'unik';
export const FONT_CATEGORIES: Record<FontCategory, string> = { judul: 'Judul', bersih: 'Bersih', elegan: 'Elegan', tangan: 'Tulisan tangan', lucu: 'Lucu', unik: 'Unik' };
/**
 * Satu file font. `face` = nama unik yang didaftarkan ke browser dan ke mesin ekspor (mis. "Poppins-700i"): pencocokan
 * tebal/miring otomatis berbeda antara keduanya, jadi wajah selalu dipilih langsung lewat namanya.
 */
export interface FontFile { face: string; bold: boolean; italic: boolean }
export interface FontFamily { name: string; category?: FontCategory; source: 'builtin' | 'mine' | 'system'; faces: FontFile[] }

/** r = biasa, i = miring, b = tebal, z = tebal miring */
const VARIANT = { r: '400', i: '400i', b: '700', z: '700i' } as const;
export const faceName = (family: string, bold: boolean, italic: boolean) => `${family.replace(/ /g, '')}-${bold ? 700 : 400}${italic ? 'i' : ''}`;
const LIST: Record<FontCategory, Record<string, string>> = {
  bersih: { Inter: 'ribz', Poppins: 'ribz', Montserrat: 'ribz', 'Plus Jakarta Sans': 'ribz', Roboto: 'ribz', 'Open Sans': 'ribz', Lato: 'ribz', Nunito: 'ribz', Raleway: 'ribz', 'DM Sans': 'ribz', Outfit: 'rb', Quicksand: 'rb' },
  judul: { 'Bebas Neue': 'r', Anton: 'r', Oswald: 'rb', 'Archivo Black': 'r', 'Barlow Condensed': 'ribz', 'League Spartan': 'rb', Righteous: 'r', 'Alfa Slab One': 'r' },
  elegan: { 'Playfair Display': 'ribz', 'DM Serif Display': 'ri', 'Cormorant Garamond': 'ribz', Cinzel: 'rb', Lora: 'ribz', Merriweather: 'ribz', 'Abril Fatface': 'r' },
  tangan: { Caveat: 'rb', Pacifico: 'r', 'Dancing Script': 'rb', 'Permanent Marker': 'r', 'Shadows Into Light': 'r', 'Great Vibes': 'r', Satisfy: 'r', 'Kaushan Script': 'r', 'Amatic SC': 'rb', 'Patrick Hand': 'r' },
  lucu: { Fredoka: 'rb', 'Baloo 2': 'rb', Bangers: 'r', 'Luckiest Guy': 'r', Chewy: 'r', 'Comic Neue': 'ribz' },
  unik: { 'Space Mono': 'ribz', Lobster: 'r', 'Press Start 2P': 'r', Orbitron: 'rb', Monoton: 'r', 'Special Elite': 'r', VT323: 'r', Audiowide: 'r', Creepster: 'r' },
};
export const BUILTIN_FONTS: FontFamily[] = (Object.entries(LIST) as [FontCategory, Record<string, string>][]).flatMap(([category, list]) => Object.entries(list).map(([name, v]) => ({
  name, category, source: 'builtin' as const, faces: ([...v] as (keyof typeof VARIANT)[]).map((k) => ({ face: faceName(name, k === 'b' || k === 'z', k === 'i' || k === 'z'), bold: k === 'b' || k === 'z', italic: k === 'i' || k === 'z' })),
})));
export const FONTS = BUILTIN_FONTS.map((f) => f.name);

const families = new Map(BUILTIN_FONTS.map((f) => [f.name, f]));
/** Font tambahan (milik pengguna atau terpasang di komputer). Nama bawaan tidak bisa ditimpa. */
export function addFonts(list: readonly FontFamily[]): void {
  for (const f of list) if (families.get(f.name)?.source !== 'builtin') families.set(f.name, f);
}
export const findFont = (name: string) => families.get(name);

/** File yang paling cocok: tebal lebih penting daripada miring. Font yang tidak dikenal diganti Inter. */
export function fontFace(o: { font: string; bold: boolean; italic: boolean }): string {
  const { faces } = families.get(o.font) ?? families.get('Inter')!, off = (f: FontFile) => (f.bold !== o.bold ? 2 : 0) + (f.italic !== o.italic ? 1 : 0);
  return faces.reduce((a, b) => (off(b) < off(a) ? b : a)).face;
}
