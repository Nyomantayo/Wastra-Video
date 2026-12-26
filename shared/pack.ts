/** Memindahkan proyek ke komputer lain: bagian rekaman yang dipakai, menggeser waktunya bila rekamannya dipendekkan, dan mengganti id medianya. */
import { remapClip, remapKeys, volumes, type Remap } from './derive.ts';
import type { Media, Project } from './project.ts';
import { sourceAt } from './timeline.ts';

/** Rentang detik rekaman yang dipakai proyek. null = harus utuh: suaranya diulang-ulang, atau direkam bersamaan dengan media lain sehingga detiknya harus tetap sama. */
export function usedRange(p: Project, id: string): { from: number; to: number } | null {
  let from = Infinity, to = 0, whole = false;
  const add = (a: number, b: number) => { from = Math.min(from, a); to = Math.max(to, b); };
  for (const c of p.clips) {
    if (c.mediaId === id) { add(c.in, c.out); whole ||= !!c.matte; }
    if (c.audioFrom?.mediaId === id) add(c.in * c.audioFrom.rate + c.audioFrom.offset, c.out * c.audioFrom.rate + c.audioFrom.offset);
  }
  for (const o of p.overlays) if (o.type === 'video') { if (o.mediaId === id) { add(o.in, o.in + o.duration * o.speed); whole ||= !!o.matte; } whole ||= !!o.sync && (o.sync === id || o.mediaId === id); }
  for (const a of p.audio) { if (a.mediaId === id) { add(a.in, sourceAt(a, a.duration)); whole ||= a.loop; } whole ||= !!a.sync && (a.sync === id || a.mediaId === id); }
  return whole || !(to > from) ? null : { from: Math.max(0, from), to };
}
/** Rekaman `m` dipotong depannya sebanyak `by` detik: semua yang tercatat menurut waktu rekaman ikut digeser, jadi videonya tetap sama persis. */
export function shiftSource(p: Project, m: Pick<Media, 'id' | 'duration'>, by: number): Project {
  const map: Remap = { at: (t) => t - by, flip: false }, back = (t: number) => Math.max(0, Math.round((t - by) * 1e6) / 1e6), clips = new Set(p.clips.filter((c) => c.mediaId === m.id).map((c) => c.id));
  return {
    ...p,
    clips: p.clips.map((c) => { const n = c.mediaId === m.id ? remapClip(c, m, map) : c; return n.audioFrom?.mediaId === m.id ? { ...n, audioFrom: { ...n.audioFrom, offset: Math.round((n.audioFrom.offset - by) * 1e6) / 1e6 } } : n; }),
    overlays: p.overlays.map((o) => {
      const n = o.anchor && clips.has(o.anchor.clipId) ? { ...o, anchor: { ...o.anchor, keys: remapKeys(o.anchor.keys, map) } } : o;
      return n.type === 'video' && n.mediaId === m.id ? { ...n, in: back(n.in), volumeKeys: volumes(n.volumeKeys, map), camera: n.camera.map((k) => ({ ...k, t: back(k.t) })) } : n;
    }),
    audio: p.audio.map((a) => (a.mediaId === m.id ? { ...a, in: back(a.in), volumeKeys: volumes(a.volumeKeys, map), speedCurve: a.speedCurve.map((k) => ({ ...k, t: back(k.t) })) } : a)),
  };
}
/** Ganti id media di mana pun ia disebut. */
export function renameMedia<T>(data: T, ids: ReadonlyMap<string, string>): T {
  return ids.size ? JSON.parse(JSON.stringify(data), (_k, v) => (typeof v === 'string' ? ids.get(v) ?? v : v)) as T : data;
}
/** Topeng penghapus latar yang dipakai. Isinya dihitung per nomor frame, jadi rekamannya selalu dikemas utuh. */
export const mattesOf = (p: Project): { mediaId: string; name: string }[] => [...new Map([...p.clips, ...p.overlays].flatMap((x) => ('matte' in x && x.matte && x.mediaId ? [[`${x.mediaId}-${x.matte.file}`, { mediaId: x.mediaId, name: x.matte.file }] as const] : []))).values()];
/** Nama LUT yang dipakai di mana pun dalam proyek. */
export function lutsOf(p: Project): string[] {
  const out = new Set<string>();
  JSON.stringify(p, (k, v) => { if (k === 'lut' && v && typeof v === 'object' && typeof v.name === 'string') out.add(v.name); return v; });
  return [...out];
}
export function fontsOf(p: Project): string[] {
  const out = new Set<string>();
  JSON.stringify(p, (k, v) => { if (k === 'font' && typeof v === 'string') out.add(v); return v; });
  return [...out];
}
