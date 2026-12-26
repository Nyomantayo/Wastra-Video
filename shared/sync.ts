/** Video kecil dan suara yang direkam bersamaan dengan klip utama: ikut terpotong dan ikut bergeser supaya tetap serempak. */
import type { Overlay } from './project.ts';
import { overlayPose, toSourceTime, toTimelineTime, type PlacedClip } from './timeline.ts';

const ms = (n: number) => Math.max(0, Math.round(n * 1000) / 1000), EPS = 1e-4;
type Small = Extract<Overlay, { type: 'video' }>;

export interface SyncSpan { start: number; duration: number; in: number; /** detik sejak awal item semula */ skip: number }
/**
 * Video kecil atau suara yang memutar saat yang sama dengan klip di bawahnya (sudut lain dari rekaman yang sama, webcam, suara
 * komputer) harus ikut terpotong supaya tetap serempak. null = tidak serempak dengan rekaman `mediaId`.
 */
export function syncedSpans(o: { start: number; duration: number; in: number }, speed: number, mediaId: string, before: readonly PlacedClip[], after: readonly PlacedClip[], home: ReadonlyMap<string, string>): SyncSpan[] | null {
  const end = o.start + o.duration, hosts = before.filter((p) => p.clip.mediaId === mediaId && o.start < p.end - EPS && end > p.start + EPS);
  if (!hosts.length || o.start < hosts[0]!.start - EPS || end > hosts.at(-1)!.end + 0.05) return null;
  const out: SyncSpan[] = [];
  for (const h of hosts) {
    const at = Math.max(o.start, h.start), from = toSourceTime(h, at), lag = from - (o.in + (at - o.start) * speed), to = from + (Math.min(end, h.end) - at) * speed;
    if (h.clip.speedCurve.length || Math.abs(h.clip.speed - speed) > 1e-3 || Math.abs(lag) > 0.5) return null;
    for (const p of after) {
      if ((home.get(p.clip.id) ?? p.clip.id) !== h.clip.id) continue;
      const a = Math.max(from, p.clip.in), b = Math.min(to, p.clip.out), start = ms(toTimelineTime(p, a)), duration = ms((b - a) / speed), x = { start, duration, in: Math.max(0, a - lag), skip: at - o.start + (a - from) / speed }, last = out.at(-1);
      // Klip yang hanya dibelah, tanpa ada yang dibuang, tidak perlu ikut membelah pasangannya.
      if (last && Math.abs(last.start + last.duration - start) < 0.003 && Math.abs(last.in + last.duration * speed - x.in) < 0.003) last.duration = ms(last.duration + duration);
      else if (duration >= 0.1) out.push(x);
    }
  }
  return out;
}
export function syncedPieces(o: Small, before: readonly PlacedClip[], after: readonly PlacedClip[], home: ReadonlyMap<string, string>): Small[] | null {
  const list = syncedSpans(o, o.speed, o.sync ?? o.mediaId, before, after, home);
  return list?.map(({ skip, ...x }, i) => {
    const pose = (t: number) => ({ ...overlayPose(o, skip + t), t, ease: 'smooth' as const });
    const keys = o.keys.length ? [pose(0), ...o.keys.map((k) => ({ ...k, t: ms(k.t - skip) })).filter((k, n) => o.keys[n]!.t > skip + 0.02 && k.t < x.duration - 0.02), pose(x.duration)] : [];
    return { ...o, ...x, keys, animIn: i ? 'none' as const : o.animIn, animOut: i < list.length - 1 ? 'none' as const : o.animOut };
  }) ?? null;
}
