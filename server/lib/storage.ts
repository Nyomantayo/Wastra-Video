/**
 * Mengganti tempat penyimpanan: periksa folder tujuan, salin sambil dicocokkan isinya, lalu pindah ke sana.
 * Salinan lama tidak pernah dihapus otomatis; pengguna yang menekan tombolnya.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, rmdirSync, statfsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { lstat, readdir, statfs, utimes } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { UserError } from './errors.ts';
import { publish } from './events.ts';
import { rescanFonts } from './fonts.ts';
import { listJobs, working } from './jobs.ts';
import { APP_DIR, DEFAULT_WORKSPACE, DISK_RESERVE, LOCKED, makeFolders, readSettings, RENDER_LEFTOVER, setWorkspace, WORKSPACE, workspaceReady, writeSettings, type OldCopy } from './paths.ts';
import { listMedia, loadStore, projectSummaries, writeMedia } from './store.ts';

const FOLDER = 'Wastra Video', CACHE = 'render-cache';
/** Ada selama penyalinan; folder dengan tanda ini boleh dilanjutkan bila komputer mati di tengah jalan. */
const UNFINISHED = '.wastra-belum-selesai';
const lower = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const samePath = (a: string, b: string) => lower(resolve(a)) === lower(resolve(b));
const within = (child: string, parent: string) => lower(resolve(child)).startsWith(lower(resolve(parent)).replace(/[\\/]$/, '') + sep);
const gb = (n: number) => `${(n / 1e9).toFixed(1).replace('.', ',')} GB`;

export interface Moving { to: string; stage: 'copy' | 'activate'; done: number; total: number }
let moving: Moving | null = null, stopper: AbortController | null = null, failed: string | null = null, loaded = workspaceReady(), writes = 0;

// ---------- penjaga ----------
const ALWAYS = /^\/api\/(storage(\/|$)|events$|health$)/;
/** Dipanggil sebelum setiap permintaan: data tidak boleh berubah saat disalin, dan tidak ada gunanya jalan tanpa foldernya. */
export function guardStorage(method: string | undefined, path: string): void {
  if (ALWAYS.test(path)) return;
  if (moving && method !== 'GET') throw new UserError('Data sedang dipindahkan ke tempat penyimpanan baru. Tunggu sampai selesai.', 409);
  if (!workspaceReady()) throw new UserError(`Tempat penyimpanan ${WORKSPACE} tidak ditemukan. Sambungkan lagi drive-nya, atau pilih folder lain di aplikasi.`, 503);
  if (!loaded) reload();
}
/** Menghitung permintaan yang sedang menulis (mis. unggahan), supaya pemindahan tidak dimulai di tengahnya. */
export async function countWrites<T>(method: string | undefined, path: string, work: () => T | Promise<T>): Promise<T> {
  if (method === 'GET' || ALWAYS.test(path)) return work();
  writes++;
  try { return await work(); } finally { writes--; }
}
function reload(): void {
  makeFolders();
  loadStore();
  rescanFonts();
  loaded = true;
}

// ---------- memeriksa folder ----------
interface Item { rel: string; size: number; mtime: number }
async function walk(root: string, rel = ''): Promise<Item[]> {
  const out: Item[] = [];
  for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
    const r = rel ? join(rel, e.name) : e.name;
    if (r === CACHE || r === UNFINISHED) continue;
    if (e.isDirectory()) out.push(...await walk(root, r));
    else if (e.isFile()) { const s = await lstat(join(root, r)); out.push({ rel: r, size: s.size, mtime: s.mtimeMs }); }
    else throw new UserError(`Di tempat penyimpanan ada pintasan folder yang tidak bisa disalin: ${join(root, r)}. Pindahkan dulu pintasan itu.`);
  }
  return out;
}
const total = (list: Item[]) => list.reduce((n, f) => n + f.size, 0);
const room = (path: string): number => {
  let at = resolve(path);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  const s = statfsSync(at);
  return s.bavail * s.bsize;
};

