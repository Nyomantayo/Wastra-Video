/** Gaya teks dan bentuk siap pakai di panel Teks. Semuanya hanya isian awal; setelah dipasang bebas diubah. */
import type { Motif, ShapeOverlay, TextOverlay } from '../../../../shared/project.ts';
import { MOTIF_LABELS } from '../../../../shared/motif.ts';

type Loose<T> = { [K in keyof T]?: T[K] extends object | null ? Partial<T[K]> | null : T[K] };
export type TextLook = Loose<Omit<TextOverlay, 'id' | 'type' | 'start' | 'letters'>> & { font: string; letters?: Partial<TextOverlay['letters']> };
export type ShapeLook = Loose<Omit<ShapeOverlay, 'id' | 'type' | 'start'>> & { shape: ShapeOverlay['shape'] };

export const TEXT_STYLES: { name: string; sample: string; look: TextLook }[] = [
  { name: 'Judul besar', sample: 'JUDUL BESAR', look: { font: 'Bebas Neue', size: 0.16, animIn: 'slide-up' } },
  { name: 'Judul tebal', sample: 'Judul tebal', look: { font: 'Poppins', size: 0.1 } },
  { name: 'Judul klasik', sample: 'Judul klasik', look: { font: 'Playfair Display', size: 0.1, italic: true } },
  { name: 'Keterangan', sample: 'Keterangan', look: { font: 'Inter', size: 0.05, y: 0.86, boxColor: '#101314', boxOpacity: 0.65, shadow: false } },
  { name: 'Label', sample: 'Label penting', look: { font: 'Outfit', size: 0.055, y: 0.82, color: '#1c1503', boxColor: '#f2b632', boxOpacity: 1, boxRadius: 1, boxPadX: 0.8, boxPadY: 0.35, shadow: false, animIn: 'slide-left' } },
  { name: 'Kata disorot', sample: 'Satu *kata* penting', look: { font: 'Plus Jakarta Sans', size: 0.085, accent: { color: '#101314', box: '#ffe14d', bold: true, font: null }, animIn: 'none', letters: { in: 'rise', by: 'word', inTime: 0.7 } } },
  { name: 'Emas', sample: 'Emas murni', look: { font: 'Cinzel', size: 0.11, color: '#fff1c2', gradient: { to: '#b9791f', angle: 180 }, shadow: true, shadowStyle: { color: '#3a2204', opacity: 0.9, blur: 0.02, distance: 0.05, angle: 180 }, animIn: 'none', letters: { in: 'fade', by: 'letter', inTime: 1, loop: 'sweep', color: '#ffffff', loopTime: 3 } } },
  { name: 'Neon', sample: 'Neon malam', look: { font: 'Pacifico', bold: false, size: 0.12, color: '#ffe8f7', shadow: false, glow: { color: '#ff2fa0', size: 0.5, strength: 1 }, animIn: 'blur' } },
  { name: 'Stiker', sample: 'Stiker lucu', look: { font: 'Fredoka', size: 0.12, color: '#ff5a8a', outline: '#ffffff', outlineWidth: 0.28, shadow: true, shadowStyle: { color: '#000000', opacity: 0.35, blur: 0.12, distance: 0.08, angle: 180 }, animIn: 'pop' } },
  { name: 'Tiga dimensi', sample: 'TIMBUL', look: { font: 'Luckiest Guy', bold: false, size: 0.15, color: '#ffd60a', outline: '#1a1a1a', outlineWidth: 0.14, shadow: true, shadowStyle: { color: '#e8480c', opacity: 1, blur: 0, distance: 0.13, angle: 150 }, animIn: 'none', letters: { in: 'drop', by: 'letter', inTime: 0.6 } } },
  { name: 'Tanpa isi', sample: 'KOSONG', look: { font: 'Archivo Black', bold: false, size: 0.14, color: '#ffffff', gradient: { to: '#7cf5ff', angle: 90 }, spacing: 0.06, shadow: false, blend: 'overlay' } },
  { name: 'Baris berkotak', sample: 'Tiap baris\npunya kotak', look: { font: 'League Spartan', size: 0.08, align: 'left', color: '#101314', boxColor: '#ffffff', boxOpacity: 1, boxLines: true, boxRadius: 0, boxPadX: 0.3, boxPadY: 0.02, shadow: false, animIn: 'wipe' } },
  { name: 'Mesin ketik', sample: 'Mesin ketik...', look: { font: 'Space Mono', size: 0.05, bold: false, animIn: 'none', animOut: 'fade', letters: { in: 'type', by: 'letter', inTime: 1.4 } } },
  { name: 'Per kata', sample: 'Muncul kata demi kata', look: { font: 'Montserrat', size: 0.08, animIn: 'none', letters: { in: 'pop', by: 'word', inTime: 1 } } },
  { name: 'Buram ke tajam', sample: 'Pelan jadi jelas', look: { font: 'Raleway', size: 0.09, animIn: 'none', letters: { in: 'blur', by: 'letter', inTime: 1.2 } } },
  { name: 'Karaoke', sample: 'Nyanyikan bersama', look: { font: 'Baloo 2', size: 0.09, outline: '#101314', animIn: 'fade', letters: { loop: 'karaoke', by: 'word', color: '#ffd60a' } } },
  { name: 'Gelombang', sample: 'Gelombang', look: { font: 'Chewy', bold: false, size: 0.13, color: '#5fe3ff', outline: '#0b3a57', letters: { loop: 'wave', by: 'letter', loopTime: 1.6 } } },
  { name: 'Melengkung', sample: 'teks melengkung', look: { font: 'Lobster', bold: false, size: 0.1, curve: 110, shadow: true } },
  { name: 'Tulisan tangan', sample: 'Tulisan tangan', look: { font: 'Caveat', size: 0.11, animIn: 'none', letters: { in: 'type', by: 'letter', inTime: 1 } } },
  { name: 'Garis tepi', sample: 'Garis tepi', look: { font: 'Poppins', size: 0.075, y: 0.8, outline: '#101314', shadow: false } },
  { name: 'Judul film', sample: 'JUDUL FILM', look: { font: 'Cinzel', size: 0.09, spacing: 0.2, animIn: 'zoom', animInTime: 1 } },
  { name: 'Jalan-jalan', sample: 'Jalan-jalan', look: { font: 'Pacifico', bold: false, size: 0.11 } },
  { name: 'Komik', sample: 'Komik!', look: { font: 'Bangers', bold: false, size: 0.13, color: '#ffd60a', outline: '#101314', animIn: 'pop' } },
  { name: 'Undangan', sample: 'Undangan', look: { font: 'Great Vibes', bold: false, size: 0.13 } },
  { name: 'Spidol', sample: 'Spidol', look: { font: 'Permanent Marker', bold: false, size: 0.09 } },
  { name: 'Game lama', sample: 'GAME LAMA', look: { font: 'Press Start 2P', bold: false, size: 0.055, animIn: 'pop' } },
  { name: 'Peringatan', sample: 'AWAS!', look: { font: 'Anton', bold: false, size: 0.14, color: '#ffffff', boxColor: '#d81e2c', boxOpacity: 1, boxRadius: 0.05, boxPadX: 0.3, boxPadY: 0.05, shadow: false, animIn: 'zoom', loop: 'shake' } },
  { name: 'Angka berjalan', sample: '{n}', look: { font: 'Anton', bold: false, size: 0.2, count: { from: 0, to: 1000, time: 2, decimals: 0, ease: true, clock: false } } },
];

