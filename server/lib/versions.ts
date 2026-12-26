/**
 * Riwayat proyek: salinan isi proyek (tanpa rekamannya) yang disimpan otomatis selagi mengedit, dan versi yang diberi nama oleh pemakai.
 * Yang otomatis menjarang seiring waktu dan ada batas ukurannya, jadi tidak pernah perlu dibersihkan sendiri.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { newId } from '../../shared/ops.ts';
import type { Project } from '../../shared/project.ts';
import { layoutClips, projectDuration, sourceAt } from '../../shared/timeline.ts';
import { UserError } from './errors.ts';
import { DIR } from './paths.ts';
import { getMedia, getProject, insertProject, readProject, replaceProject, writeJson, type ProjectView } from './store.ts';

/** auto = otomatis; named = diberi nama, tidak pernah dibuang sendiri; before = dibuat tepat sebelum versi lama dikembalikan. */
export interface Version { id: string; at: string; kind: 'auto' | 'named' | 'before'; name?: string; rev: number; duration: number; clips: number; size: number; /** gambar kecil: letak pada rekaman, 0..1 */ shots: { mediaId: string; at: number }[] }
const EVERY = 5 * 60_000, HOUR = 3_600_000, DAY = 24 * HOUR, PER_PROJECT = 12e6, TOTAL = 250e6;

