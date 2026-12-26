/**
 * Template judul: beberapa teks dan bentuk yang sudah disusun dan dianimasikan. Setelah dipasang, isinya overlay biasa dalam satu
 * grup, jadi tiap bagiannya tetap bisa diedit. Ukuran ditulis dalam sisi terpendek layar supaya cocok untuk video mendatar maupun tegak.
 */
import { z } from 'zod';
import { newId } from './ops.ts';
import { Overlay, type Overlay as AnyOverlay } from './project.ts';

export const TEMPLATE_CATEGORIES = {
  pembuka: 'Pembuka', nama: 'Nama & jabatan', lokasi: 'Lokasi', bab: 'Bab', kutipan: 'Kutipan', daftar: 'Daftar & langkah', angka: 'Angka',
  ajakan: 'Ajakan', harga: 'Harga & diskon', banding: 'Perbandingan', sorot: 'Sorotan', resep: 'Resep', akhir: 'Layar akhir', nusantara: 'Nusantara', stiker: 'Stiker',
} as const;
export type TemplateCategory = keyof typeof TEMPLATE_CATEGORIES;
const Id = z.string().min(1).max(64).regex(/^[\w-]+$/);
/** Bentuk yang disimpan sebagai berkas. Letak isinya mengikuti kanvas asal; waktu mulainya dihitung dari awal template. */
export const Template = z.object({
  id: Id,
  name: z.string().trim().min(1, 'Beri nama dulu').max(60),
  category: z.enum(Object.keys(TEMPLATE_CATEGORIES) as [TemplateCategory, ...TemplateCategory[]]).default('pembuka'),
  duration: z.number().min(0.2).max(3600),
  canvas: z.object({ width: z.number().min(16).max(16384), height: z.number().min(16).max(16384) }),
  anchor: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).describe('titik layar yang tetap saat bentuk videonya lain, mis. pojok kiri bawah'),
  width: z.number().min(0.01).max(20).describe('lebar isinya dalam sisi terpendek layar, untuk mengecilkannya bila layarnya lebih sempit'),
  items: z.array(Overlay).min(1).max(40),
  pins: z.array(z.tuple([z.number(), z.number()]).nullable()).max(40).optional().describe('titik layar tiap isi bila berbeda dari anchor'),
});
export type Template = z.infer<typeof Template>;

type Canvas = { width: number; height: number };
const round = (v: number) => Math.round(v * 1e5) / 1e5, clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Isi template untuk kanvas tertentu, mulai di detik `start`, siap ditambahkan dengan overlay.add dalam satu grup. */
export function placeTemplate(t: Template, canvas: Canvas, start: number, seconds = t.duration, group: string = newId('grp')): AnyOverlay[] {
  const S0 = Math.min(t.canvas.width, t.canvas.height), S1 = Math.min(canvas.width, canvas.height), W0 = t.canvas.width / S0, H0 = t.canvas.height / S0, W1 = canvas.width / S1, H1 = canvas.height / S1;
  const side = (a: number) => (a < 0.34 ? 0.96 - a : a > 0.66 ? a - 0.04 : 2 * Math.min(a, 1 - a) * 0.95), k = Math.min(1, (side(t.anchor.x) * W1) / t.width), same = Math.abs(W0 / H0 - W1 / H1) < 0.01;
  // Isi yang berpusat di titik jangkarnya (mis. stiker diskon di pojok) digeser ke dalam bila layarnya lebih sempit; yang tepi teksnya dikunci sudah pas.
  const middle = t.items.reduce((s, o) => s + o.x, 0) / t.items.length, half = (t.width * k) / 2 / W1, inside = t.items.every((o) => o.type !== 'text' || o.origin === 'center') && Math.abs(middle - t.anchor.x) * W0 < 0.15 * t.width && half < 0.48 ? clamp(t.anchor.x, half + 0.02, 0.98 - half) - t.anchor.x : 0;
  return t.items.map((o, i) => {
    const at = t.pins?.[i] ?? [t.anchor.x, t.anchor.y], last = o.start + o.duration > t.duration - 0.05;
    const x = same ? o.x : (t.pins?.[i] ? 0 : inside) + at[0] + ((o.x - at[0]) * W0 * k) / W1, y = same ? o.y : at[1] + ((o.y - at[1]) * H0 * k) / H1, n = { ...structuredClone(o), id: newId('ovl'), x: round(clamp(x, -0.5, 1.5)), y: round(clamp(y, -0.5, 1.5)), group, groupName: t.name, anchor: null, lane: 0 } as AnyOverlay;
    n.start = round(start + Math.min(o.start, Math.max(0, seconds - 0.3)));
    n.duration = round(Math.max(0.1, (last ? seconds : Math.min(seconds, o.start + o.duration)) - (n.start - start)));
    if (same) return n;
    n.keys = n.keys.map((q) => ({ ...q, x: round(clamp((t.pins?.[i] ? 0 : inside) + at[0] + ((q.x - at[0]) * W0 * k) / W1, -0.5, 1.5)), y: round(clamp(at[1] + ((q.y - at[1]) * H0 * k) / H1, -0.5, 1.5)) }));
    if (n.type === 'text') { n.size = round(clamp(n.size * k, 0.01, 0.5)); n.maxWidth = round(clamp((n.maxWidth * W0 * k) / W1, 0.1, 1)); }
    else if (n.type === 'shape') {
      // Pita dan bingkai selebar atau setinggi layar tetap memenuhi layar.
      const wide = n.width >= W0 * 0.98, tall = n.height >= H0 * 0.98;
      n.width = round(clamp(wide ? (n.width / W0) * W1 : n.width * k, 0.005, 8)); n.height = round(clamp(tall ? (n.height / H0) * H1 : n.height * k, 0.002, 8));
      n.strokeWidth = round(n.strokeWidth * k); n.motifSize = round(clamp(n.motifSize * k, 0.01, 1));
    } else n.width = round(clamp((n.width * W0 * k) / W1, 0.05, n.type === 'video' ? 1 : 2));
    return n;
  });
}

// ---------- template bawaan ----------
type In = z.input<typeof Overlay>;
type Bare<T> = T extends unknown ? Partial<Omit<T, 'id' | 'type' | 'start' | 'x' | 'y'>> & { at?: number } : never;
type TextLook = Bare<Extract<In, { type: 'text' }>>;
type ShapeLook = Bare<Extract<In, { type: 'shape' }>>;
interface Piece { pin?: [number, number]; make: (ax: number, ay: number, seconds: number, id: string) => In }
const W = 16 / 9;
/** x, y dalam sisi terpendek layar dari titik jangkar template; mw = lebar baris dalam satuan yang sama. */
const text = (content: string, x: number, y: number, size: number, font: string, { at = 0, mw = 1.5, ...look }: TextLook & { mw?: number } = {}, pin?: [number, number]): Piece => ({
  pin, make: (ax, ay, seconds, id) => ({ type: 'text', id, text: content, font, size, shadow: false, start: at, duration: seconds - at, x: (pin?.[0] ?? ax) + x / W, y: (pin?.[1] ?? ay) + y, maxWidth: Math.min(1, mw / W), ...look }),
});
const shape = (kind: Extract<In, { type: 'shape' }>['shape'], x: number, y: number, width: number, height: number, { at = 0, ...look }: ShapeLook = {}, pin?: [number, number]): Piece => ({
  pin, make: (ax, ay, seconds, id) => ({ type: 'shape', id, shape: kind, start: at, duration: seconds - at, x: (pin?.[0] ?? ax) + x / W, y: (pin?.[1] ?? ay) + y, width, height, ...look }),
});
/** Teks yang tepi kirinya tetap saat isinya diganti. */
const left: TextLook = { origin: 'left', align: 'left' };
const letters = (kind: NonNullable<TextLook['letters']>) => kind;
function make(id: string, name: string, category: TemplateCategory, duration: number, anchor: [number, number], width: number, pieces: Piece[]): Template {
  const items = pieces.map((p, i) => Overlay.parse(p.make(anchor[0], anchor[1], duration, `${id}-${i}`)));
  return { id, name, category, duration, canvas: { width: 1920, height: 1080 }, anchor: { x: anchor[0], y: anchor[1] }, width, items, ...(pieces.some((p) => p.pin) && { pins: pieces.map((p) => p.pin ?? null) }) };
}
/** Stiker keterangan tempat: ikon dalam lingkaran dan tulisannya, dibaca sekilas dari layar ponsel. */
const badge = (id: string, name: string, icon: Extract<In, { type: 'shape' }>['shape'], label: string, color: string, size = 0.075): Template => make(id, name, 'stiker', 4.5, [0.06, 0.16], 0.85, [
  text(label, 0.095, 0, 0.056, 'Nunito', { ...left, color: '#17242a', boxColor: '#ffffff', boxOpacity: 1, boxRadius: 1, boxPadX: 1.45, boxPadY: 0.42, at: 0.18, animIn: 'wipe', animOut: 'wipe', mw: 1.2 }),
  shape('ellipse', 0.07, 0, 0.145, 0.145, { fill: color, stroke: '#ffffff', strokeWidth: 0.009, animIn: 'pop', animOut: 'zoom' }),
  shape(icon, 0.07, 0, size, size, { fill: '#ffffff', at: 0.12, animIn: 'pop', animOut: 'zoom', loop: 'pulse', loopTime: 1.8 }),
]);
const MID: [number, number] = [0.5, 0.5], LOW: [number, number] = [0.06, 0.82];
const INK = '#14171a', PAPER = '#f6efe2', GOLD = '#e3b661', RED = '#e5432d', TEAL = '#1f8a7d', NIGHT = '#0f1b2d', MAROON = '#6d1f2a';