const DRAW = { animIn: 'draw', animInTime: 0.7 } as const, RED = '#ff3b30';
export const SHAPE_GROUPS: { name: string; items: { name: string; look: ShapeLook }[] }[] = [
  { name: 'Menunjuk dan menyorot', items: [
    { name: 'Panah', look: { shape: 'arrow', width: 0.4, height: 0.1, stroke: '#ffd23f', strokeWidth: 0.02, ...DRAW } },
    { name: 'Panah melengkung', look: { shape: 'arrow', width: 0.4, height: 0.1, bend: 0.45, stroke: RED, strokeWidth: 0.018, ...DRAW } },
    { name: 'Panah dua arah', look: { shape: 'arrow', width: 0.4, height: 0.1, heads: 'both', stroke: '#ffffff', strokeWidth: 0.016, ...DRAW } },
    { name: 'Panah putus-putus', look: { shape: 'arrow', width: 0.42, height: 0.1, bend: -0.3, dash: 2.4, stroke: '#5fe3ff', strokeWidth: 0.014, ...DRAW } },
    { name: 'Lingkari', look: { shape: 'scribble', width: 0.42, height: 0.3, fill: null, stroke: RED, strokeWidth: 0.014, brush: true, ...DRAW } },
    { name: 'Garis bawah', look: { shape: 'underline', width: 0.5, height: 0.05, stroke: '#ffd23f', strokeWidth: 0.014, brush: true, ...DRAW } },
    { name: 'Sorotan bulat', look: { shape: 'spotlight', width: 0.45, height: 0.45, radius: 0.5, soft: 0.3, fill: '#000000', fillOpacity: 0.65 } },
    { name: 'Sorotan kotak', look: { shape: 'spotlight', width: 0.7, height: 0.4, radius: 0.1, fill: '#000000', fillOpacity: 0.65 } },
    { name: 'Balon ucapan', look: { shape: 'bubble', width: 0.6, height: 0.26, radius: 0.35, fill: '#ffffff', animIn: 'pop' } },
    { name: 'Kursor', look: { shape: 'cursor', width: 0.09, height: 0.12, fill: '#ffffff', stroke: '#101314', strokeWidth: 0.008, animIn: 'fly-up', animInTime: 0.7 } },
    { name: 'Garis', look: { shape: 'line', width: 0.5, height: 0.02, stroke: '#ffffff', strokeWidth: 0.01, ...DRAW } },
    { name: 'Garis putus-putus', look: { shape: 'line', width: 0.5, height: 0.02, stroke: '#ffffff', strokeWidth: 0.01, dash: 2.4, ...DRAW } },
  ] },
  { name: 'Bentuk', items: [
    { name: 'Kotak', look: { shape: 'rect', width: 0.5, height: 0.3, fill: '#2f9e8f' } },
    { name: 'Kotak membulat', look: { shape: 'rect', width: 0.5, height: 0.3, radius: 0.25, fill: '#3d7fc4' } },
    { name: 'Lingkaran', look: { shape: 'ellipse', width: 0.34, height: 0.34, fill: '#e8553f' } },
    { name: 'Segitiga', look: { shape: 'triangle', width: 0.36, height: 0.32, fill: '#7a8a56' } },
    { name: 'Segi enam', look: { shape: 'polygon', points: 6, width: 0.36, height: 0.36, fill: '#8a5cf0' } },
    { name: 'Bintang', look: { shape: 'star', width: 0.34, height: 0.34, fill: '#ffc83d', animIn: 'spin' } },
    { name: 'Hati', look: { shape: 'heart', width: 0.32, height: 0.3, fill: '#ff4d6d', animIn: 'pop', loop: 'heartbeat' } },
    { name: 'Ledakan', look: { shape: 'burst', points: 14, width: 0.4, height: 0.4, fill: '#ff7a1a', animIn: 'pop' } },
    { name: 'Pita', look: { shape: 'ribbon', width: 0.6, height: 0.16, fill: '#c4122f', animIn: 'wipe' } },
    { name: 'Bingkai', look: { shape: 'frame', width: 1.6, height: 0.86, fill: null, stroke: '#ffffff', strokeWidth: 0.008, ...DRAW } },
    { name: 'Cincin waktu', look: { shape: 'ring', width: 0.3, height: 0.3, fill: '#ff4d6d', stroke: '#ffffff', strokeWidth: 0.022, of: 'overlay' } },
    { name: 'Gradasi', look: { shape: 'rect', width: 0.5, height: 0.3, radius: 0.15, fill: '#ff8a5b', fillTo: '#7b2ff7', fillAngle: 135 } },
  ] },
  { name: 'Wisata dan usaha', items: [
    { name: 'Panah coretan', look: { shape: 'doodle', width: 0.4, height: 0.26, stroke: '#ffd23f', strokeWidth: 0.016, brush: true, ...DRAW, animInTime: 0.9 } },
    { name: 'Tanda seru', look: { shape: 'alert', width: 0.2, height: 0.24, fill: '#ffd23f', stroke: '#101314', strokeWidth: 0.008, animIn: 'pop', loop: 'shake' } },
    ...([['clock', 'Jam buka', '#ffffff'], ['tag', 'Harga', '#ffc83d'], ['ticket', 'Tiket', '#ff9f43'], ['parking', 'Parkir', '#2d7ff9'], ['toilet', 'Toilet', '#ffffff'], ['wifi', 'Wifi', '#35c98f'], ['camera', 'Spot foto', '#ffffff'], ['food', 'Makanan', '#ff8a3d'], ['bed', 'Kamar', '#8fb8ff'], ['mosque', 'Musala', '#35c98f'], ['bag', 'Oleh-oleh', '#ff6f91'], ['phone', 'Ponsel', '#ffffff'], ['info', 'Info', '#5fe3ff'], ['mountain', 'Gunung', '#8bc48a'], ['wave', 'Air', '#4cc3ff'], ['sun', 'Matahari', '#ffc83d'], ['leaf', 'Daun', '#7ccf6b']] as const).map(([shape, name, fill]) => ({ name, look: { shape, width: 0.2, height: 0.2, fill, animIn: 'pop', shadow: true } as ShapeLook })),
  ] },
  { name: 'Ikon', items: [
    { name: 'Centang', look: { shape: 'check', width: 0.2, height: 0.2, fill: null, stroke: '#35c98f', strokeWidth: 0.035, ...DRAW } },
    { name: 'Silang', look: { shape: 'cross', width: 0.2, height: 0.2, fill: null, stroke: RED, strokeWidth: 0.035, ...DRAW } },
    { name: 'Lonceng', look: { shape: 'bell', width: 0.2, height: 0.21, fill: '#ffc83d', animIn: 'pop', loop: 'sway', loopTime: 0.6 } },
    { name: 'Jempol', look: { shape: 'thumb', width: 0.2, height: 0.2, fill: '#2d7ff9', animIn: 'swing' } },
    { name: 'Pin lokasi', look: { shape: 'pin', width: 0.15, height: 0.21, fill: RED, animIn: 'drop' } },
    { name: 'Tombol putar', look: { shape: 'play', width: 0.2, height: 0.2, fill: '#ffffff', animIn: 'pop' } },
  ] },
  { name: 'Motif Nusantara', items: ([['kawung', '#3b2314', '#d9a05b'], ['parang', '#1f2a44', '#d9b36c'], ['tumpal', '#6d1f2a', '#e3b661'], ['tenun', '#8c1c13', '#f2c57c'], ['songket', '#5c0f2b', '#e0b24a'], ['truntum', '#22303c', '#e0b98a'], ['megamendung', '#123c69', '#8fd0f0'], ['poleng', '#ffffff', '#161616']] as [Motif, string, string][]).map(([motif, fill, motifColor]) => ({
    name: MOTIF_LABELS[motif], look: { shape: 'rect', width: 0.6, height: 0.36, fill, motif, motifColor, motifSize: motif === 'megamendung' ? 0.14 : 0.09, animIn: 'wipe' },
  })) },
];
