/** Menaruh potongan rekaman di tengah timeline: disisipkan (yang sesudahnya mundur) atau ditimpa (yang lain tetap di tempatnya). */
import { newId, type OpInput } from './ops.ts';
import type { Clip, Project } from './project.ts';
import { clipDuration, layoutClips, toSourceTime } from './timeline.ts';

type NewClip = Pick<Clip, 'mediaId' | 'in' | 'out'> & Partial<Clip>;
/** Di bawah ini sisa klip dianggap habis. */
const EDGE = 0.06;

export function insertOps(p: Pick<Project, 'clips'>, t: number, clip: NewClip, id = newId('clip')): OpInput[] {
  const layout = layoutClips(p.clips), at = layout.findLast((c) => t >= c.start - 1e-6), add = (index: number): OpInput => ({ op: 'clip.add', index, clip: { ...clip, id }, ripple: true });
  if (!at) return [add(0)];
  if (t - at.start < EDGE) return [add(at.index)];
  if (at.end - t < EDGE) return [add(at.index + 1)];
  return [{ op: 'clip.split', id: at.clip.id, at: t, ripple: true }, add(at.index + 1)];
}

export function overwriteOps(p: Pick<Project, 'clips'>, t: number, clip: NewClip, id = newId('clip')): OpInput[] {
  const layout = layoutClips(p.clips), end = t + clipDuration({ speed: 1, speedCurve: [], ...clip }), total = layout.at(-1)?.end ?? 0, ops: OpInput[] = [], ripple = false;
  if (t > total - EDGE) return [{ op: 'clip.add', index: layout.length, clip: { ...clip, id }, ripple }];
  // Yang terpotong di awal: klip pertama yang masih tampil di titik itu. Di tengah transisi berarti klip yang sedang pergi.
  const left = layout.find((c) => c.end > t + EDGE)!, cut = left.start < t - EDGE, right = layout.findLast((c) => c.start < end - EDGE)!, next = layout[right.index + 1];
  // Transisi butuh dua kali panjangnya di klip sebelumnya. Bila sisanya kurang dari itu, transisinya dilepas supaya semua sesudahnya tidak bergeser.
  const tight = !!next && next.transition > 0 && right.end - end < next.transition * 2, rest = tight ? next.start - end > EDGE : right.end > end + EDGE;
  const gone = layout.slice(left.index + (cut ? 1 : 0), right.index + 1).map((c) => c.clip.id);
  if (rest) {
    const tail = newId('clip');
    ops.push({ op: 'clip.split', id: right.clip.id, at: end, newId: tail, ripple });
    if (tight) ops.push({ op: 'clip.update', id: tail, patch: { out: toSourceTime(right, next.start) }, ripple });
    if (left === right && cut) ops.push({ op: 'clip.update', id: left.clip.id, patch: { out: toSourceTime(left, t) }, ripple });
  }
  if (next && (tight || (!rest && next.transition > 0))) ops.push({ op: 'clip.update', id: next.clip.id, patch: { transition: { type: 'none' } }, ripple });
  if (cut && !(rest && left === right)) ops.push({ op: 'clip.update', id: left.clip.id, patch: { out: toSourceTime(left, t) }, ripple });
  // Yang dihapus sesudah pengganti masuk, supaya teks yang menempel tidak pernah kehilangan semua klip.
  ops.push({ op: 'clip.add', index: left.index + (cut ? 1 : 0), clip: { ...clip, id }, ripple }, ...gone.map((g): OpInput => ({ op: 'clip.remove', id: g, ripple })));
  return ops;
}
