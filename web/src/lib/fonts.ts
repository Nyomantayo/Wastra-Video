/** Font teks video di browser. Memakai berkas yang persis sama dengan ekspor, jadi lebar dan bentuk hurufnya tidak berbeda. */
import { create } from 'zustand';
import { addFonts, BUILTIN_FONTS, findFont, type FontFamily } from '../../../shared/fonts.ts';
import type { Project } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';

const url = (face: string) => `/fonts/${encodeURIComponent(face)}.ttf`;
const load = async (family: string, file: string, d?: FontFaceDescriptors) => { document.fonts.add(await new FontFace(family, `url("${url(file)}")`, d).load()); };
/** Font antarmuka. */
export function loadUiFont() {
  void load('Inter', 'Inter-400', { weight: '400' }).catch(() => {});
  void load('Inter', 'Inter-700', { weight: '600 700' }).catch(() => {});
}

export const useFonts = create<{ list: FontFamily[] }>(() => ({ list: BUILTIN_FONTS }));
let listed: Promise<void> | null = null;
/** Ambil daftar lengkap, termasuk font milik pengguna dan yang terpasang di komputer. */
export const listFonts = (again = false) => (listed = again || !listed ? fetch('/api/fonts').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((list: FontFamily[]) => { addFonts(list); useFonts.setState({ list }); }).catch(() => { listed = null; }) : listed);

const faces = new Map<string, Promise<void>>();
const loadFace = (face: string) => { let p = faces.get(face); if (!p) { p = load(face, face).catch(() => { faces.delete(face); }); faces.set(face, p); } return p; };
/** Satu wajah saja, untuk contoh di daftar font. */
export const sampleFace = (f: FontFamily) => (f.faces.find((x) => !x.bold && !x.italic) ?? f.faces[0]!).face;
export const loadSample = (f: FontFamily) => loadFace(sampleFace(f));
/** Semua gaya sebuah font (tebal, miring), lalu gambar ulang preview. */
export async function loadFont(name: string): Promise<void> {
  if (!findFont(name)) await listFonts();
  await Promise.all((findFont(name)?.faces ?? []).map((x) => loadFace(x.face)));
  player.invalidate();
}
/** Font yang dipakai proyek ini. Inter dan Poppins selalu ikut karena menjadi pengganti dan huruf bawaan teks otomatis. */
export const fontsIn = (p: Project) => [...new Set(['Inter', 'Poppins', ...p.overlays.flatMap((o) => (o.type === 'text' ? [o.font, ...(o.accent?.font ? [o.accent.font] : [])] : [])), ...(p.captions.font ? [p.captions.font] : []), ...(p.captions.style === 'neon' ? ['Fredoka'] : [])])].sort();
export const loadFonts = (names: readonly string[] = ['Inter', 'Poppins']) => Promise.all(names.map(loadFont));
export async function addFontFile(file: File): Promise<FontFamily> {
  const res = await fetch(`/api/fonts?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file }), data = await res.json().catch(() => ({ error: 'Server tidak menjawab' }));
  if (!res.ok) throw new Error(data.error);
  for (const x of (data as FontFamily).faces) faces.delete(x.face);
  await listFonts(true);
  return data as FontFamily;
}
