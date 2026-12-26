/** Penyimpanan proyek & daftar media sebagai file JSON biasa. */
import { useFont } from './fonts.ts';
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { applyOps, createProject, newId, OpError, type OpInput } from '../../shared/ops.ts';
import { CANVAS_PRESETS, Project, type CanvasPreset, type Media } from '../../shared/project.ts';
import { mediaIds } from '../../shared/replace.ts';
import { emptySlots, isEmptySlot } from '../../shared/slot.ts';
import { projectDuration } from '../../shared/timeline.ts';
import { UserError } from './errors.ts';
import { publish } from './events.ts';
import { DIR, WORKSPACE, workspaceReady } from './paths.ts';

/** Tulis lewat file sementara lalu rename, supaya listrik mati di tengah jalan tidak merusak proyek. Tanpa `flush`, nama barunya bisa tercatat di disk lebih dulu daripada isinya, dan yang tersisa hanya deretan nol. */
export function writeJson(file: string, data: unknown): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1), { flush: true });
  // Antivirus, pencadangan, dan pengindeks Windows membuka file sebentar setelah berubah; selama itu file tidak bisa diganti.
  for (const until = Date.now() + 1500; ; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30)) {
    try { return renameSync(`${file}.tmp`, file); } catch (e) { if (Date.now() > until || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; }
  }
}

// ---------- media ----------
const media = new Map<string, Media>();
/** Alamat relatif bila file ada di dalam tempat penyimpanan; selain itu null. */
export function insideWorkspace(path: string): string | null {
  const r = relative(WORKSPACE, path);
  return !r || r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r) ? null : r;
}
/** File di dalam tempat penyimpanan dicatat relatif, supaya foldernya bisa dipindah ke drive lain. */
export const writeMedia = () => writeJson(join(WORKSPACE, 'media.json'), [...media.values()].map(({ missing: _gone, ...m }) => ({ ...m, path: insideWorkspace(m.path)?.replaceAll('\\', '/') ?? m.path })));