const build = (): Template[] => [
  // ---------- pembuka ----------
  make('buka-tegas', 'Tegas', 'pembuka', 4, MID, 1.5, [
    shape('rect', 0, 0.028, 0.86, 0.022, { fill: '#ff5a1f', animIn: 'grow', animInTime: 0.5, animOut: 'grow', at: 0.1 }),
    text('JANGAN', 0, -0.135, 0.27, 'Anton', { animIn: 'none', letters: letters({ in: 'rise', out: 'drop', by: 'letter', inTime: 0.6 }), lineHeight: 1.05 }),
    text('LEWATKAN INI', 0, 0.125, 0.15, 'Anton', { animIn: 'none', at: 0.25, letters: letters({ in: 'drop', out: 'rise', by: 'letter', inTime: 0.6 }), spacing: 0.03 }),
  ]),
  make('buka-bioskop', 'Layar lebar', 'pembuka', 5, MID, 1.5, [
    text('Musim Hujan', 0, 0, 0.13, 'Cinzel', { bold: false, color: '#f3e4c3', uppercase: true, spacing: 0.22, animIn: 'none', animOut: 'fade', animOutTime: 0.8, letters: letters({ in: 'blur', by: 'letter', inTime: 1.8 }), shadow: true }),
    shape('line', 0, -0.115, 0.34, 0.01, { stroke: '#d6b877', strokeWidth: 0.003, animIn: 'draw', animInTime: 1.2, animOut: 'fade', animOutTime: 0.8, at: 0.4 }),
    shape('line', 0, 0.115, 0.34, 0.01, { stroke: '#d6b877', strokeWidth: 0.003, animIn: 'draw', animInTime: 1.2, animOut: 'fade', animOutTime: 0.8, at: 0.4 }),
    text('sebuah cerita perjalanan', 0, 0.18, 0.052, 'Cormorant Garamond', { italic: true, bold: false, color: '#f3e4c3', spacing: 0.06, at: 1.2, animInTime: 1, animOutTime: 0.8, shadow: true }),
  ]),
  make('buka-vlog', 'Vlog ceria', 'pembuka', 4, MID, 1.25, [
    shape('burst', 0, 0, 0.72, 0.72, { fill: '#ffcf3f', points: 18, animIn: 'pop', animInTime: 0.5, animOut: 'zoom', loop: 'spin', loopTime: 24 }),
    text('Jalan-jalan\nke mana?', 0, -0.01, 0.17, 'Pacifico', { bold: false, color: '#ffffff', outline: '#e4572e', outlineWidth: 0.22, lineHeight: 1.12, rotation: -5, animIn: 'none', animOut: 'zoom', at: 0.2, letters: letters({ in: 'pop', by: 'word', inTime: 0.7 }), shadow: true, shadowStyle: { color: '#7a2410', opacity: 0.9, blur: 0, distance: 0.09, angle: 160 } }),
  ]),
  make('buka-neon', 'Lampu neon', 'pembuka', 4.5, MID, 1.3, [
    shape('rect', 0, 0, 1.18, 0.44, { fill: null, stroke: '#28e0ff', strokeWidth: 0.008, radius: 0.18, animIn: 'draw', animInTime: 1, animOut: 'fade' }),
    text('Malam Minggu', 0, -0.03, 0.135, 'Pacifico', { bold: false, color: '#ffe9f8', glow: { color: '#ff2fa0', size: 0.55, strength: 1 }, at: 0.5, animIn: 'blur', animInTime: 0.5 }),
    text('BUKA SAMPAI PAGI', 0, 0.125, 0.045, 'Outfit', { color: '#d5fbff', spacing: 0.35, glow: { color: '#28e0ff', size: 0.7, strength: 0.9 }, at: 0.9, letters: letters({ in: 'fade', by: 'letter', inTime: 0.6 }), animIn: 'none' }),
  ]),
  make('buka-tepi', 'Garis samping', 'pembuka', 4, [0.1, 0.5], 1.2, [
    shape('rect', 0, 0, 0.012, 0.34, { fill: '#ffd23f', animIn: 'flip', animInTime: 0.4, animOut: 'flip' }),
    text('Rumah kecil\ndi tepi sawah', 0.05, -0.035, 0.105, 'Plus Jakarta Sans', { ...left, lineHeight: 1.08, shadow: true, at: 0.25, animIn: 'none', animOut: 'slide-left', letters: letters({ in: 'reveal', by: 'line', inTime: 0.7 }) }),
    text('Bagian pertama', 0.052, 0.135, 0.042, 'Plus Jakarta Sans', { ...left, bold: false, color: '#ffd23f', shadow: true, at: 0.6, animIn: 'slide-right', animOut: 'fade' }),
  ]),
  make('buka-tumpuk', 'Balok kata', 'pembuka', 4, [0.09, 0.5], 1.15, [
    text('CARA PALING', 0, -0.165, 0.085, 'League Spartan', { ...left, color: INK, boxColor: '#ffffff', boxOpacity: 1, boxRadius: 0, boxPadX: 0.3, boxPadY: 0.12, animIn: 'wipe', animInTime: 0.35, animOut: 'wipe' }),
    text('GAMPANG', 0, 0, 0.18, 'League Spartan', { ...left, color: '#ffffff', boxColor: '#5b3df5', boxOpacity: 1, boxRadius: 0, boxPadX: 0.18, boxPadY: 0.06, at: 0.18, animIn: 'wipe', animInTime: 0.4, animOut: 'wipe' }),
    text('bikin kopi di rumah', 0, 0.16, 0.075, 'League Spartan', { ...left, color: INK, boxColor: '#c8f031', boxOpacity: 1, boxRadius: 0, boxPadX: 0.35, boxPadY: 0.14, at: 0.36, animIn: 'wipe', animInTime: 0.35, animOut: 'wipe' }),
  ]),
  make('buka-senja', 'Senja 80-an', 'pembuka', 4.5, MID, 1.4, [
    shape('ellipse', 0, -0.05, 0.56, 0.56, { fill: '#ffd166', fillTo: '#ef476f', animIn: 'fly-up', animInTime: 0.9, animOut: 'fade' }),
    ...[0.045, 0.1, 0.15, 0.195].map((y, i) => shape('rect', 0, y, 0.62, 0.012 + i * 0.006, { fill: '#2b1245', at: 0.5 + i * 0.08, animIn: 'grow', animOut: 'fade' })),
    text('Pantai Selatan', 0, 0.06, 0.165, 'Righteous', { bold: false, color: '#fff3d6', gradient: { to: '#ff9f6b', angle: 180 }, outline: '#2b1245', outlineWidth: 0.16, at: 0.6, animIn: 'none', animOut: 'fade', letters: letters({ in: 'rise', by: 'letter', inTime: 0.7 }) }),
    text('LIBURAN AKHIR TAHUN', 0, 0.2, 0.046, 'Righteous', { bold: false, color: '#fff3d6', spacing: 0.32, at: 1.1, shadow: true }),
  ]),
  make('buka-koran', 'Berita utama', 'pembuka', 4.5, MID, 1.35, [
    shape('rect', 0, 0, 1.34, 0.5, { fill: PAPER, shadow: true, rotation: -2, animIn: 'spin', animInTime: 0.7, animOut: 'zoom' }),
    shape('line', 0, -0.135, 1.2, 0.01, { stroke: INK, strokeWidth: 0.004, rotation: -2, at: 0.6, animIn: 'draw', animOut: 'zoom' }),
    text('KABAR DARI KAMPUNG', -0.006, -0.18, 0.04, 'Merriweather', { color: INK, spacing: 0.28, rotation: -2, at: 0.55, animOut: 'zoom' }),
    text('Pasar pagi ramai lagi', 0, 0.0, 0.115, 'Abril Fatface', { color: INK, rotation: -2, lineHeight: 1.05, mw: 1.2, at: 0.7, animIn: 'none', animOut: 'zoom', letters: letters({ in: 'type', by: 'letter', inTime: 1 }) }),
    text('edisi minggu ini', 0.006, 0.165, 0.045, 'Merriweather', { italic: true, bold: false, color: RED, rotation: -2, at: 1.3, animOut: 'zoom' }),
  ]),
  make('buka-kapur', 'Papan tulis', 'pembuka', 4.5, MID, 1.3, [
    text('Belajar bareng', 0, -0.03, 0.17, 'Caveat', { color: '#fdfdf5', shadow: true, animIn: 'none', letters: letters({ in: 'type', by: 'letter', inTime: 1.1 }) }),
    shape('underline', 0.02, 0.085, 0.85, 0.06, { stroke: '#ffd84d', strokeWidth: 0.012, brush: true, at: 1, animIn: 'draw', animInTime: 0.7 }),
    shape('star', 0.56, -0.16, 0.09, 0.09, { fill: null, stroke: '#ff8f6b', strokeWidth: 0.007, at: 1.4, animIn: 'draw', animInTime: 0.6, loop: 'sway' }),
    shape('scribble', -0.58, -0.1, 0.1, 0.1, { fill: null, stroke: '#7fe0c8', strokeWidth: 0.007, at: 1.3, animIn: 'draw', animInTime: 0.7 }),
  ]),

  // ---------- nama dan jabatan ----------
  make('nama-garis', 'Garis tegak', 'nama', 5, LOW, 0.95, [
    shape('rect', 0, 0, 0.012, 0.145, { fill: '#ff6b35', animIn: 'flip', animOut: 'flip', animOutTime: 0.3 }),
    text('Nama Lengkap', 0.035, -0.03, 0.068, 'Poppins', { ...left, shadow: true, at: 0.15, animIn: 'none', animOut: 'fade', letters: letters({ in: 'reveal', by: 'line', inTime: 0.5 }) }),
    text('Pemandu wisata', 0.035, 0.042, 0.038, 'Poppins', { ...left, bold: false, color: '#ffd9c7', shadow: true, at: 0.3, animIn: 'none', animOut: 'fade', letters: letters({ in: 'reveal', by: 'line', inTime: 0.5 }) }),
  ]),
  make('nama-balok', 'Dua balok', 'nama', 5, LOW, 0.95, [
    text('Nama Lengkap', 0, -0.036, 0.062, 'Montserrat', { ...left, color: INK, boxColor: '#ffffff', boxOpacity: 1, boxRadius: 0, boxPadX: 0.5, boxPadY: 0.16, animIn: 'wipe', animInTime: 0.4, animOut: 'wipe' }),
    text('Pembuat keramik', 0, 0.048, 0.036, 'Montserrat', { ...left, color: '#ffffff', boxColor: TEAL, boxOpacity: 1, boxRadius: 0, boxPadX: 0.86, boxPadY: 0.3, at: 0.18, animIn: 'wipe', animInTime: 0.4, animOut: 'wipe' }),
  ]),
  make('nama-kapsul', 'Kapsul', 'nama', 5, LOW, 0.95, [
    text('Nama Lengkap', 0.055, 0, 0.052, 'Outfit', { ...left, color: '#ffffff', boxColor: INK, boxOpacity: 0.88, boxRadius: 1, boxPadX: 1.95, boxPadY: 0.55, animIn: 'slide-right', animOut: 'slide-left' }),
    shape('ellipse', 0.055, 0, 0.14, 0.14, { fill: '#35c98f', fillTo: '#1b7f8c', fillAngle: 135, stroke: '#ffffff', strokeWidth: 0.008, at: 0.1, animIn: 'pop', animOut: 'zoom' }),
    text('N', 0.055, 0.002, 0.075, 'Outfit', { at: 0.15, animIn: 'pop', animOut: 'zoom' }),
  ]),
  make('nama-coret', 'Tulisan tangan', 'nama', 5, LOW, 0.9, [
    text('Nama Lengkap', 0, -0.03, 0.1, 'Caveat', { ...left, shadow: true, animIn: 'none', letters: letters({ in: 'type', by: 'letter', inTime: 0.8 }) }),
    shape('underline', 0.26, 0.028, 0.5, 0.03, { stroke: '#ffd23f', strokeWidth: 0.009, brush: true, at: 0.6, animIn: 'draw', animInTime: 0.6 }),
    text('teman seperjalanan', 0.01, 0.075, 0.05, 'Caveat', { ...left, bold: false, color: '#fff3c4', shadow: true, at: 0.9 }),
  ]),
  make('nama-berita', 'Siaran berita', 'nama', 6, [0, 0.86], 1.4, [
    shape('rect', 0.7, 0, 1.4, 0.13, { fill: NIGHT, fillTo: '#1c3f73', fillAngle: 90, animIn: 'wipe', animInTime: 0.5, animOut: 'wipe' }),
    shape('rect', 0.7, 0.075, 1.4, 0.02, { fill: RED, at: 0.15, animIn: 'wipe', animInTime: 0.5, animOut: 'wipe' }),
    text('Nama Lengkap', 0.09, -0.026, 0.056, 'Barlow Condensed', { ...left, uppercase: true, spacing: 0.02, at: 0.35, animIn: 'none', animOut: 'fade', animOutTime: 0.2, letters: letters({ in: 'reveal', by: 'line', inTime: 0.4 }) }),
    text('Melaporkan langsung dari lokasi', 0.09, 0.03, 0.037, 'Barlow Condensed', { ...left, bold: false, color: '#c9d9ef', at: 0.45, animIn: 'none', animOut: 'fade', animOutTime: 0.2, letters: letters({ in: 'reveal', by: 'line', inTime: 0.4 }) }),
  ]),

  // ---------- lokasi ----------
  make('lokasi-pin', 'Pin jatuh', 'lokasi', 5, LOW, 0.95, [
    shape('ellipse', 0.045, 0.058, 0.075, 0.02, { fill: '#000000', fillOpacity: 0.45, at: 0.2, animIn: 'zoom', animOut: 'fade' }),
    shape('pin', 0.045, -0.005, 0.09, 0.125, { fill: RED, animIn: 'drop', animInTime: 0.6, animOut: 'fade' }),
    text('Ubud, Bali', 0.115, -0.022, 0.072, 'Outfit', { ...left, shadow: true, at: 0.3, animIn: 'slide-right', animOut: 'fade' }),
    text('Indonesia', 0.115, 0.045, 0.038, 'Outfit', { ...left, bold: false, shadow: true, color: '#e8e8e8', at: 0.42, animIn: 'slide-right', animOut: 'fade' }),
  ]),
  make('lokasi-koordinat', 'Koordinat', 'lokasi', 5, MID, 1.35, [
    text("8°30' LS, 115°15' BT", 0, -0.115, 0.04, 'Space Mono', { bold: false, color: '#9ff3d3', shadow: true, animIn: 'none', letters: letters({ in: 'type', by: 'letter', inTime: 1 }) }),
    text('Tegallalang', 0, 0, 0.16, 'Raleway', { spacing: 0.04, shadow: true, at: 0.6, animIn: 'none', animOut: 'fade', letters: letters({ in: 'blur', by: 'letter', inTime: 0.8 }) }),
    shape('line', 0, 0.1, 0.9, 0.01, { stroke: '#9ff3d3', strokeWidth: 0.005, dash: 2.5, at: 0.9, animIn: 'draw', animInTime: 0.8 }),
    text('Sabtu, 07.15', 0, 0.145, 0.04, 'Space Mono', { bold: false, shadow: true, at: 1.3 }),
  ]),
  make('lokasi-stempel', 'Stempel perjalanan', 'lokasi', 4.5, [0.84, 0.26], 0.5, [
    shape('ellipse', 0, 0, 0.42, 0.42, { fill: PAPER, fillOpacity: 0.95, stroke: '#c8321f', strokeWidth: 0.014, rotation: -12, animIn: 'zoom', animInTime: 0.25 }),
    shape('ellipse', 0, 0, 0.37, 0.37, { fill: null, stroke: '#c8321f', strokeWidth: 0.004, dash: 2.5, rotation: -12, animIn: 'zoom', animInTime: 0.25 }),
    text('YOGYAKARTA', -0.019, -0.088, 0.046, 'Special Elite', { color: '#c8321f', curve: 118, spacing: 0.12, rotation: -12, at: 0.1, animIn: 'zoom', animInTime: 0.25 }),
    text('TIBA', 0.004, 0.018, 0.1, 'Special Elite', { color: '#c8321f', spacing: 0.08, rotation: -12, at: 0.1, animIn: 'zoom', animInTime: 0.25 }),
    text('12 MEI', 0.021, 0.1, 0.042, 'Special Elite', { color: '#c8321f', spacing: 0.1, rotation: -12, at: 0.1, animIn: 'zoom', animInTime: 0.25 }),
  ]),

  // ---------- bab ----------
  make('bab-angka', 'Angka besar', 'bab', 4, MID, 1.3, [
    text('01', 0, -0.06, 0.42, 'Archivo Black', { bold: false, color: '#ffb800', opacity: 0.95, gradient: { to: '#ff5c39', angle: 160 }, animIn: 'zoom', animOut: 'zoom', lineHeight: 1 }),
    text('Persiapan', 0, 0.135, 0.12, 'Archivo Black', { bold: false, outline: INK, outlineWidth: 0.2, at: 0.25, animIn: 'none', animOut: 'fade', letters: letters({ in: 'rise', by: 'letter', inTime: 0.5 }) }),
  ]),
  make('bab-pita', 'Pita layar', 'bab', 4, MID, 1.3, [
    shape('rect', 0, 0, W, 0.27, { fill: INK, fillOpacity: 0.78, animIn: 'flip', animInTime: 0.4, animOut: 'flip' }),
    shape('line', 0, -0.125, W, 0.01, { stroke: GOLD, strokeWidth: 0.004, at: 0.2, animIn: 'grow', animInTime: 0.7, animOut: 'grow' }),
    shape('line', 0, 0.125, W, 0.01, { stroke: GOLD, strokeWidth: 0.004, at: 0.2, animIn: 'grow', animInTime: 0.7, animOut: 'grow' }),
    text('BAGIAN DUA', 0, -0.06, 0.036, 'Montserrat', { color: GOLD, spacing: 0.5, at: 0.4 }),
    text('Menuju puncak', 0, 0.028, 0.105, 'Playfair Display', { italic: true, at: 0.5, animIn: 'none', animOut: 'fade', letters: letters({ in: 'fade', by: 'word', inTime: 0.8 }) }),
  ]),
  make('bab-kartu', 'Kartu putar', 'bab', 4, [0.06, 0.16], 0.95, [
    text('2', 0.075, 0, 0.12, 'Outfit', { color: INK, boxColor: '#c8f031', boxOpacity: 1, boxPadX: 0.38, boxPadY: 0.02, boxRadius: 0.2, animIn: 'spin', animOut: 'spin' }),
    text('Memilih bahan yang tepat', 0.18, 0, 0.055, 'Outfit', { ...left, color: '#ffffff', boxColor: INK, boxOpacity: 0.85, boxPadX: 0.5, boxPadY: 0.55, boxRadius: 0.35, at: 0.2, animIn: 'wipe', animInTime: 0.4, animOut: 'wipe' }),
  ]),

  // ---------- kutipan ----------
  make('kutip-elegan', 'Kutipan elegan', 'kutipan', 6, MID, 1.35, [
    text('“', 0, -0.135, 0.34, 'Playfair Display', { color: GOLD, lineHeight: 0.8, animIn: 'zoom', animInTime: 0.6 }),
    text('Pelan-pelan saja, yang penting sampai.', 0, 0.02, 0.09, 'Playfair Display', { italic: true, bold: false, lineHeight: 1.25, mw: 1.15, shadow: true, at: 0.3, animIn: 'none', letters: letters({ in: 'blur', by: 'word', inTime: 1.6 }) }),
    text('pesan Ibu', 0, 0.21, 0.04, 'Montserrat', { color: GOLD, spacing: 0.3, uppercase: true, shadow: true, at: 1.8 }),
  ]),
  make('kutip-balon', 'Balon obrolan', 'kutipan', 5, MID, 1.1, [
    shape('bubble', 0, -0.03, 0.95, 0.36, { fill: '#ffffff', radius: 0.32, tail: { x: -0.28, y: 0.78 }, shadow: true, animIn: 'pop', animOut: 'zoom', loop: 'float', loopTime: 3 }),
    text('Serius, ini enak banget!', 0, -0.03, 0.085, 'Baloo 2', { color: '#25304a', mw: 0.8, lineHeight: 1.08, at: 0.3, animIn: 'none', animOut: 'zoom', loop: 'float', loopTime: 3, letters: letters({ in: 'pop', by: 'word', inTime: 0.7 }) }),
  ]),
  make('kutip-sorot', 'Kalimat disorot', 'kutipan', 5, MID, 1.3, [
    text('Rahasianya ada di *air dingin* dan sabar', 0, 0, 0.105, 'Plus Jakarta Sans', { mw: 1.2, lineHeight: 1.3, shadow: true, accent: { color: INK, box: '#ffe14d', bold: true }, animIn: 'none', letters: letters({ in: 'rise', by: 'word', inTime: 1 }) }),
  ]),

  // ---------- daftar ----------
  make('daftar-langkah', 'Tiga langkah', 'daftar', 7, [0.07, 0.5], 1.1, ['Rebus air sampai mendidih', 'Masukkan bumbu halus', 'Aduk, tunggu 10 menit'].flatMap((s, i) => [
    shape('ellipse', 0.06, -0.17 + i * 0.17, 0.12, 0.12, { fill: ['#ff7a45', '#ffb02e', '#35b58a'][i], at: 0.1 + i * 0.7, animIn: 'pop', animOut: 'fade' }),
    text(String(i + 1), 0.06, -0.168 + i * 0.17, 0.07, 'Poppins', { at: 0.1 + i * 0.7, animIn: 'pop' }),
    text(s, 0.15, -0.17 + i * 0.17, 0.058, 'Poppins', { ...left, shadow: true, at: 0.25 + i * 0.7, animIn: 'slide-right' }),
  ])),
  make('daftar-centang', 'Daftar centang', 'daftar', 7, [0.07, 0.5], 1.05, [
    shape('rect', 0.48, -0.03, 0.98, 0.48, { fill: '#ffffff', fillOpacity: 0.94, radius: 0.1, shadow: true, animIn: 'slide-up', animOut: 'slide-down' }),
    text('Yang perlu dibawa', 0.06, -0.19, 0.062, 'Nunito', { ...left, color: '#1d3557', at: 0.3 }),
    ...['Jas hujan', 'Sandal gunung', 'Uang tunai'].flatMap((s, i) => [
      shape('check', 0.095, -0.07 + i * 0.1, 0.06, 0.06, { fill: null, stroke: '#2a9d8f', strokeWidth: 0.013, at: 0.7 + i * 0.5, animIn: 'draw', animInTime: 0.35, animOut: 'fade' }),
      text(s, 0.16, -0.07 + i * 0.1, 0.05, 'Nunito', { ...left, bold: false, color: '#22333b', at: 0.75 + i * 0.5, animIn: 'slide-right', animOut: 'fade' }),
    ]),
  ]),
  make('daftar-jejak', 'Rute perjalanan', 'daftar', 7, MID, 1.6, [
    shape('line', 0, 0.02, 1.2, 0.02, { stroke: '#ffffff', strokeWidth: 0.008, dash: 2, at: 0.1, animIn: 'draw', animInTime: 1.8 }),
    ...['Bandung', 'Garut', 'Pangandaran'].flatMap((s, i) => [
      shape('ellipse', -0.6 + i * 0.6, 0.02, 0.06, 0.06, { fill: ['#ffd23f', '#ff8a5b', '#ea526f'][i], stroke: '#ffffff', strokeWidth: 0.01, at: 0.15 + i * 0.75, animIn: 'pop' }),
      text(s, -0.6 + i * 0.6, -0.065, 0.058, 'Quicksand', { shadow: true, at: 0.2 + i * 0.75, animIn: 'slide-up', mw: 0.55 }),
      text(['06.00', '08.30', '12.15'][i]!, -0.6 + i * 0.6, 0.1, 0.038, 'Quicksand', { bold: false, shadow: true, color: '#ffeeda', at: 0.3 + i * 0.75, mw: 0.5 }),
    ]),
  ]),

  // ---------- angka ----------
  make('angka-mundur', 'Hitung mundur', 'angka', 5, MID, 0.7, [
    shape('ellipse', 0, 0, 0.56, 0.56, { fill: INK, fillOpacity: 0.72, animIn: 'pop', animOut: 'zoom' }),
    shape('ring', 0, 0, 0.56, 0.56, { fill: '#ff4d6d', stroke: '#ffffff', strokeWidth: 0.028, of: 'overlay', animIn: 'pop', animOut: 'zoom' }),
    text('{n}', 0, 0.01, 0.3, 'Outfit', { count: { from: 5, to: 0, time: 5, ease: false }, animIn: 'pop', animOut: 'zoom', loop: 'heartbeat', loopTime: 1 }),
  ]),
  make('angka-naik', 'Angka melaju', 'angka', 5, MID, 1.3, [
    text('{n}+', 0, -0.03, 0.26, 'Anton', { color: '#ffffff', gradient: { to: '#8ef0c1', angle: 180 }, shadow: true, count: { from: 0, to: 10000, time: 2.2 }, animIn: 'fade', animOut: 'fade' }),
    text('langkah dalam sehari', 0, 0.145, 0.06, 'Outfit', { bold: false, shadow: true, at: 0.5, animIn: 'slide-up' }),
  ]),
  make('angka-persen', 'Cincin persen', 'angka', 5, [0.82, 0.3], 0.5, [
    shape('ellipse', 0, 0, 0.4, 0.4, { fill: '#ffffff', shadow: true, animIn: 'pop', animOut: 'zoom' }),
    shape('ring', 0, 0, 0.33, 0.33, { fill: '#7b5cff', stroke: '#e6e1ff', strokeWidth: 0.034, of: 'overlay', at: 0.2, animIn: 'none', animOut: 'zoom' }),
    text('{n}%', 0, -0.012, 0.1, 'Outfit', { color: '#2b2350', count: { from: 0, to: 100, time: 4.6, ease: false }, at: 0.2, animOut: 'zoom' }),
    text('terisi', 0, 0.066, 0.034, 'Outfit', { bold: false, color: '#6a628c', at: 0.2, animOut: 'zoom' }),
  ]),
  make('angka-batang', 'Grafik batang', 'angka', 6, MID, 1.3, [
    shape('rect', 0, 0, 1.24, 0.66, { fill: '#10212b', fillOpacity: 0.88, radius: 0.08, animIn: 'zoom', animOut: 'zoom' }),
    text('Paling sering dipilih', -0.55, -0.245, 0.052, 'DM Sans', { ...left, at: 0.2 }),
    ...([['Kopi', 0.78, 78, '#ffb74a'], ['Teh', 0.52, 52, '#4ac6b7'], ['Jus', 0.3, 30, '#ff7d6b']] as const).flatMap(([s, w, n, fill], i) => [
      text(s, -0.55, -0.12 + i * 0.13, 0.044, 'DM Sans', { ...left, bold: false, at: 0.3 + i * 0.2 }),
      shape('rect', -0.33 + w / 2, -0.12 + i * 0.13, w, 0.07, { fill, radius: 0.25, at: 0.4 + i * 0.2, animIn: 'wipe', animInTime: 1, animOut: 'fade' }),
      text('{n}%', -0.31, -0.12 + i * 0.13, 0.044, 'DM Sans', { ...left, color: '#10212b', count: { from: 0, to: n, time: 1.2 }, at: 0.4 + i * 0.2 }),
    ]),
  ]),

  // ---------- ajakan ----------
  make('ajak-langganan', 'Langganan & lonceng', 'ajakan', 5, [0.5, 0.82], 1.2, [
    text('LANGGANAN', -0.07, 0, 0.066, 'Poppins', { color: '#ffffff', boxColor: '#e62e2e', boxOpacity: 1, boxRadius: 1, boxPadX: 0.85, boxPadY: 0.5, animIn: 'pop', animOut: 'zoom' }),
    shape('ellipse', 0.29, 0, 0.13, 0.13, { fill: '#ffffff', at: 0.25, animIn: 'pop', animOut: 'zoom' }),
    shape('bell', 0.29, -0.002, 0.075, 0.08, { fill: '#e62e2e', at: 0.3, animIn: 'pop', animOut: 'zoom', loop: 'sway', loopTime: 0.5 }),
    shape('cursor', 0.09, 0.05, 0.07, 0.09, { fill: '#ffffff', stroke: INK, strokeWidth: 0.006, at: 0.9, animIn: 'fly-up', animInTime: 0.7, animOut: 'fade', loop: 'heartbeat', loopTime: 1.4 }),
  ]),
  make('ajak-suka', 'Jempol', 'ajakan', 4.5, LOW, 1.0, [
    text('Suka kalau ini membantu', 0.07, 0, 0.052, 'Nunito', { ...left, color: '#17324d', boxColor: '#ffffff', boxOpacity: 1, boxRadius: 1, boxPadX: 2, boxPadY: 0.5, at: 0.15, animIn: 'wipe', animOut: 'wipe' }),
    shape('ellipse', 0.07, 0, 0.15, 0.15, { fill: '#2d7ff9', fillTo: '#1b4fd1', animIn: 'pop', animOut: 'zoom' }),
    shape('thumb', 0.07, -0.002, 0.08, 0.08, { fill: '#ffffff', at: 0.1, animIn: 'swing', animInTime: 0.6, animOut: 'zoom', loop: 'sway', loopTime: 1.2 }),
  ]),
  make('ajak-komentar', 'Tulis komentar', 'ajakan', 5, [0.5, 0.78], 1.2, [
    shape('bubble', 0, 0, 1.02, 0.17, { fill: '#23c483', radius: 0.5, tail: { x: -0.36, y: 0.95 }, shadow: true, animIn: 'pop', animOut: 'zoom' }),
    text('Menurutmu gimana? Tulis di komentar', 0, 0, 0.048, 'Quicksand', { mw: 0.98, at: 0.3, animIn: 'none', animOut: 'zoom', letters: letters({ in: 'type', by: 'letter', inTime: 1.1 }) }),
  ]),
  make('ajak-bagikan', 'Bagikan ke teman', 'ajakan', 4.5, [0.5, 0.8], 1.2, [
    text('Kirim ke teman yang butuh ini', -0.03, 0, 0.06, 'Fredoka', { color: '#3a1d5c', boxColor: '#f8d7ff', boxOpacity: 1, boxRadius: 0.5, boxPadX: 0.8, boxPadY: 0.5, animIn: 'slide-up', animOut: 'slide-down' }),
    shape('arrow', 0.56, -0.05, 0.22, 0.05, { stroke: '#8a3ffc', strokeWidth: 0.02, bend: -0.35, rotation: -28, at: 0.5, animIn: 'draw', animInTime: 0.6, animOut: 'fade', loop: 'float', loopTime: 1.2 }),
  ]),

  // ---------- harga ----------
  make('harga-ledak', 'Diskon meledak', 'harga', 4.5, [0.8, 0.32], 0.6, [
    shape('burst', 0, 0, 0.52, 0.52, { fill: '#e8202a', points: 16, animIn: 'spin', animInTime: 0.5, animOut: 'zoom', loop: 'pulse', loopTime: 1.4 }),
    text('DISKON', 0, -0.082, 0.062, 'Bangers', { color: '#ffe14d', spacing: 0.06, rotation: -8, at: 0.25, animIn: 'pop', animOut: 'zoom', loop: 'pulse', loopTime: 1.4 }),
    text('50%', 0.008, 0.032, 0.17, 'Bangers', { color: '#ffffff', rotation: -8, at: 0.3, animIn: 'pop', animOut: 'zoom', loop: 'pulse', loopTime: 1.4, shadow: true, shadowStyle: { color: '#7c0a10', opacity: 1, blur: 0, distance: 0.07, angle: 140 } }),
  ]),
  make('harga-coret', 'Harga coret', 'harga', 5, LOW, 1.0, [
    text('Rp45.000', 0.01, -0.092, 0.075, 'Barlow Condensed', { ...left, color: '#f1f1f1', shadow: true, animIn: 'slide-up' }),
    shape('line', 0.118, -0.09, 0.26, 0.01, { stroke: '#ff4b4b', strokeWidth: 0.01, rotation: -5, at: 0.6, animIn: 'draw', animInTime: 0.3 }),
    text('Rp29.900', 0, 0.025, 0.12, 'Barlow Condensed', { ...left, color: INK, boxColor: '#ffd400', boxOpacity: 1, boxRadius: 0.12, boxPadX: 0.28, boxPadY: 0.02, at: 0.8, animIn: 'pop', animOut: 'zoom' }),
  ]),
  make('harga-label', 'Label gantung', 'harga', 5, [0.8, 0.28], 0.6, [
    shape('ribbon', 0, 0, 0.5, 0.2, { fill: TEAL, rotation: -6, animIn: 'swing', animInTime: 0.8, animOut: 'fade', shadow: true }),
    text('mulai', 0, -0.052, 0.035, 'Lora', { italic: true, bold: false, color: '#d9fff5', rotation: -6, at: 0.2, animIn: 'swing', animInTime: 0.8 }),
    text('Rp15 rb', 0.003, 0.014, 0.078, 'Lora', { rotation: -6, at: 0.2, animIn: 'swing', animInTime: 0.8 }),
  ]),

  // ---------- perbandingan ----------
  make('banding-lawan', 'Lawan', 'banding', 5, MID, 1.6, [
    text('Kopi tubruk', -0.46, 0, 0.1, 'Archivo Black', { bold: false, mw: 0.62, color: '#ffffff', lineHeight: 1.05, boxColor: '#d7263d', boxOpacity: 1, boxRadius: 0, boxPadX: 0.45, boxPadY: 0.3, rotation: -3, animIn: 'fly-left', animOut: 'fly-left' }),
    text('Kopi susu', 0.46, 0, 0.1, 'Archivo Black', { bold: false, mw: 0.62, color: '#ffffff', lineHeight: 1.05, boxColor: '#1b63c5', boxOpacity: 1, boxRadius: 0, boxPadX: 0.45, boxPadY: 0.3, rotation: -3, animIn: 'fly-right', animOut: 'fly-right' }),
    shape('ellipse', 0, 0, 0.22, 0.22, { fill: '#ffffff', stroke: INK, strokeWidth: 0.012, at: 0.35, animIn: 'pop', animOut: 'zoom' }),
    text('VS', 0, 0.002, 0.1, 'Archivo Black', { bold: false, color: INK, at: 0.4, animIn: 'pop', animOut: 'zoom' }),
  ]),
  make('banding-waktu', 'Sebelum & sesudah', 'banding', 5, MID, 1.6, [
    shape('rect', 0, 0, 0.008, 1, { fill: '#ffffff', animIn: 'flip', animInTime: 0.5, animOut: 'flip' }),
    shape('ellipse', 0, 0, 0.09, 0.09, { fill: '#ffffff', at: 0.3, animIn: 'pop', animOut: 'zoom' }),
    shape('arrow', 0, 0, 0.055, 0.02, { stroke: INK, strokeWidth: 0.008, heads: 'both', at: 0.4, animIn: 'fade', animOut: 'zoom' }),
    text('SEBELUM', -0.05, 0, 0.05, 'DM Sans', { origin: 'right', align: 'right', color: '#ffffff', boxColor: INK, boxOpacity: 0.8, boxRadius: 1, boxPadX: 0.8, boxPadY: 0.35, at: 0.3, animIn: 'slide-left' }, [0.5, 0.12]),
    text('SESUDAH', 0.05, 0, 0.05, 'DM Sans', { ...left, color: INK, boxColor: '#ffffff', boxOpacity: 0.95, boxRadius: 1, boxPadX: 0.8, boxPadY: 0.35, at: 0.3, animIn: 'slide-right' }, [0.5, 0.12]),
  ]),
  make('banding-nilai', 'Baik & kurang', 'banding', 6, MID, 1.6, [
    ...([[-0.4, '#1f9d61', 'check', 'Kelebihan', 'Ringan dan awet'], [0.4, '#d63f3f', 'cross', 'Kekurangan', 'Harganya lumayan']] as const).flatMap(([x, fill, icon, a, b], i) => [
      shape('rect', x, 0, 0.72, 0.34, { fill, fillOpacity: 0.92, radius: 0.12, at: i * 0.25, animIn: i ? 'slide-left' : 'slide-right', animOut: 'fade' }),
      shape(icon, x - 0.27, -0.075, 0.075, 0.075, { fill: null, stroke: '#ffffff', strokeWidth: 0.017, at: 0.35 + i * 0.25, animIn: 'draw', animInTime: 0.4, animOut: 'fade' }),
      text(a, x - 0.2, -0.075, 0.064, 'Outfit', { ...left, at: 0.3 + i * 0.25 }),
      text(b, x - 0.305, 0.05, 0.046, 'Outfit', { ...left, bold: false, mw: 0.62, at: 0.55 + i * 0.25, animIn: 'slide-up' }),
    ]),
  ]),

  // ---------- sorotan ----------
  make('sorot-lingkar', 'Lingkari & tunjuk', 'sorot', 4, MID, 1.38, [
    shape('scribble', -0.12, 0.05, 0.42, 0.3, { fill: null, stroke: '#ff3b30', strokeWidth: 0.012, brush: true, animIn: 'draw', animInTime: 0.8, animOut: 'fade' }),
    shape('arrow', 0.24, -0.075, 0.28, 0.05, { stroke: '#ff3b30', strokeWidth: 0.012, bend: 0.3, rotation: 140, at: 0.7, animIn: 'draw', animInTime: 0.5, animOut: 'fade' }),
    text('Lihat ini!', 0.4, -0.2, 0.115, 'Permanent Marker', { bold: false, color: '#ffffff', outline: '#ff3b30', outlineWidth: 0.18, rotation: -6, at: 1, animIn: 'pop' }),
  ]),
  make('sorot-gelap', 'Lampu sorot', 'sorot', 4.5, MID, 1.0, [
    shape('spotlight', 0, 0.03, 0.5, 0.5, { fill: '#000000', fillOpacity: 0.7, radius: 0.5, soft: 0.25, stroke: '#ffffff', strokeWidth: 0.006, animIn: 'fade', animInTime: 0.6, animOut: 'fade' }),
    text('Perhatikan bagian ini', 0, 0.36, 0.055, 'Outfit', { color: INK, boxColor: '#ffffff', boxOpacity: 1, boxRadius: 1, boxPadX: 0.8, boxPadY: 0.35, at: 0.5, animIn: 'slide-up' }),
  ]),
  make('sorot-tahu', 'Tahukah kamu?', 'sorot', 6, [0.94, 0.3], 0.9, [
    text('Pohon ini umurnya lebih dari 300 tahun', 0, 0.05, 0.05, 'Nunito', { origin: 'right', align: 'left', bold: false, color: '#2a2a2a', mw: 0.72, lineHeight: 1.3, boxColor: '#fffaf0', boxOpacity: 0.97, boxRadius: 0.4, boxPadX: 0.75, boxPadY: 0.95, at: 0.15, animIn: 'slide-left', animOut: 'slide-right' }),
    text('Tahukah kamu?', -0.045, -0.075, 0.044, 'Nunito', { origin: 'right', align: 'left', color: '#ffffff', boxColor: '#f2782a', boxOpacity: 1, boxRadius: 1, boxPadX: 0.75, boxPadY: 0.3, animIn: 'pop', animOut: 'zoom' }),
  ]),
  make('sorot-maju', 'Kemajuan video', 'sorot', 60, [0.5, 1], W, [
    shape('progress', 0, -0.012, W, 0.024, { fill: '#ff4d4d', stroke: '#ffffff', strokeWidth: 0, fillOpacity: 0.95, animIn: 'fade', animOut: 'fade', of: 'project' }),
  ]),

  // ---------- resep ----------
  make('resep-info', 'Waktu & porsi', 'resep', 6, MID, 1.3, [
    shape('rect', 0, 0, 1.24, 0.52, { fill: '#fffaf0', radius: 0.12, shadow: true, animIn: 'slide-up', animOut: 'slide-down' }),
    text('Nasi goreng kampung', 0, -0.155, 0.085, 'Lobster', { bold: false, color: '#b23a1e', at: 0.25, animIn: 'none', letters: letters({ in: 'rise', by: 'word', inTime: 0.5 }) }),
    shape('line', 0, -0.075, 1.0, 0.01, { stroke: '#e6c9a0', strokeWidth: 0.004, dash: 3, at: 0.4, animIn: 'draw' }),
    ...([['15', 'menit'], ['2', 'porsi'], ['Mudah', 'dibuat']] as const).flatMap(([a, b], i) => [
      text(a, -0.4 + i * 0.4, 0.035, i === 2 ? 0.085 : 0.12, 'Baloo 2', { color: '#3f7d3a', at: 0.5 + i * 0.15, animIn: 'pop', animOut: 'fade', mw: 0.4 }),
      text(b, -0.4 + i * 0.4, 0.14, 0.044, 'Baloo 2', { bold: false, color: '#5a4636', at: 0.55 + i * 0.15, mw: 0.4 }),
    ]),
  ]),
  make('resep-bahan', 'Daftar bahan', 'resep', 7, [0.95, 0.5], 0.75, [
    shape('rect', -0.35, 0, 0.7, 0.78, { fill: '#24452c', fillOpacity: 0.94, radius: 0.06, animIn: 'slide-left', animOut: 'slide-right' }),
    text('Bahan', -0.62, -0.29, 0.1, 'Lobster', { ...left, bold: false, color: '#ffd98a', at: 0.25 }),
    text('2 piring nasi putih\n3 siung bawang merah\n2 butir telur\n1 sdm kecap manis\nGaram secukupnya', -0.62, 0.055, 0.046, 'Nunito', { ...left, bold: false, lineHeight: 1.85, color: '#ffffff', mw: 0.6, at: 0.4, animIn: 'none', letters: letters({ in: 'slide', by: 'line', inTime: 1.6 }) }),
  ]),

  // ---------- layar akhir ----------
  make('akhir-dua', 'Dua video & langganan', 'akhir', 12, MID, 1.7, [
    shape('rect', 0, 0, W, 1, { fill: '#121826', fillTo: '#27365a', fillOpacity: 0.93, fillAngle: 160, animIn: 'fade', animInTime: 0.6 }),
    text('Terima kasih sudah menonton', 0, 0, 0.082, 'Poppins', { at: 0.3, animIn: 'none', mw: 1.6, letters: letters({ in: 'rise', by: 'word', inTime: 0.8 }) }, [0.5, 0.13]),
    ...[-0.43, 0.43].flatMap((x, i) => [
      shape('rect', x, 0.0, 0.78, 0.44, { fill: '#ffffff', fillOpacity: 0.1, stroke: '#7fa3ff', strokeWidth: 0.006, radius: 0.06, at: 0.6 + i * 0.15, animIn: 'zoom' }),
      text(i ? 'Pilihan untukmu' : 'Video terbaru', x, 0.27, 0.042, 'Poppins', { bold: false, color: '#cddaff', at: 0.8 + i * 0.15, mw: 0.7 }),
    ]),
    shape('ellipse', 0, 0, 0.2, 0.2, { fill: '#ffffff', fillOpacity: 0.12, stroke: '#7fa3ff', strokeWidth: 0.006, dash: 4, at: 1, animIn: 'zoom', loop: 'spin', loopTime: 20 }, [0.5, 0.87]),
  ]),
  make('akhir-hangat', 'Sampai jumpa', 'akhir', 8, MID, 1.5, [
    shape('rect', 0, 0, W, 1, { fill: '#f7e6cf', animIn: 'wipe', animInTime: 0.7 }),
    shape('ellipse', 0, 0, 0.7, 0.7, { fill: '#f3a469', fillTo: '#ee6c4d', at: 0.4, animIn: 'zoom', animInTime: 0.8 }),
    text('Sampai jumpa!', 0, -0.02, 0.2, 'Kaushan Script', { bold: false, color: '#ffffff', outline: '#293241', outlineWidth: 0.16, at: 0.8, animIn: 'none', mw: 1.6, letters: letters({ in: 'rise', by: 'letter', inTime: 0.9 }) }),
    text('video berikutnya setiap Jumat', 0, 0.16, 0.052, 'Quicksand', { color: '#293241', boxColor: '#ffffff', boxOpacity: 1, boxRadius: 1, boxPadX: 0.8, boxPadY: 0.35, at: 1.5, animIn: 'pop' }),
  ]),

  // ---------- Nusantara ----------
  make('nusa-tumpal', 'Tumpal', 'nusantara', 5, MID, 1.4, [
    shape('rect', 0, 0.06, W, 0.12, { fill: MAROON, motif: 'tumpal', motifColor: GOLD, motifSize: 0.09, animIn: 'slide-down', animInTime: 0.6, animOut: 'fade' }, [0.5, 0]),
    shape('rect', 0, -0.06, W, 0.12, { fill: MAROON, motif: 'tumpal', motifColor: GOLD, motifSize: 0.09, animIn: 'slide-up', animInTime: 0.6, animOut: 'fade' }, [0.5, 1]),
    text('Pesta Adat', 0, -0.03, 0.17, 'Cinzel', { color: '#f7e3b0', gradient: { to: '#c98f2b', angle: 180 }, shadow: true, at: 0.5, animIn: 'none', animOut: 'fade', letters: letters({ in: 'fade', by: 'letter', inTime: 1.2 }) }),
    text('cerita dari desa', 0, 0.1, 0.055, 'Cormorant Garamond', { italic: true, color: '#f7e3b0', shadow: true, spacing: 0.08, at: 1.2 }),
  ]),
  make('nusa-kawung', 'Kawung', 'nusantara', 5, MID, 1.1, [
    shape('ellipse', 0, 0, 0.8, 0.8, { fill: '#3b2314', motif: 'kawung', motifColor: '#c98d4e', motifOpacity: 0.55, motifSize: 0.11, animIn: 'zoom', animInTime: 0.7, animOut: 'zoom' }),
    shape('ellipse', 0, 0, 0.76, 0.76, { fill: null, stroke: '#e9c58f', strokeWidth: 0.005, at: 0.3, animIn: 'draw', animInTime: 1, animOut: 'zoom' }),
    text('Batik Tulis', 0, 0, 0.12, 'Playfair Display', { color: '#fff4df', boxColor: '#3b2314', boxOpacity: 0.95, boxRadius: 0, boxPadX: 0.5, boxPadY: 0.18, at: 0.6, animIn: 'none', animOut: 'zoom', letters: letters({ in: 'fade', by: 'letter', inTime: 0.8 }) }),
    text('SEJAK 1962', 0, 0.125, 0.036, 'Montserrat', { color: '#3b2314', spacing: 0.35, boxColor: '#e9c58f', boxOpacity: 1, boxRadius: 0, boxPadX: 0.7, boxPadY: 0.25, at: 1, animIn: 'wipe', animOut: 'zoom' }),
  ]),
  make('nusa-parang', 'Parang', 'nusantara', 5, [0, 0.84], 1.15, [
    shape('rect', 0.13, 0, 0.26, 0.2, { fill: '#1f2a44', motif: 'parang', motifColor: '#d9b36c', motifSize: 0.07, animIn: 'slide-right', animOut: 'slide-left' }),
    text('Nama Lengkap', 0.26, -0.03, 0.07, 'Lora', { ...left, color: '#1f2a44', boxColor: '#f4ead5', boxOpacity: 1, boxRadius: 0, boxPadX: 0.6, boxPadY: 0.18, at: 0.2, animIn: 'wipe', animOut: 'wipe' }),
    text('Perajin batik', 0.26, 0.064, 0.04, 'Lora', { ...left, italic: true, bold: false, color: '#f4ead5', boxColor: '#1f2a44', boxOpacity: 1, boxRadius: 0, boxPadX: 1.05, boxPadY: 0.3, at: 0.35, animIn: 'wipe', animOut: 'wipe' }),
  ]),
  make('nusa-tenun', 'Tenun ikat', 'nusantara', 5, LOW, 1.05, [
    shape('rect', 0.04, 0, 0.08, 0.2, { fill: '#8c1c13', motif: 'tenun', motifColor: '#f2c57c', motifSize: 0.055, animIn: 'wipe', animOut: 'fade' }),
    text('Sumba Timur', 0.11, -0.028, 0.085, 'Oswald', { ...left, uppercase: true, spacing: 0.04, shadow: true, at: 0.2, animIn: 'none', animOut: 'fade', letters: letters({ in: 'reveal', by: 'line', inTime: 0.5 }) }),
    text('Nusa Tenggara Timur', 0.11, 0.052, 0.042, 'Oswald', { ...left, bold: false, color: '#f2c57c', shadow: true, spacing: 0.05, at: 0.35, animIn: 'none', animOut: 'fade', letters: letters({ in: 'reveal', by: 'line', inTime: 0.5 }) }),
  ]),
  make('nusa-songket', 'Songket', 'nusantara', 5.5, MID, 1.3, [
    shape('rect', 0, 0, 1.2, 0.46, { fill: '#5c0f2b', motif: 'songket', motifColor: '#d8a83f', motifOpacity: 0.32, motifSize: 0.07, animIn: 'grow', animInTime: 0.7, animOut: 'grow' }),
    shape('frame', 0, 0, 1.13, 0.39, { fill: null, stroke: '#e8c468', strokeWidth: 0.006, at: 0.4, animIn: 'draw', animInTime: 1, animOut: 'fade' }),
    text('Undangan', 0, -0.02, 0.17, 'Great Vibes', { bold: false, color: '#ffe9b3', at: 0.6, animIn: 'none', animOut: 'fade', letters: letters({ in: 'blur', by: 'letter', inTime: 1 }) }),
    text('MINGGU, 12 OKTOBER', 0, 0.115, 0.038, 'Cinzel', { color: '#ffe9b3', spacing: 0.25, at: 1.3 }),
  ]),
  make('nusa-mendung', 'Mega mendung', 'nusantara', 5, MID, 1.4, [
    shape('rect', 0, 0, W, 0.36, { fill: '#123c69', fillTo: '#0a2342', motif: 'megamendung', motifColor: '#7fc4e8', motifOpacity: 0.5, motifSize: 0.15, animIn: 'wipe', animInTime: 0.8, animOut: 'fade' }),
    text('Musim Pancaroba', 0, -0.02, 0.13, 'DM Serif Display', { bold: false, color: '#ffffff', shadow: true, at: 0.5, animIn: 'none', animOut: 'fade', letters: letters({ in: 'rise', by: 'letter', inTime: 0.9 }) }),
    text('langit pesisir Cirebon', 0, 0.09, 0.045, 'DM Sans', { bold: false, color: '#cdeafa', spacing: 0.12, shadow: true, at: 1 }),
  ]),
  make('nusa-poleng', 'Poleng', 'nusantara', 4.5, [0.06, 0.16], 1.05, [
    shape('rect', 0.075, 0, 0.15, 0.15, { fill: '#ffffff', motif: 'poleng', motifColor: '#161616', motifSize: 0.05, animIn: 'spin', animOut: 'zoom' }),
    text('Pura di atas tebing', 0.16, 0, 0.06, 'Raleway', { ...left, color: '#161616', boxColor: '#ffffff', boxOpacity: 1, boxRadius: 0, boxPadX: 0.55, boxPadY: 0.64, at: 0.2, animIn: 'wipe', animOut: 'wipe' }),
    shape('rect', 0.155, 0, 0.014, 0.15, { fill: '#c4122f', at: 0.35, animIn: 'flip', animOut: 'fade' }),
  ]),
  make('nusa-truntum', 'Truntum', 'nusantara', 6, MID, 1.3, [
    shape('rect', 0, 0, 1.16, 0.52, { fill: '#22303c', fillOpacity: 0.95, motif: 'truntum', motifColor: '#e0b98a', motifOpacity: 0.28, motifSize: 0.09, radius: 0.08, animIn: 'zoom', animOut: 'zoom' }),
    text('Jauh berjalan, banyak yang dilihat', 0, -0.03, 0.088, 'Cormorant Garamond', { italic: true, color: '#fdf1df', mw: 0.95, lineHeight: 1.15, at: 0.3, animIn: 'none', animOut: 'zoom', letters: letters({ in: 'fade', by: 'word', inTime: 1.2 }) }),
    text('peribahasa', 0, 0.17, 0.038, 'Cormorant Garamond', { color: '#e0b98a', spacing: 0.25, uppercase: true, at: 1.3, animOut: 'zoom' }),
  ]),

  // ---------- stiker ----------
  make('stiker-baru', 'BARU!', 'stiker', 4, [0.8, 0.3], 0.5, [
    shape('burst', 0, 0, 0.42, 0.42, { fill: '#ffd23f', stroke: '#17242a', strokeWidth: 0.01, points: 14, animIn: 'spin', animInTime: 0.45, animOut: 'zoom', loop: 'pulse', loopTime: 1.2 }),
    text('BARU!', 0, 0, 0.115, 'Bangers', { color: '#e5262b', rotation: -9, spacing: 0.03, at: 0.2, animIn: 'pop', animOut: 'zoom', loop: 'pulse', loopTime: 1.2 }),
  ]),
  make('stiker-langganan', 'SUBSCRIBE', 'stiker', 4, [0.5, 0.82], 0.8, [
    text('SUBSCRIBE', 0, 0, 0.07, 'Montserrat', { color: '#ffffff', boxColor: '#d7263d', boxOpacity: 1, boxRadius: 0.35, boxPadX: 0.8, boxPadY: 0.5, animIn: 'pop', animOut: 'zoom', loop: 'heartbeat', loopTime: 1.6 }),
    shape('cursor', 0.2, 0.065, 0.075, 0.1, { fill: '#ffffff', stroke: INK, strokeWidth: 0.007, at: 0.6, animIn: 'fly-up', animInTime: 0.6, animOut: 'fade', loop: 'float', loopTime: 0.8 }),
  ]),
  make('stiker-bintang', 'Bintang lima', 'stiker', 4.5, [0.5, 0.22], 0.95, [
    shape('rect', 0, 0, 0.92, 0.2, { fill: '#17242a', fillOpacity: 0.82, radius: 0.5, animIn: 'grow', animOut: 'zoom' }),
    ...[0, 1, 2, 3, 4].map((i) => shape('star', -0.35 + i * 0.12, -0.004, 0.105, 0.105, { fill: '#ffc83d', at: 0.25 + i * 0.13, animIn: 'spin', animInTime: 0.4, animOut: 'zoom' })),
    text('4,9', 0.33, 0, 0.085, 'Poppins', { color: '#ffffff', at: 0.9, animIn: 'pop', animOut: 'zoom', mw: 0.4 }),
  ]),
  make('stiker-seru', 'Tanda seru', 'stiker', 3, [0.82, 0.3], 0.3, [
    shape('alert', 0, 0, 0.26, 0.32, { fill: '#ffd23f', stroke: '#17242a', strokeWidth: 0.012, rotation: 8, animIn: 'drop', animInTime: 0.4, animOut: 'zoom', loop: 'shake', loopTime: 0.9 }),
  ]),
  make('stiker-panah', 'Ini dia', 'stiker', 4, [0.36, 0.34], 0.9, [
    text('Ini dia!', -0.24, 0.27, 0.12, 'Caveat', { color: '#ffd23f', rotation: -7, shadow: true, animIn: 'none', animOut: 'fade', letters: letters({ in: 'type', by: 'letter', inTime: 0.4 }) }),
    shape('doodle', 0.16, 0.06, 0.44, 0.3, { stroke: '#ffd23f', strokeWidth: 0.016, brush: true, shadow: true, at: 0.35, animIn: 'draw', animInTime: 0.9, animOut: 'fade', loop: 'float', loopTime: 1.4 }),
  ]),
  make('stiker-pin', 'Kamu di sini', 'stiker', 4.5, MID, 0.6, [
    shape('ellipse', 0, 0.075, 0.12, 0.035, { fill: '#000000', fillOpacity: 0.45, at: 0.15, animIn: 'zoom', animOut: 'fade' }),
    shape('pin', 0, -0.03, 0.155, 0.21, { fill: RED, stroke: '#ffffff', strokeWidth: 0.009, animIn: 'drop', animInTime: 0.5, animOut: 'zoom', loop: 'float', loopTime: 1.5 }),
    text('Kamu di sini', 0, 0.15, 0.056, 'Nunito', { color: '#17242a', boxColor: '#ffffff', boxOpacity: 1, boxRadius: 1, boxPadX: 0.6, boxPadY: 0.35, at: 0.4, animIn: 'pop', animOut: 'zoom' }),
  ]),
  make('stiker-hits', 'Lagi hits', 'stiker', 4, [0.2, 0.2], 0.55, [
    text('LAGI HITS', 0, 0, 0.082, 'Bangers', { color: '#ffffff', boxColor: '#ff4d6d', boxOpacity: 1, boxRadius: 0.2, boxPadX: 0.5, boxPadY: 0.3, spacing: 0.04, rotation: -6, animIn: 'swing', animInTime: 0.7, animOut: 'zoom', loop: 'sway', loopTime: 1.6 }),
    shape('star', 0.215, -0.07, 0.11, 0.11, { fill: '#ffd23f', at: 0.35, animIn: 'spin', animOut: 'zoom', loop: 'spin', loopTime: 6 }),
  ]),
  badge('stiker-jam', 'Jam buka', 'clock', 'Buka 08.00-17.00', '#3056a8', 0.095),
  badge('stiker-tiket', 'Harga tiket', 'ticket', 'Tiket Rp15.000', '#d9622b', 0.095),
  badge('stiker-harga', 'Harga', 'tag', 'Mulai Rp50.000', '#c0392b', 0.085),
  badge('stiker-parkir', 'Parkir', 'parking', 'Parkir luas', '#1f6fd6', 0.095),
  badge('stiker-toilet', 'Toilet', 'toilet', 'Toilet bersih', '#5b6770', 0.09),
  badge('stiker-wifi', 'Wifi', 'wifi', 'Wifi gratis', '#1f8a7d', 0.09),
  badge('stiker-makan', 'Tempat makan', 'food', 'Warung makan', '#b8562a', 0.085),
  badge('stiker-foto', 'Spot foto', 'camera', 'Spot foto', '#7a3fb5', 0.09),
  badge('stiker-kamar', 'Penginapan', 'bed', 'Bisa menginap', '#33548c', 0.09),
  badge('stiker-musala', 'Musala', 'mosque', 'Ada musala', '#2b7a4b', 0.085),
  badge('stiker-oleh', 'Oleh-oleh', 'bag', 'Oleh-oleh khas', '#c2375e', 0.082),
];
let made: Template[] | null = null;
/** Dibuat saat pertama kali diminta, karena memeriksa ratusan isian perlu beberapa puluh milidetik. */
export const builtinTemplates = (): Template[] => (made ??= build());
