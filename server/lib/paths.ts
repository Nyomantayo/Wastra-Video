import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statfsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Semua yang ditulis aplikasi berada di sini. */
export const WORKSPACE = process.env.EDITOR_WORKSPACE ? resolve(process.env.EDITOR_WORKSPACE) : join(ROOT, 'workspace');
export const DIR = {
  uploads: join(WORKSPACE, 'uploads'),
  inbox: join(WORKSPACE, 'inbox'),
  samples: join(ROOT, 'sc_video'),
  media: join(WORKSPACE, 'media'),
  projects: join(WORKSPACE, 'projects'),
  trash: join(WORKSPACE, 'trash'),
  exports: join(WORKSPACE, 'exports'),
  render: join(WORKSPACE, 'render-cache'),
  /** font tambahan milik pengguna */
  myFonts: join(WORKSPACE, 'fonts'),
  /** file LUT (.cube) milik pengguna */
  luts: join(WORKSPACE, 'luts'),
  fonts: join(ROOT, 'assets', 'fonts'),
  web: join(ROOT, 'web', 'dist'),
};
for (const [k, d] of Object.entries(DIR)) if (!['samples', 'fonts', 'web'].includes(k)) mkdirSync(d, { recursive: true });

export const freeBytes = () => { const s = statfsSync(WORKSPACE); return s.bavail * s.bsize; };
/** Sisa disk yang selalu dijaga; pekerjaan yang akan melewatinya ditolak dengan pesan jelas. */
export const DISK_RESERVE = 5e9;

/** Sidik jari kode yang menentukan tampilan hasil render; bila berubah, cache lama otomatis tidak dipakai. */
export const RENDER_VERSION = createHash('sha1').update(
  ['server/kernel/reframe.cl', 'server/kernel/compose.cl', 'server/kernel/effects.cl', 'server/lib/luts.ts', 'shared/color.ts', 'server/lib/graph.ts', 'server/lib/params.ts', 'server/lib/raster.ts', 'shared/text.ts', 'shared/camera.ts', 'shared/timeline.ts', 'shared/layers.ts'].map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\0'),
).digest('hex').slice(0, 10);
