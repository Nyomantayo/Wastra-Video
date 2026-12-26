/** Rekaman yang dipindah, diganti nama, atau drive-nya dilepas: dikenali, dicari, lalu disambungkan lagi. File aslinya hanya dibaca. */
import { access, readdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { Media } from '../../shared/project.ts';
import { identify, importFile, SUPPORTED } from '../media.ts';
import { UserError } from './errors.ts';
import { getMedia, listMedia, saveMedia } from './store.ts';

const exists = (path: string) => access(path).then(() => true, () => false);
let checking: Promise<void> | null = null;
/** Tandai media yang file aslinya hilang, dan cabut tandanya begitu filenya kembali (mis. drive disambungkan lagi). */
export const checkFiles = (): Promise<void> => (checking ??= (async () => {
  await Promise.all(listMedia().map(async (m) => {
    const gone = !(await exists(m.path));
    if (gone === !!m.missing) return;
    if (gone) m.missing = true; else delete m.missing;
    saveMedia(m, false);
  }));
})().finally(() => { checking = null; }));

export type Verdict = 'same' | 'similar' | 'different';
export interface Match { id: string; name: string; path: string; verdict: Verdict; /** yang berbeda, untuk ditampilkan */ reasons: string[] }
const seconds = (v: number) => `${v.toFixed(1).replace('.', ',')} detik`;
/** Apakah file ini rekaman yang sama? `same` = tinggal disambung, `similar` = isinya setara tetapi filenya lain (mis. dikompres ulang), jadi preview dibuat lagi. */
export async function judge(m: Media, path: string): Promise<Match> {
  const base = { id: m.id, name: m.name, path }, { media: x } = await identify(path, basename(path), {}, true, `cek_${m.id}`), reasons: string[] = [];
  const flat = (k: Media['kind']) => (k === 'image' || k === 'audio' ? k : 'video');
  if (flat(x.kind) !== flat(m.kind) || (x.is360 !== m.is360 && (x.size !== m.size || m.kind !== 'image'))) reasons.push(`jenisnya ${x.is360 ? 'rekaman 360' : x.kind === 'image' ? 'foto' : x.kind === 'audio' ? 'suara' : 'video biasa'}`);
  if (m.kind !== 'audio' && (x.width !== m.width || x.height !== m.height)) reasons.push(`ukuran gambarnya ${x.width}×${x.height}, yang lama ${m.width}×${m.height}`);
  if (Math.abs(x.duration - m.duration) > Math.max(0.06, 1.5 / (m.fps || 30))) reasons.push(`panjangnya ${seconds(x.duration)}, yang lama ${seconds(m.duration)}`);
  if (m.hasAudio && !x.hasAudio) reasons.push('tidak ada suaranya');
  // Dua foto berbeda bisa berukuran gambar sama; namanya harus cocok juga.
  if (!reasons.length && x.size !== m.size && m.kind === 'image' && basename(path).toLowerCase() !== basename(m.path).toLowerCase()) reasons.push('ini foto lain');
  return { ...base, reasons, verdict: reasons.length ? 'different' : x.size === m.size ? 'same' : 'similar' };
}

interface Found { path: string; size: number }
const SKIP = /^(node_modules|\$recycle\.bin|system volume information|windows|appdata|\..*)$/i;
/** File media di dalam folder, termasuk subfoldernya. Dibatasi supaya memilih satu drive penuh tidak membuat aplikasi macet. */
export async function scan(root: string, o: { depth?: number; max?: number; ms?: number } = {}): Promise<Found[]> {
  const out: Found[] = [], stop = Date.now() + (o.ms ?? 20_000);
  let level = [root];
  for (let depth = o.depth ?? 6; level.length && depth >= 0; depth--) {
    const next: string[] = [];
    for (const dir of level) {
      if (out.length >= (o.max ?? 20_000) || Date.now() > stop) return out;
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const path = join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP.test(e.name)) next.push(path); } else if (e.isFile() && SUPPORTED.includes(extname(e.name).toLowerCase())) { const s = await stat(path).catch(() => null); if (s) out.push({ path, size: s.size }); }
      }
    }
    level = next;
  }
  return out;
}
/** Pasangkan media yang hilang dengan isi folder: ukuran yang sama persis lebih dulu, lalu nama yang sama. */
export async function matchAll(lost: readonly Media[], files: readonly Found[]): Promise<Match[]> {
  const out: Match[] = [], taken = new Set<string>(), named = (f: Found, m: Media) => basename(f.path).toLowerCase() === basename(m.path).toLowerCase();
  for (const m of lost) {
    const near = files.filter((f) => !taken.has(f.path) && extname(f.path).toLowerCase() === extname(m.path).toLowerCase() && (f.size === m.size || named(f, m)));
    near.sort((a, b) => Number(b.size === m.size) - Number(a.size === m.size) || Number(named(b, m)) - Number(named(a, m)));
    for (const f of near.slice(0, 4)) {
      const hit = await judge(m, f.path).catch(() => null);
      if (!hit || hit.verdict === 'different') continue;
      taken.add(f.path);
      out.push(hit);
      break;
    }
  }
  return out;
}

export interface Located { path: string; /** yang cocok, termasuk media hilang lain yang ada di folder yang sama */ matches: Match[]; /** file yang dipilih ternyata rekaman lain */ different: Match | null; /** media hilang yang belum ketemu */ left: string[] }
/** Cari media yang hilang di `path` (file atau folder). Belum mengubah apa pun. */
export async function locate(id: string | undefined, input: string): Promise<Located> {
  const path = resolve(input), s = await stat(path).catch(() => null), wanted = id ? getMedia(id) : undefined;
  if (!s) throw new UserError(`Tidak ada file atau folder di ${path}`, 404);
  await checkFiles();
  const gone = listMedia().filter((m) => m.missing);
  let first: Match | null = null;
  if (s.isFile() && wanted) first = await judge(wanted, path);
  const others = gone.filter((m) => !(first && m.id === wanted!.id)), files = await scan(s.isFile() ? dirname(path) : path, s.isFile() ? { depth: 0 } : {});
  const matches = [...(first && first.verdict !== 'different' ? [first] : []), ...await matchAll(wanted && !first ? [...(wanted.missing ? [] : [wanted]), ...others] : others, files)];
  return { path, matches, different: first?.verdict === 'different' ? first : null, left: gone.filter((m) => !matches.some((x) => x.id === m.id)).map((m) => m.id) };
}

/** Sambungkan media ke tempat barunya. File yang setara tetapi tidak sama persis disiapkan ulang previewnya. */
export async function relink(id: string, input: string): Promise<Media> {
  const m = getMedia(id), path = resolve(input), hit = await judge(m, path);
  if (m.status === 'processing') throw new UserError(`${m.name} masih disiapkan, tunggu sebentar.`, 409);
  if (hit.verdict === 'different') throw new UserError(`File itu bukan rekaman yang sama: ${hit.reasons.join(', ')}. Untuk memakai rekaman lain, pilih "Ganti dengan rekaman lain".`, 409);
  const name = m.name === basename(m.path) ? basename(path) : m.name;
  if (hit.verdict === 'similar') return importFile(path, { name, transcript: m.transcript, force: true, id });
  Object.assign(m, { path, name });
  delete m.missing;
  return saveMedia(m);
}
