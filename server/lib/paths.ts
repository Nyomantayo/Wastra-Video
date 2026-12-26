import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;

// ---------- paket siap pakai ----------
/**
 * Paket siap pakai (scripts/make-package.ts) berisi kode di <folder>/app/<versi>/, ditandai paket.json. Folder kode diganti utuh
 * saat memperbarui versi, jadi tidak ada data yang boleh disimpan di dalamnya: proyek di folder Video milik pemakai, pilihan aplikasi
 * di AppData, alat unduhan di <folder>/tools.
 */
export const PACKAGED = existsSync(join(ROOT, 'paket.json'));
/** Folder yang terlihat oleh pemakai sebagai aplikasinya. */
export const APP_DIR = PACKAGED ? resolve(ROOT, '../..') : ROOT;
/** Tes dan server tambahan (EDITOR_WORKSPACE) tidak menyentuh pilihan yang asli. */
export const STATE_DIR = process.env.WASTRA_STATE ? resolve(process.env.WASTRA_STATE) : process.env.EDITOR_WORKSPACE ? resolve(process.env.EDITOR_WORKSPACE)
  : PACKAGED ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Wastra Video') : join(ROOT, '.cache');
export interface Prefs { /** cari versi baru di GitHub, paling banyak sekali sehari */ updates?: boolean; checkedAt?: number; latest?: { version: string; url: string } | null; /** folder alat yang terakhir dipakai */ tools?: string }
const PREFS = join(STATE_DIR, 'pilihan.json');
export function readPrefs(): Prefs { try { return JSON.parse(readFileSync(PREFS, 'utf8')) as Prefs; } catch { return {}; } }
export function writePrefs(patch: Prefs): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(`${PREFS}.tmp`, JSON.stringify({ ...readPrefs(), ...patch }));
  renameSync(`${PREFS}.tmp`, PREFS);
}

/** Versi baru yang diekstrak ke folder lain memakai alat dari folder lama, supaya unduhan besar tidak diulang. */
function packagedTools(): string {
  const own = join(APP_DIR, 'tools'), before = readPrefs().tools;
  return !existsSync(join(own, 'ffmpeg')) && before && existsSync(join(before, 'ffmpeg')) ? before : own;
}
/** Tempat model, suara AI, dan Python yang diunduh. Bisa dipakai bersama oleh beberapa salinan kode lewat WASTRA_TOOLS. */
export const TOOLS = process.env.WASTRA_TOOLS ? resolve(process.env.WASTRA_TOOLS) : PACKAGED ? packagedTools() : ROOT;
/** Program yang dipasang dari dalam aplikasi: FFmpeg, Python, dan pengolah gambar untuk komputer tanpa kartu grafis. */
export const PROGRAMS = PACKAGED ? TOOLS : join(TOOLS, 'tools');

// ---------- tempat penyimpanan ----------
/** Huruf drive dibuat besar hanya di sini, untuk ditampilkan. ROOT dibiarkan apa adanya: Node menganggap c:/ dan C:/ dua modul berbeda. */
export const DEFAULT_WORKSPACE = (PACKAGED ? join(homedir(), 'Videos', 'Wastra Video') : join(ROOT, 'workspace')).replace(/^[a-z]:/, (d) => d.toUpperCase());
/** Lokasi dari variabel lingkungan (tes, server tambahan) tidak bisa diganti lewat aplikasi. */
export const LOCKED = !!process.env.EDITOR_WORKSPACE;
/** WASTRA_SETTINGS hanya dipakai tes, supaya tidak menyentuh pengaturan yang asli. */
const SETTINGS = process.env.WASTRA_SETTINGS ? resolve(process.env.WASTRA_SETTINGS) : join(PACKAGED ? STATE_DIR : ROOT, 'storage.json');
/** Salinan yang ditinggalkan setelah pindah. files = [alamat relatif, ukuran, waktu ubah] saat isinya dicocokkan. */
export interface OldCopy { path: string; to: string; bytes: number; files: [string, number, number][] }
export interface Settings { path?: string; old?: OldCopy[] }
export function readSettings(): Settings {
  if (LOCKED || !existsSync(SETTINGS)) return {};
  try { return JSON.parse(readFileSync(SETTINGS, 'utf8').replace(/^\uFEFF/, '')) as Settings; } catch {
    // Diam-diam kembali ke folder bawaan akan terlihat seperti semua proyek hilang.
    throw new Error(`Pengaturan tempat penyimpanan rusak: ${SETTINGS}. Perbaiki isinya, atau hapus file itu untuk kembali ke ${DEFAULT_WORKSPACE}.`);
  }
}
export function writeSettings(s: Settings): void {
  mkdirSync(dirname(SETTINGS), { recursive: true });
  writeFileSync(`${SETTINGS}.tmp`, JSON.stringify(s));
  renameSync(`${SETTINGS}.tmp`, SETTINGS);
}