export interface Target { path: string; state: 'empty' | 'existing' | 'same'; freeBytes: number; needBytes: number; projects: number }
/** Folder pilihan pengguna diterjemahkan menjadi folder yang benar-benar dipakai. Tidak menulis apa pun. */
export async function inspect(input: unknown): Promise<Target> {
  if (LOCKED) throw new UserError('Tempat penyimpanan server ini diatur lewat EDITOR_WORKSPACE, jadi tidak bisa diganti dari sini.', 409);
  let text = String(input ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
  if (/^[a-z]:$/i.test(text)) text += '\\';
  if (!text || !isAbsolute(text) || (process.platform === 'win32' && !/^([a-z]:[\\/]|\\\\)/i.test(text))) throw new UserError('Tulis alamat folder yang lengkap, misalnya D:\\Wastra Video.');
  let path = resolve(text);
  const root = parse(path).root;
  if (!existsSync(root)) throw new UserError(`Drive ${root} tidak ditemukan. Pastikan drive-nya sudah tersambung.`, 404);
  // Langsung di akar drive akan bercampur dengan folder lain.
  if (path === root) path = join(root, FOLDER);
  for (;;) {
    if (samePath(path, WORKSPACE) && workspaceReady()) return { path, state: 'same', freeBytes: room(path), needBytes: 0, projects: 0 };
    if (within(path, WORKSPACE) || (within(path, APP_DIR) && !samePath(path, DEFAULT_WORKSPACE)) || samePath(path, APP_DIR)) throw new UserError('Folder itu bagian dari aplikasi. Pilih folder lain di luarnya.');
    if (!existsSync(path)) break;
    if (!statSync(path).isDirectory()) throw new UserError(`${path} adalah file, bukan folder.`);
    const names = readdirSync(path).filter((n) => !/^(desktop\.ini|thumbs\.db|\$recycle\.bin|system volume information)$/i.test(n));
    if (!names.length || names.includes(UNFINISHED)) break;
    if (names.includes('projects') && (names.includes('media.json') || names.includes('uploads'))) {
      if (workspaceReady() && (readSettings().old ?? []).some((o) => samePath(o.path, path))) throw new UserError('Di folder itu masih ada salinan lama. Hapus dulu salinannya lewat tombol “Hapus salinan lama”, baru data sekarang bisa dipindah ke sana.', 409);
      return { path, state: 'existing', freeBytes: room(path), needBytes: 0, projects: readdirSync(join(path, 'projects')).filter((f) => f.endsWith('.json')).length };
    }
    // Sisa folder kosong dari pemakaian sebelumnya tidak masalah.
    if ((await walk(path).catch(() => [{}])).length === 0) break;
    if (basename(path).toLowerCase() === FOLDER.toLowerCase()) throw new UserError(`Folder ${path} sudah berisi file lain. Pilih folder yang kosong.`, 409);
    path = join(path, FOLDER);
  }
  return { path, state: 'empty', freeBytes: room(path), needBytes: workspaceReady() ? total(await walk(WORKSPACE)) : 0, projects: 0 };
}

// ---------- memindahkan ----------
async function sha1(file: string, signal: AbortSignal, tick: (n: number) => void): Promise<string> {
  const h = createHash('sha1');
  for await (const c of createReadStream(file, { highWaterMark: 1 << 20, signal })) { h.update(c as Buffer); tick((c as Buffer).length); }
  return h.digest('hex');
}
/** Salin satu file, lalu baca lagi hasilnya dari tujuan untuk memastikan isinya sama. */
async function copyFile(from: string, to: string, mtime: number, signal: AbortSignal, tick: (n: number) => void): Promise<void> {
  const h = createHash('sha1');
  await pipeline(createReadStream(from, { highWaterMark: 1 << 20 }), async function* (chunks: AsyncIterable<Buffer>) { for await (const c of chunks) { h.update(c); tick(c.length); yield c; } }, createWriteStream(to, { flush: true }), { signal });
  await utimes(to, mtime / 1000, mtime / 1000);
  if (await sha1(to, signal, tick) !== h.digest('hex')) throw new UserError(`Hasil salinan ${basename(to)} tidak sama dengan aslinya. Drive tujuan mungkin bermasalah.`, 500);
}

function assertIdle(): void {
  if (moving) throw new UserError('Pemindahan sebelumnya masih berjalan.', 409);
  if (working()) throw new UserError('Tunggu ekspor atau analisis selesai dulu.', 409);
  if (listMedia().some((m) => m.status === 'processing')) throw new UserError('Tunggu semua media selesai disiapkan dulu.', 409);
  if (writes) throw new UserError('Masih ada file yang sedang ditambahkan. Tunggu selesai, atau tutup jendela pilih file.', 409);
}
/** Pindah ke folder yang datanya sudah siap. Bila gagal dibaca, tetap di tempat semula. */
function activate(path: string, old: OldCopy[]): void {
  const before = WORKSPACE, settings = readSettings();
  writeSettings({ ...(samePath(path, DEFAULT_WORKSPACE) ? {} : { path }), old: old.filter((o) => !samePath(o.path, path)) });
  setWorkspace(path);
  try { reload(); } catch (e) {
    writeSettings(settings);
    setWorkspace(before);
    if (workspaceReady()) reload();
    throw e;
  }
  publish('projects', projectSummaries());
}

export async function startMove(input: unknown): Promise<void> {
  const t = await inspect(input);
  if (t.state === 'same') throw new UserError('Folder itu sudah menjadi tempat penyimpanan sekarang.');
  if (t.state === 'existing') throw new UserError('Folder itu sudah berisi data Wastra Video. Pakai data di sana, atau pilih folder kosong.', 409);
  if (!workspaceReady()) throw new UserError('Data yang sekarang tidak ditemukan, jadi tidak bisa dipindahkan.', 503);
  if (t.freeBytes - t.needBytes < DISK_RESERVE) throw new UserError(`Ruang di drive tujuan tidak cukup. Butuh ${gb(t.needBytes + DISK_RESERVE)} (termasuk cadangan ${gb(DISK_RESERVE)}), sisanya ${gb(t.freeBytes)}.`, 507);
  assertIdle();
  moving = { to: t.path, stage: 'copy', done: 0, total: t.needBytes * 2 };
  stopper = new AbortController();
  failed = null;
  const signal = stopper.signal;
  void move(t.path, signal).catch((e) => {
    if (signal.aborted) return;
    console.error('Pindah tempat penyimpanan gagal:', e);
    failed = `Data tidak jadi dipindah dan tetap aman di tempat semula. ${e instanceof UserError ? e.message : `(${(e as Error).message})`}`;
  }).finally(() => { moving = stopper = null; announce(); });
  announce();
}

async function move(to: string, signal: AbortSignal): Promise<void> {
  const from = WORKSPACE, files: string[] = [], folders: string[] = [];
  const folder = (d: string) => { if (existsSync(d)) return; folder(dirname(d)); mkdirSync(d); folders.push(d); };
  let last = 0;
  const tick = (n: number) => { moving!.done += n; if (Date.now() - last > 200) { last = Date.now(); announce(); } };
  try {
    writeMedia(); // alamat media di dalam folder ini dicatat relatif
    const list = await walk(from);
    moving!.total = total(list) * 2;
    folder(to);
    const mark = join(to, UNFINISHED);
    if (!existsSync(mark)) { writeFileSync(mark, ''); files.push(mark); }
    for (const f of list) {
      signal.throwIfAborted();
      const target = join(to, f.rel);
      folder(dirname(target));
      if (!existsSync(target)) files.push(target);
      await copyFile(join(from, f.rel), target, f.mtime, signal, tick);
    }
    signal.throwIfAborted();
    // Yang tersisa dari percobaan sebelumnya tetapi sudah tidak ada di sumber tidak boleh ikut terbaca.
    const wanted = new Set(list.map((f) => lower(f.rel)));
    const extra = (await walk(to)).filter((f) => !wanted.has(lower(f.rel)));
    if (extra.length) throw new UserError(`Di folder tujuan ada file yang bukan bagian dari salinan: ${extra[0]!.rel}. Kosongkan folder itu dulu.`, 409);
    moving!.stage = 'activate';
    unlinkSync(mark);
    activate(to, [...(readSettings().old ?? []), { path: from, to, bytes: total(list), files: list.map((f) => [f.rel, f.size, f.mtime]) }]);
    for (const j of listJobs()) if (j.output && existsSync(join(to, 'exports', j.output.file))) j.output.path = join(to, 'exports', j.output.file);
  } catch (e) {
    // Hanya file dan folder yang dibuat oleh percobaan ini.
    for (const f of files) try { unlinkSync(f); } catch { /* belum sempat dibuat */ }
    for (const d of folders.reverse()) try { rmdirSync(d); } catch { /* masih berisi */ }
    throw e;
  }
}
export const cancelMove = () => stopper?.abort();

/** Memakai folder yang sudah berisi data, atau mulai kosong saat tempat lama hilang. Tidak menyalin apa pun. */
export async function useExisting(input: unknown): Promise<void> {
  const t = await inspect(input);
  if (t.state === 'same') return;
  if (t.state === 'empty' && workspaceReady()) throw new UserError('Folder itu belum berisi data Wastra Video. Pilih pindahkan data.', 409);
  if (loaded && workspaceReady()) assertIdle();
  if (t.state === 'empty') mkdirSync(t.path, { recursive: true });
  failed = null;
  activate(t.path, readSettings().old ?? []);
  announce();
}

// ---------- salinan lama ----------
/** Hanya menghapus file yang sudah terbukti tersalin dan belum berubah sejak itu. kept = jumlah file lain yang dibiarkan. */
export function removeOld(path: unknown): { freed: number; kept: number } {
  if (moving) throw new UserError('Tunggu pemindahan selesai dulu.', 409);
  const s = readSettings(), old = s.old?.find((o) => typeof path === 'string' && samePath(o.path, path));
  if (!old) throw new UserError('Salinan lama itu tidak tercatat.', 404);
  if (samePath(old.path, WORKSPACE) || !existsSync(join(old.to, 'projects'))) throw new UserError(`Data di ${old.to} tidak ditemukan, jadi salinan lama tidak dihapus.`, 409);
  let freed = 0;
  const folders = new Set<string>();
  const drop = (rel: string, ok: (size: number, mtime: number) => boolean) => {
    const file = resolve(old.path, rel);
    if (!within(file, old.path)) return;
    for (let d = dirname(file); within(d, old.path); d = dirname(d)) folders.add(d);
    let st;
    try { st = lstatSync(file); } catch { return; }
    if (st.isFile() && ok(st.size, st.mtimeMs)) try { unlinkSync(file); freed += st.size; } catch { /* sedang dipakai program lain */ }
  };
  for (const [rel, size, mtime] of old.files) drop(rel, (a, b) => a === size && Math.abs(b - mtime) < 2);
  // Potongan render tidak ikut disalin karena bisa dibuat ulang.
  const cache = (sub: string, name: RegExp) => { const d = join(old.path, sub); if (existsSync(d)) { folders.add(d); for (const f of readdirSync(d)) if (name.test(f)) drop(join(sub, f), () => true); } };
  cache(join(CACHE, 'img'), /^(?:sampul-(?:kecil-)?|tur-)?[0-9a-f]{20}(?:-\d+)?\.(png|txt|cube|jpg|json|webp)(\.tmp)?$/);
  cache(CACHE, RENDER_LEFTOVER);
  for (const n of existsSync(old.path) ? readdirSync(old.path) : []) if (['uploads', 'inbox', 'media', 'projects', 'trash', 'exports', 'fonts', 'luts', 'styles', 'recordings', 'versions', 'templates', 'project-examples', 'tours'].includes(n)) folders.add(join(old.path, n));
  for (const d of [...folders].sort((a, b) => b.length - a.length)) try { rmdirSync(d); } catch { /* masih berisi file yang bukan bagian dari salinan */ }
  writeSettings({ ...s, old: s.old!.filter((o) => o !== old) });
  announce();
  return { freed, kept: existsSync(old.path) ? readdirSync(old.path, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).length : 0 };
}

// ---------- keadaan ----------
const brief = () => ({ path: WORKSPACE, missing: !workspaceReady(), moving, error: failed });
const announce = () => publish('storage', brief());

async function drives(): Promise<{ root: string; freeBytes: number; totalBytes: number; suggest: string }[]> {
  if (process.platform !== 'win32') return [];
  const found = await Promise.all([...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(async (l) => {
    const root = `${l}:\\`;
    try {
      // Drive jaringan yang terputus bisa menggantung lama.
      const s = await Promise.race([statfs(root), new Promise<null>((r) => setTimeout(r, 1500, null))]);
      return s && s.blocks > 0 ? { root, freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize, suggest: samePath(root, parse(DEFAULT_WORKSPACE).root) ? DEFAULT_WORKSPACE : join(root, FOLDER) } : null;
    } catch { return null; }
  }));
  return found.filter((d) => d !== null);
}
export async function storageStatus() {
  const ready = workspaceReady(), old = readSettings().old ?? [];
  return {
    ...brief(), defaultPath: DEFAULT_WORKSPACE, locked: LOCKED, usedBytes: ready ? total(await walk(WORKSPACE).catch(() => [])) : 0, freeBytes: ready ? room(WORKSPACE) : 0,
    drives: await drives(), old: old.map((o) => ({ path: o.path, bytes: o.bytes, exists: existsSync(o.path) })),
  };
}
