/** Ketukan musik: penanda di timeline dan menyesuaikan pergantian klip ke ketukan. */
import type { OpInput } from '../../../../shared/ops.ts';
import type { AudioItem, Clip, Project } from '../../../../shared/project.ts';
import { layoutClips, sourceAt } from '../../../../shared/timeline.ts';

/** Ketukan (detik media) -> waktu timeline, termasuk lagu yang dipotong atau diulang. */
export function beatsOnTimeline(item: Pick<AudioItem, 'start' | 'in' | 'duration' | 'loop'>, mediaDuration: number, times: readonly number[], end = Infinity): number[] {
  const out: number[] = [], stop = Math.min(item.start + item.duration, end);
  const rounds = item.loop && mediaDuration > 0 ? Math.ceil((item.in + item.duration) / mediaDuration) : 1;
  for (let r = 0; r < rounds; r++) for (const b of times) {
    const t = item.start + b + r * mediaDuration - item.in;
    if (t >= item.start - 0.001 && t < stop) out.push(Math.max(0, Math.round(t * 1000) / 1000));
  }
  return out;
}

const nearest = (list: readonly number[], t: number) => {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m]! < t) lo = m + 1; else hi = m; }
  return lo;
};
const MIN_CLIP = 0.4;

export interface SnapPlan { ops: OpInput[]; moved: number; biggest: number }
/**
 * Menggeser akhir tiap klip supaya pergantian gambar jatuh di ketukan terdekat dari letaknya semula.
 * Karena patokannya letak semula, pergeseran tidak menumpuk: teks dan voice over tetap pas (paling jauh setengah ketukan).
 */
export function snapCuts(clips: readonly Clip[], beats: readonly number[], length: (mediaId: string) => number): SnapPlan {
  const before = layoutClips(clips), ops: OpInput[] = [];
  let next = clips.map((c) => ({ ...c })), moved = 0, biggest = 0;
  for (let i = 0; i < next.length - 1; i++) {
    const placed = layoutClips(next)[i]!, c = next[i]!, transition = before[i + 1]!.transition;
    // Dengan transisi, yang terasa sebagai pergantian adalah pertengahannya.
    const cut = before[i]!.end - transition / 2, limit = length(c.mediaId), k = nearest(beats, cut);
    const options = [beats[k - 1], beats[k], beats[k - 2], beats[k + 1]].filter((b): b is number => b !== undefined).sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut));
    for (const beat of options) {
      const duration = beat + transition / 2 - placed.start;
      if (duration < Math.max(MIN_CLIP, transition * 2)) continue;
      const out = Math.round(sourceAt(c, duration) * 10000) / 10000;
      if (out > limit + 1e-6 || out - c.in < 0.05) continue;
      if (Math.abs(out - c.out) > 0.004) ops.push({ op: 'clip.update', id: c.id, patch: { out } });
      if (Math.abs(beat - cut) > 0.01) { moved++; biggest = Math.max(biggest, Math.abs(beat - cut)); }
      next = next.map((x, j) => (j === i ? { ...x, out } : x));
      break;
    }
  }
  return { ops, moved, biggest };
}
export const musicItems = (p: Pick<Project, 'audio'>) => p.audio.filter((a) => a.kind === 'music').sort((a, b) => a.start - b.start);