const INSIDE = {
  uploads: 'uploads', inbox: 'inbox', media: 'media', projects: 'projects', trash: 'trash', exports: 'exports', render: 'render-cache',
  /** riwayat proyek: satu folder per proyek */
  versions: 'versions',
  /** font tambahan milik pengguna */
  myFonts: 'fonts',
  /** file LUT (.cube) milik pengguna */
  luts: 'luts',
  /** template judul buatan pengguna */
  templates: 'templates',
  /** contoh proyek buatan pengguna */
  kits: 'project-examples',
  /** gaya warna yang disimpan pengguna */
  styles: 'styles',
  /** tur virtual */
  tours: 'tours',
} as const;
/** Semua yang ditulis aplikasi berada di sini. Bisa berubah saat aplikasi berjalan, jadi jangan disalin ke konstanta. */
export let WORKSPACE = '';
export const DIR = { samples: join(ROOT, 'sc_video'), fonts: join(ROOT, 'assets', 'fonts'), web: join(ROOT, 'web', 'dist') } as Record<keyof typeof INSIDE | 'samples' | 'fonts' | 'web', string>;
export function setWorkspace(path: string): void {
  WORKSPACE = path;
  for (const [k, name] of Object.entries(INSIDE)) DIR[k as keyof typeof INSIDE] = join(path, name);
}
export function makeFolders(): void {
  for (const name of Object.values(INSIDE)) mkdirSync(join(WORKSPACE, name), { recursive: true });
  mkdirSync(join(DIR.render, 'img'), { recursive: true });
}
/** Buatan ekspor di folder render: potongan video, campuran suara, daftar sambungan, catatan dua lintasan, palet GIF, contoh perkiraan, dan folder kerja paket atau media turunan. */
export const RENDER_LEFTOVER = /^([0-9a-f]{24}\.(mp4|mov)(\.part\.(mp4|mov))?|prj_[a-z0-9]+\.[\w.-]+|[0-9a-f]{40}\.contoh[\w.-]*|turunan-\d+)$/;
/** Isi render-cache/img: gambar pembantu, bahan sampul, dan foto tur. Dibuat ulang saat dibutuhkan. */
export const RENDER_HELPER = /^(?:sampul-(?:kecil-)?|tur-)?[0-9a-f]{20}(?:-\d+)?(?:\.part)?\.(png|txt|cube|lut|jpg|json|webp)(\.tmp)?$/;
/** false = drive-nya sedang tidak tersambung, atau foldernya dipindah/dihapus. */
export const workspaceReady = () => existsSync(WORKSPACE);

setWorkspace(process.env.EDITOR_WORKSPACE ? resolve(process.env.EDITOR_WORKSPACE) : readSettings().path ?? DEFAULT_WORKSPACE);
// Folder pilihan pengguna yang tidak ditemukan tidak dibuat ulang: itu akan terlihat seperti semua proyek hilang.
if (LOCKED || WORKSPACE === DEFAULT_WORKSPACE || workspaceReady()) makeFolders();

export const freeBytes = () => { const s = statfsSync(WORKSPACE); return s.bavail * s.bsize; };
/** Sisa disk yang selalu dijaga; pekerjaan yang akan melewatinya ditolak dengan pesan jelas. */
export const DISK_RESERVE = 5e9;

/** Sidik jari kode yang menentukan tampilan hasil render; bila berubah, cache lama otomatis tidak dipakai. */
export const RENDER_VERSION = createHash('sha1').update(
  ['server/kernel/reframe.cl', 'server/kernel/compose.cl', 'server/kernel/effects.cl', 'server/lib/luts.ts', 'server/lib/grading.ts', 'shared/color.ts', 'shared/log.ts', 'shared/mask.ts', 'server/lib/graph.ts', 'server/lib/params.ts', 'server/lib/raster.ts', 'server/lib/anim.ts', 'server/lib/calibrate.ts', 'shared/math.ts', 'shared/text.ts', 'shared/letters.ts', 'shared/pen.ts', 'shared/shapes.ts', 'shared/icons.ts', 'shared/qr.ts', 'shared/motif.ts', 'shared/sheet.ts', 'shared/camera.ts', 'shared/timeline.ts', 'shared/layers.ts', 'shared/matte.ts', 'shared/steady.ts', 'shared/warp.ts', 'shared/tracks.ts', 'shared/shadow.ts', 'shared/anim.ts', 'shared/route.ts', 'shared/route-map.ts'].map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\0'),
).digest('hex').slice(0, 10);
