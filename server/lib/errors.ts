/** Galat yang pesannya aman dan berguna untuk ditampilkan ke pengguna/agent. */
export class UserError extends Error {
  status: number;
  /** fitur pilihan yang perlu dipasang dulu (id di server/lib/extras.ts); antarmuka menawarkan tombol pasang */
  extra?: string;
  constructor(message: string, status = 400, extra?: string) { super(message); this.status = status; this.extra = extra; }
}
export const installHint = (what: string) => `${what} belum dipasang. Buka “Komputer & fitur” di halaman depan aplikasi, lalu klik Pasang (cukup sekali).`;
