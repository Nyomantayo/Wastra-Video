/** Kode keluar 0 bila tampilan di web/dist sudah sesuai kode sekarang, 1 bila perlu dibuat (ulang). Dipakai start.bat. */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..'), built = join(process.argv[2] ?? join(root, 'web', 'dist'), 'index.html');
const newest = (path: string): number => {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  return s.isDirectory() ? Math.max(0, ...readdirSync(path).map((n) => newest(join(path, n)))) : s.mtimeMs;
};
const sources = ['web/src', 'web/public', 'web/index.html', 'web/vite.config.ts', 'web/tur.build.ts', 'shared', 'package-lock.json'].map((p) => newest(join(root, p)));
process.exit(existsSync(built) && statSync(built).mtimeMs >= Math.max(...sources) ? 0 : 1);
