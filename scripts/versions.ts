/** Nomor versi, dipakai peluncur, pembuat paket, dan pemberitahuan versi baru. Tanpa impor lain supaya peluncur cepat menyala. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** true bila a lebih baru daripada b. Akhiran seperti "-beta" dianggap lebih lama daripada versi jadinya. */
export function newer(a: string, b: string): boolean {
  const read = (v: string) => { const [n = '', pre] = v.replace(/^v/, '').split('-', 2); return [...n.split('.').map(Number), 0, 0].slice(0, 3).concat(pre ? 0 : 1); }, x = read(a), y = read(b);
  if (x.some(Number.isNaN)) return false;
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}
/** Versi menurut paket.json yang ditulis pembuat paket; null = bukan folder paket. */
export function packagedVersion(root: string): string | null {
  try { const p = JSON.parse(readFileSync(join(root, 'paket.json'), 'utf8')) as { app?: string; version?: string }; return p.app === 'wastra-video' && p.version ? p.version : null; } catch { return null; }
}