const folder = (id: string) => { if (!/^[\w-]+$/.test(id)) throw new UserError('Proyek tidak ditemukan', 404); return join(DIR.versions, id); };
const index = (id: string) => join(folder(id), 'daftar.json');
const file = (id: string, v: string) => join(folder(id), `${v}.json.gz`);
/** Terbaru di depan. */
export function listVersions(id: string): Version[] {
  let text: string;
  // Hanya "belum ada" yang berarti kosong. Bila daftarnya sedang terkunci lalu dianggap kosong, simpanan berikutnya menimpa daftar yang masih utuh.
  try { text = readFileSync(index(id), 'utf8'); } catch (e) { if (e instanceof UserError || (e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  try { return (JSON.parse(text) as Version[]).filter((v) => existsSync(file(id, v.id))); } catch { return recover(id); }
}
/** Daftar yang rusak (mis. listrik padam) disusun lagi dari isinya. Mana yang dulu bernama tidak diketahui lagi, jadi semuanya diperlakukan begitu supaya tidak ada yang dibuang sendiri. */
function recover(id: string): Version[] {
  return readdirSync(folder(id)).flatMap((f): Version[] => {
    const v = /^([\w-]+)\.json\.gz$/.exec(f)?.[1];
    if (v) try { const data = readFileSync(file(id, v)), p = readProject(JSON.parse(gunzipSync(data).toString('utf8'))).project; return [{ id: v, at: p.updatedAt, kind: 'named', name: 'Dipulihkan', rev: p.rev, duration: projectDuration(p), clips: p.clips.length, size: data.length, shots: shots(p) }]; } catch { /* isinya ikut rusak */ }
    return [];
  }).sort((a, b) => b.at.localeCompare(a.at));
}

/** Yang boleh dibuang: makin lama makin jarang. Yang tersisa tiap rentang adalah yang terbaru. */
export function stale(list: readonly Version[], now = Date.now(), limit = PER_PROJECT): string[] {
  const gone: string[] = [], seen = new Set<string>();
  let total = 0;
  for (const v of [...list].sort((a, b) => b.at.localeCompare(a.at))) {
    if (v.kind === 'named') continue;
    const t = Date.parse(v.at), age = now - t, slot = age < HOUR ? v.id : age < DAY ? `jam ${Math.floor(t / HOUR)}` : age < 30 * DAY ? `hari ${Math.floor(t / DAY)}` : age < 365 * DAY ? `bulan ${Math.floor(t / (30 * DAY))}` : null;
    // Pengaman sebelum pengembalian disimpan seminggu penuh, karena dibuat justru saat isinya akan ditinggalkan.
    if (v.kind === 'before' && age < 7 * DAY) { total += v.size; continue; }
    if (slot === null || seen.has(slot) || total + v.size > limit) { gone.push(v.id); continue; }
    seen.add(slot);
    total += v.size;
  }
  return gone;
}
function write(id: string, list: readonly Version[]): Version[] {
  const gone = new Set(stale(list)), left = list.filter((v) => !gone.has(v.id));
  writeJson(index(id), left);
  for (const v of gone) try { unlinkSync(file(id, v)); } catch { /* sudah tidak ada */ }
  return left;
}
const worth = (p: Project) => p.clips.length + p.overlays.length + p.audio.length + p.captions.items.length > 0;
/** Beberapa gambar yang mewakili isi proyek, dari klip-klip yang tersebar merata. */
function shots(p: Project): Version['shots'] {
  const list = layoutClips(p.clips), n = Math.min(4, list.length);
  return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]!.clip).flatMap((c) => {
    try { const m = getMedia(c.mediaId); return [{ mediaId: m.id, at: m.duration > 0 ? Math.max(0, Math.min(1, sourceAt(c, 0.5 * (c.out - c.in) / c.speed) / m.duration)) : 0 }]; } catch { return []; }
  });
}
export function saveVersion(p: Project, kind: Version['kind'], name?: string): Version {
  mkdirSync(folder(p.id), { recursive: true });
  // Dibaca sebelum filenya ditulis: daftar yang disusun ulang dari isi folder tidak boleh ikut memuat versi ini.
  const list = listVersions(p.id), data = gzipSync(JSON.stringify(p)), v: Version = { id: newId('ver'), at: kind === 'auto' ? p.updatedAt : new Date().toISOString(), kind, ...(name && { name }), rev: p.rev, duration: projectDuration(p), clips: p.clips.length, size: data.length, shots: shots(p) };
  writeFileSync(file(p.id, v.id), data, { flush: true });
  write(p.id, [v, ...list]);
  return v;
}
/** Kapan terakhir kali proyek ini disimpan otomatis; cukup diingat selama aplikasi berjalan. */
const last = new Map<string, { t: number; rev: number }>();
/** Dipanggil pada setiap perubahan; menyimpan isi sebelum perubahan bila simpanan terakhirnya sudah lama. */
export function track(before: Project, now = Date.now()): Version | null {
  if (!worth(before)) return null;
  // Proyek yang baru dibuat belum punya apa pun untuk dikembalikan.
  const seen = last.get(before.id) ?? { t: now - Date.parse(before.createdAt) < EVERY ? Date.parse(before.createdAt) : 0, rev: -1 };
  if (now - seen.t < EVERY || seen.rev === before.rev) return null;
  last.set(before.id, { t: now, rev: before.rev });
  return listVersions(before.id).some((v) => v.rev === before.rev) ? null : saveVersion(before, 'auto');
}
export function readVersion(id: string, v: string): Project {
  if (!listVersions(id).some((x) => x.id === v)) throw new UserError('Versi itu sudah tidak ada. Muat ulang daftarnya.', 404);
  return readProject(JSON.parse(gunzipSync(readFileSync(file(id, v))).toString('utf8'))).project;
}
export function nameVersion(id: string, v: string, name: string): Version[] {
  const list = listVersions(id);
  if (!list.some((x) => x.id === v)) throw new UserError('Versi itu sudah tidak ada. Muat ulang daftarnya.', 404);
  // Memberi nama berarti ingin menyimpannya, jadi tidak lagi ikut dibersihkan.
  return write(id, list.map((x) => (x.id === v ? { ...x, name, kind: 'named' } : x)));
}
export function dropVersion(id: string, v: string): Version[] {
  const all = listVersions(id), list = all.filter((x) => x.id !== v);
  // `v` bisa datang dari alamat permintaan: hanya nama yang tercatat di daftar yang boleh menjadi nama file.
  if (list.length === all.length) return all;
  writeJson(index(id), list);
  try { unlinkSync(file(id, v)); } catch { /* sudah tidak ada */ }
  return list;
}
const when = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** copy = jadi proyek baru. replace = isi sekarang disimpan dulu sebagai versi, lalu diganti; masih bisa diurungkan dengan Ctrl Z. */
export function restoreVersion(id: string, v: string, as: 'copy' | 'replace', origin?: string): ProjectView {
  const { project: now } = getProject(id), old = readVersion(id, v), info = listVersions(id).find((x) => x.id === v)!, label = info.name ?? when(info.at);
  if (as === 'copy') return insertProject(old, `${now.name} (${label})`);
  if (worth(now) && !listVersions(id).some((x) => x.rev === now.rev)) saveVersion(now, 'before', `Sebelum kembali ke ${label}`);
  return replaceProject(id, old, origin);
}

/** Saat aplikasi dibuka: buang yang sudah lama, dan jaga ukuran totalnya. */
export function tidyVersions(limit = TOTAL): void {
  if (!existsSync(DIR.versions)) return;
  const all = readdirSync(DIR.versions, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => { let list: Version[] = []; try { list = listVersions(d.name); } catch { /* dicoba lagi saat dibuka berikutnya */ } return (list.length ? write(d.name, list) : []).map((v) => ({ project: d.name, v })); });
  let total = all.reduce((n, x) => n + x.v.size, 0);
  for (const { project, v } of all.filter((x) => x.v.kind !== 'named').sort((a, b) => a.v.at.localeCompare(b.v.at))) { if (total <= limit) break; dropVersion(project, v.id); total -= v.size; }
}
