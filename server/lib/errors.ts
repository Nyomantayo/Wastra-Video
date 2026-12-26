import { basename } from 'node:path';

/** Galat yang pesannya aman dan berguna untuk ditampilkan ke pengguna/agent. */
export class UserError extends Error {
  status: number;
  /** fitur pilihan yang perlu dipasang dulu (id di server/lib/extras.ts); antarmuka menawarkan tombol pasang */
  extra?: string;
  constructor(message: string, status = 400, extra?: string) { super(message); this.status = status; this.extra = extra; }
}
/** Kalimat untuk pemakai dari galat apa pun. Kode galat Windows dan catatan FFmpeg tidak memberi tahu apa yang harus dilakukan; aslinya tetap tercatat di log dan laporan masalah. */
export function plainError(e: unknown): string {
  const { code, path, message = String(e) } = (e ?? {}) as NodeJS.ErrnoException, file = path ? `File "${basename(String(path))}"` : 'Salah satu file';
  if (e instanceof UserError) return message;
  if (code === 'ENOSPC' || /no space left on device/i.test(message)) return 'Ruang disk habis di tengah jalan. Kosongkan sedikit ruang, lalu coba lagi.';
  if (code === 'ENOENT') return `${file} tidak ditemukan. Kalau letaknya di flashdisk atau drive luar, sambungkan lagi, lalu ulangi.`;
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') return `${file} sedang dipakai program lain atau tidak boleh diubah. Tutup program yang membukanya, tunggu sebentar, lalu ulangi.`;
  if (/CL_(OUT_OF|MEM_OBJECT_ALLOCATION)|cannot allocate memory|out of memory/i.test(message)) return 'Memori komputer atau kartu grafis tidak cukup. Tutup aplikasi lain yang berat, atau pilih ukuran hasil yang lebih kecil, lalu ulangi.';
  if (message.startsWith('FFmpeg gagal')) return `Video atau suaranya gagal diolah. Coba sekali lagi. Kalau tetap gagal, klik “Laporkan masalah” di “Komputer & fitur”. (${message.trim().split('\n').at(-1)!.slice(-160)})`;
  if (e instanceof TypeError || e instanceof RangeError || e instanceof SyntaxError) return `Ada yang tidak beres di aplikasi. Ulangi sekali lagi. Kalau tetap begitu, klik “Laporkan masalah” di “Komputer & fitur”. (${message.slice(0, 160)})`;
  return message;
}
export const installHint = (what: string) => `${what} belum dipasang. Buka “Komputer & fitur” di halaman depan aplikasi, lalu klik Pasang (cukup sekali).`;