export const listMedia = () => [...media.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
export const findMedia = (id: string) => media.get(id);
export function getMedia(id: string): Media {
  const m = media.get(id);
  if (!m) throw new UserError(`Media "${id}" tidak ditemukan`, 404);
  return m;
}
export function saveMedia(m: Media, persist = true): Media {
  media.set(m.id, m);
  if (persist) writeMedia();
  publish('media', m);
  return m;
}
/** Bagian lain yang memakai media: mengembalikan nama pemakainya. */
export const mediaUsers: ((id: string) => string[])[] = [];
export function removeMedia(id: string): void {
  getMedia(id);
  const used = listProjects().filter((p) => mediaIds(p).includes(id));
  if (used.length) throw new UserError(`Media masih dipakai di proyek: ${used.map((p) => p.name).join(', ')}`, 409);
  const other = mediaUsers.flatMap((f) => f(id));
  if (other.length) throw new UserError(`Media masih dipakai di ${other.join(', ')}`, 409);
  media.delete(id);
  writeMedia();
  publish('media-removed', { id });
}

// ---------- proyek ----------
interface Entry { project: Project; undo: Project[]; redo: Project[] }
const UNDO_LIMIT = 200;
const projects = new Map<string, Entry>();
/** Proyek yang sebagian isinya rusak tetap dibuka tanpa bagian itu, supaya satu potongan kecil tidak membuat seluruh proyek hilang dari daftar. */
export function readProject(raw: unknown): { project: Project; lost: string[] } {
  const data = structuredClone(raw) as Record<string, unknown>, lost: string[] = [];
  for (let tries = 0; ; tries++) {
    const r = Project.safeParse(data);
    if (r.success) return { project: r.data, lost };
    const drop = new Map<unknown[], Set<number>>();
    for (const { path, message } of r.error.issues) {
      // Item terluar di dalam daftar: clips.3, captions.items.7, dan seterusnya.
      let at: unknown = data;
      const i = path.findIndex((key) => { if (typeof key === 'number') return true; at = (at as Record<PropertyKey, unknown> | undefined)?.[key]; return false; });
      if (i < 0 || !Array.isArray(at)) throw r.error;
      const list = drop.get(at) ?? new Set();
      if (!list.has(path[i] as number)) lost.push(`${path.join('.')}: ${message}`);
      drop.set(at, list.add(path[i] as number));
    }
    if (tries > 20) throw r.error;
    for (const [list, gone] of drop) for (const i of [...gone].sort((a, b) => b - a)) list.splice(i, 1);
  }
}
/** Daftar rekaman. Setiap kali terbaca utuh dibuat cadangannya, karena tanpa daftar ini aplikasi tidak bisa dibuka walaupun semua proyeknya baik-baik saja. */
function readMediaList(): Media[] {
  const file = join(WORKSPACE, 'media.json'), spare = `${file}.cadangan`;
  if (!existsSync(file)) return [];
  const parse = (text: string): Media[] | null => { try { const list = JSON.parse(text) as Media[]; return Array.isArray(list) ? list : null; } catch { return null; } };
  const list = parse(readFileSync(file, 'utf8')), saved = list ? null : existsSync(spare) ? parse(readFileSync(spare, 'utf8')) : null;
  if (!list && !saved) throw new UserError(`Daftar rekaman ${file} rusak dan belum ada cadangannya. Proyek dan rekamanmu tidak diubah. Kembalikan file itu dari cadangan komputermu, lalu buka lagi aplikasinya.`, 500);
  if (list) try { copyFileSync(file, spare); } catch (e) { console.error('Cadangan daftar rekaman tidak bisa dibuat:', (e as Error).message); }
  else {
    copyFileSync(file, `${file}.rusak`);
    copyFileSync(spare, file);
    console.error(`Daftar rekaman rusak, jadi dipakai cadangannya dari saat aplikasi terakhir dibuka. Yang rusak disimpan di ${file}.rusak`);
  }
  return (list ?? saved)!;
}
/** Baca semua data dari tempat penyimpanan yang sedang dipakai. */
export function loadStore(): void {
  const list = readMediaList();
  media.clear();
  projects.clear();
  for (const { missing: _gone, ...m } of list) media.set(m.id, { ...m, path: resolve(WORKSPACE, m.path) });
  for (const f of readdirSync(DIR.projects)) {
    if (!f.endsWith('.json')) continue;
    try {
      const { project, lost } = readProject(JSON.parse(readFileSync(join(DIR.projects, f), 'utf8')));
      if (lost.length) {
        // Isi aslinya disimpan di sebelahnya sebelum tertimpa oleh perubahan berikutnya.
        const spare = join(DIR.projects, `${f}.asli`);
        if (!existsSync(spare)) copyFileSync(join(DIR.projects, f), spare);
        console.error(`Proyek "${project.name}" dibuka tanpa ${lost.length} bagian yang rusak. Aslinya ada di ${spare}:\n  ${lost.join('\n  ')}`);
      }
      projects.set(project.id, { project, undo: [], redo: [] });
    } catch (e) {
      console.error(`Proyek ${f} dilewati karena rusak:`, (e as Error).message);
    }
  }
}
if (workspaceReady()) loadStore();
const entry = (id: string) => { const e = projects.get(id); if (!e) throw new UserError(`Proyek "${id}" tidak ditemukan`, 404); return e; };
const view = (e: Entry) => ({ project: e.project, canUndo: e.undo.length > 0, canRedo: e.redo.length > 0 });
export type ProjectView = ReturnType<typeof view>;

const listProjects = () => [...projects.values()].map((e) => e.project);
export const projectSummaries = () => listProjects().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((p) => ({
  id: p.id, name: p.name, updatedAt: p.updatedAt, duration: projectDuration(p), clips: p.clips.length,
  width: p.canvas.width, height: p.canvas.height, coverMediaId: p.clips.find((c) => !isEmptySlot(c))?.mediaId ?? null, empty: emptySlots(p).length,
}));
export const getProject = (id: string) => view(entry(id));
export const findProject = (id: string) => projects.get(id)?.project;

/** Dipanggil setiap proyek berubah, mis. untuk menyiapkan data yang dibutuhkan pengaturan barunya. `before` = isinya tepat sebelum perubahan ini. */
export const onProjectChange: ((p: Project, before: Project) => void)[] = [];
function commit(e: Entry, next: Project, origin?: string, history: Omit<Entry, 'project'> = e): ProjectView {
  const before = e.project, project: Project = { ...next, rev: before.rev + 1, updatedAt: new Date().toISOString() };
  // Ditulis dulu: bila gagal (disk penuh, file terkunci), isi di memori dan riwayat undo tetap sama dengan yang tersimpan.
  writeJson(join(DIR.projects, `${project.id}.json`), project);
  Object.assign(e, { project, undo: history.undo, redo: history.redo });
  projects.set(project.id, e);
  const v = view(e);
  publish('project', { ...v, origin: origin ?? null });
  publish('projects', projectSummaries());
  for (const fn of onProjectChange) fn(e.project, before);
  return v;
}
export function addProject(name: string, preset?: string): ProjectView {
  if (preset && !(preset in CANVAS_PRESETS)) throw new UserError(`preset tidak dikenal. Pilihan: ${Object.keys(CANVAS_PRESETS).join(', ')}`);
  const size = CANVAS_PRESETS[(preset ?? 'landscape-1080') as CanvasPreset];
  const e: Entry = { project: createProject(name, { width: size.width, height: size.height }), undo: [], redo: [] };
  return commit(e, e.project);
}
/** Tambahkan isi proyek yang sudah jadi sebagai proyek baru dengan id sendiri. */
export function insertProject(src: Project, name: string): ProjectView {
  const e: Entry = { project: { ...structuredClone(src), id: newId('prj'), name: name.slice(0, 200), rev: 0, createdAt: new Date().toISOString() }, undo: [], redo: [] };
  return commit(e, e.project);
}
export const duplicateProject = (id: string): ProjectView => { const src = entry(id).project; return insertProject(src, `${src.name} (salinan)`); };
/** Memasukkan proyek utuh dari luar daftar (mis. contoh buatan pemakai) sebagai proyek baru. */
export const adoptProject = (p: Project): ProjectView => insertProject(p, p.name);
const stepped = (e: Entry): Omit<Entry, 'project'> => ({ undo: [...e.undo, e.project].slice(-UNDO_LIMIT), redo: [] });
/** Ganti seluruh isi proyek dengan isi lain, sebagai satu langkah yang bisa diurungkan. */
export function replaceProject(id: string, content: Project, origin?: string): ProjectView {
  const e = entry(id), { name, createdAt } = e.project;
  return commit(e, { ...structuredClone(content), id, name, createdAt }, origin, stepped(e));
}
export function editProject(id: string, ops: OpInput[], origin?: string): ProjectView {
  const e = entry(id);
  for (const o of ops) {
    const look = (o.op === 'overlay.add' ? o.overlay : o.op === 'overlay.update' || o.op === 'captions.update' ? o.patch : {}) as { font?: unknown; accent?: { font?: unknown } | null };
    for (const font of [look.font, look.accent?.font]) if (typeof font === 'string' && !useFont(font)) throw new UserError(`Font "${font}" tidak ada di komputer ini. Lihat daftarnya di GET /api/fonts.`);
  }
  let next: Project;
  try { next = applyOps(e.project, ops, findMedia); } catch (err) {
    if (err instanceof OpError || (err as Error).name === 'ZodError') throw new UserError((err as Error).message);
    throw err;
  }
  // Yang tersimpan harus selalu bisa dibuka lagi.
  const sound = Project.safeParse(next);
  if (!sound.success) throw new UserError(`Perubahan ini dibatalkan karena hasilnya tidak bisa disimpan (${sound.error.issues[0]!.path.join('.')}: ${sound.error.issues[0]!.message}).`);
  return commit(e, next, origin, stepped(e));
}
export function stepHistory(id: string, dir: 'undo' | 'redo', origin?: string): ProjectView {
  const e = entry(id), back = dir === 'undo', target = e[dir].at(-1);
  if (!target) throw new UserError(back ? 'Tidak ada yang bisa di-undo' : 'Tidak ada yang bisa di-redo', 409);
  return commit(e, target, origin, back ? { undo: e.undo.slice(0, -1), redo: [...e.redo, e.project] } : { undo: [...e.undo, e.project], redo: e.redo.slice(0, -1) });
}
export function trashProject(id: string): void {
  entry(id);
  renameSync(join(DIR.projects, `${id}.json`), join(DIR.trash, `${id}-${Date.now()}.json`));
  projects.delete(id);
  publish('projects', projectSummaries());
}
