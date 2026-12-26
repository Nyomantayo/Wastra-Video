/**
 * Isi halaman tur virtual seperti yang dibaca penampilnya. Terpisah dari shared/tour.ts supaya halaman hasil tidak ikut memuat pemeriksa skema.
 * Yang ada di sini keluar dari komputer pemakai: tidak boleh ada nama rekaman, jalur file, atau id dari aplikasi.
 */
import { wrapDeg } from './math.ts';

export interface PageSpot { kind: 'go' | 'info'; yaw: number; pitch: number; /** nomor tempat tujuan */ to?: number; label: string; text?: string; image?: { file: string; width: number; height: number } }
export interface PagePlace { name: string; text: string; look: { yaw: number; pitch: number; fov: number }; /** nomor foto; berkasnya foto/<nomor>-<lebar>.js */ photo: number; widths: number[]; spots: PageSpot[] }
export interface TourPage { lang: 'id' | 'en'; name: string; text: string; accent: string; start: number; places: PagePlace[] }

/** Tulisan pada halaman hasil. Tamu desa wisata sering datang dari luar negeri, jadi tombolnya bisa berbahasa Inggris. */
export const PAGE_TEXT = {
  id: {
    place: 'Tempat', info: 'Keterangan', about: 'Tentang tempat ini', loading: 'Memuat foto', drag: 'Geser untuk melihat sekeliling', all: 'Semua tempat', out: 'Perkecil', in: 'Perbesar', full: 'Layar penuh', close: 'Tutup', start: 'Mulai berkeliling', places: (n: number) => `${n} tempat`, of: (a: number, b: number) => `${a} dari ${b}`, go: (to: string) => `Pergi ke ${to}`,
    stage: (n: string) => `Foto 360 ${n}. Tombol panah untuk menoleh, tambah dan kurang untuk memperbesar, Tab untuk berpindah antartitik.`, failed: 'Foto tidak terbuka', missing: 'Foto tempat ini tidak bisa dibuka. Pastikan folder “foto” ikut disalin bersama halamannya.', retry: 'Coba lagi',
    summary: 'Tur virtual 360 derajat', script: 'Tur ini memerlukan JavaScript. Nyalakan JavaScript di browser, lalu muat ulang halamannya.',
  },
  en: {
    place: 'Place', info: 'Info', about: 'About this place', loading: 'Loading photo', drag: 'Drag to look around', all: 'All places', out: 'Zoom out', in: 'Zoom in', full: 'Full screen', close: 'Close', start: 'Start the tour', places: (n: number) => `${n} places`, of: (a: number, b: number) => `${a} of ${b}`, go: (to: string) => `Go to ${to}`,
    stage: (n: string) => `360 photo of ${n}. Arrow keys to look around, plus and minus to zoom, Tab to move between points.`, failed: 'Photo did not open', missing: 'This photo could not be opened. Make sure the “foto” folder was copied together with the page.', retry: 'Try again',
    summary: '360-degree virtual tour', script: 'This tour needs JavaScript. Turn on JavaScript in your browser, then reload the page.',
  },
} as const;

/** Arah pandang saat tiba: membelakangi titik kembali ke tempat asal, jadi rasanya terus berjalan ke depan. */
export function arriving(t: TourPage, from: number | null, to: number): PagePlace['look'] {
  const p = t.places[to]!, back = from === null ? undefined : p.spots.find((s) => s.kind === 'go' && s.to === from);
  return back ? { yaw: wrapDeg(back.yaw + 180), pitch: 0, fov: p.look.fov } : p.look;
}
/** Ketajaman yang dimuat sesudah gambar kecil: cukup untuk layarnya, dan tidak melebihi kemampuan kartu grafis. */
export function widthFor(widths: readonly number[], o: { /** piksel layar mendatar */ pixels: number; /** lebar pandangan mendatar, derajat */ fov: number; max: number; frugal: boolean }): number {
  const fits = widths.filter((w) => w <= o.max), need = (o.pixels * 360) / o.fov, main = fits.filter((w) => w <= 4096).at(-1) ?? fits[0] ?? widths[0]!;
  return o.frugal || need <= main * 1.15 ? main : fits.at(-1)!;
}
/** Teks hitam atau putih yang terbaca di atas warna itu. */
export const inkFor = (hex: string) => { const n = parseInt(hex.slice(1), 16), l = [16, 8, 0].reduce((s, b, i) => { const v = ((n >> b) & 255) / 255, x = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return s + x * [0.2126, 0.7152, 0.0722][i]!; }, 0); return l > 0.35 ? '#111111' : '#ffffff'; };
