/** Perhitungan posisi di timeline, dipakai UI dan ekspor. */
import { cameraAt, valuesAt } from './camera.ts';
import { wrapDeg } from './math.ts';
import type { AudioItem, Clip, Overlay, Project } from './project.ts';

type Timed = Pick<Clip, 'in' | 'out' | 'speed'> & { speedCurve?: Clip['speedCurve'] };

/** Kecepatan putar pada waktu media sumber s. */
export function speedAt(c: Timed, s: number): number {
  const k = c.speedCurve;
  if (!k?.length) return c.speed;
  if (s <= k[0]!.t) return k[0]!.speed;
  for (let i = 1; i < k.length; i++) if (s < k[i]!.t) {
    const a = k[i - 1]!, b = k[i]!;
    return a.speed + ((b.speed - a.speed) * (s - a.t)) / (b.t - a.t);
  }
  return k.at(-1)!.speed;
}
/** Lama putar (detik timeline) dari waktu sumber a ke b, a <= b: integral 1/kecepatan. */
function elapsed(c: Timed, a: number, b: number): number {
  const k = c.speedCurve;
  if (!k?.length) return (b - a) / c.speed;
  let sum = 0, s = a;
  for (const p of [...k.map((x) => x.t).filter((t) => t > a && t < b), b]) {
    const v0 = speedAt(c, s), v1 = speedAt(c, p);
    sum += Math.abs(v1 - v0) < 1e-6 ? (p - s) / v0 : ((p - s) * Math.log(v1 / v0)) / (v1 - v0);
    s = p;
  }
  return sum;
}
/** Waktu sumber setelah klip berjalan `t` detik timeline sejak in. */
export function sourceAt(c: Timed, t: number): number {
  const k = c.speedCurve;
  if (!k?.length) return c.in + t * c.speed;
  if (t <= 0) return c.in + t * speedAt(c, c.in);
  let s = c.in, left = t;
  for (const p of [...k.map((x) => x.t).filter((x) => x > c.in), Infinity]) {
    const v0 = speedAt(c, s), need = p === Infinity ? Infinity : elapsed(c, s, p);
    if (left < need) {
      const slope = p === Infinity ? 0 : (speedAt(c, p) - v0) / (p - s);
      return s + (Math.abs(slope) < 1e-9 ? v0 * left : (v0 * Math.expm1(slope * left)) / slope);
    }
    left -= need;
    s = p;
  }
  return s;
}
export const clipDuration = (c: Timed) => Math.max(0, elapsed(c, c.in, Math.max(c.in, c.out)));

export interface PlacedClip {
  clip: Clip;
  index: number;
  /** waktu timeline saat klip mulai terlihat (termasuk bagian transisi masuk) */
  start: number;
  duration: number;
  end: number;
  /** durasi transisi masuk yang benar-benar terpakai */
  transition: number;
}

export function layoutClips(clips: readonly Clip[]): PlacedClip[] {
  const out: PlacedClip[] = [];
  let cursor = 0;
  clips.forEach((clip, index) => {
    const duration = clipDuration(clip), prev = out[index - 1];
    // Transisi tidak boleh memakan lebih dari separuh klip mana pun.
    const transition = prev && clip.transition.type !== 'none' ? Math.min(clip.transition.duration, duration / 2, prev.duration / 2) : 0;
    const start = cursor - transition;
    out.push({ clip, index, start, duration, end: start + duration, transition });
    cursor = start + duration;
  });
  return out;
}
export function projectDuration(p: Pick<Project, 'clips' | 'overlays' | 'audio'>): number {
  const main = layoutClips(p.clips).at(-1)?.end ?? 0;
  if (main > 0) return main;
  return Math.max(0, ...p.overlays.map((o) => o.start + o.duration), ...p.audio.map((a) => a.start + a.duration));
}
/**
 * Arah "depan" tiap klip 360 pada hasil 360 (yaw rekaman), yaitu yang pertama dilihat penonton: arah pembuka kameranya.
 * Potongan dari satu pengambilan (`take`) memakai depan potongan pertamanya, supaya gambarnya tidak melompat di sambungan.
 */
export function fronts(clips: readonly Clip[]): Map<string, number> {
  const first = new Map<string, number>();
  return new Map(clips.map((c) => {
    const own = cameraAt(c.camera, c.in).yaw, group = c.take && `${c.take} ${c.mediaId} ${c.stabilization}`;
    if (!group) return [c.id, own];
    if (!first.has(group)) first.set(group, own);
    return [c.id, first.get(group)!];
  }));
}
/** Arah depan pada detik sumber `src`; `base` = arah dari fronts(). Hanya berubah selama klip bila `turnFront` menyala. */
export const frontAt = (c: Pick<Clip, 'turnFront' | 'camera'>, base: number, src: number) => (c.turnFront ? cameraAt(c.camera, src).yaw : base);
/** Kamera klip ini menoleh, jadi arah pembuka potongan-potongannya akan berbeda. */
export const turns = (c: Pick<Clip, 'camera'>) => c.camera.some((k) => Math.abs(wrapDeg(k.yaw - c.camera[0]!.yaw)) > 0.1);
/** Waktu timeline -> waktu media sumber untuk klip tertentu. */
export const toSourceTime = (p: PlacedClip, t: number) => sourceAt(p.clip, t - p.start);
export const toTimelineTime = (p: PlacedClip, src: number) => p.start + (src >= p.clip.in ? elapsed(p.clip, p.clip.in, src) : -elapsed(p.clip, src, p.clip.in));

/** Klip yang tampil pada waktu t: [klip] atau [klip lama, klip baru] saat transisi, beserta kemajuannya 0..1. */
export function clipsAt(layout: readonly PlacedClip[], t: number): { from: PlacedClip | null; to: PlacedClip | null; mix: number } {
  for (let i = layout.length - 1; i >= 0; i--) {
    const p = layout[i]!;
    if (t >= p.start && (t < p.end || i === layout.length - 1)) {
      if (p.transition > 0 && t < p.start + p.transition && i > 0) return { from: layout[i - 1]!, to: p, mix: (t - p.start) / p.transition };
      return { from: null, to: p, mix: 1 };
    }
  }
  return { from: null, to: layout[0] ?? null, mix: 1 };
}

const POSE = ['x', 'y', 'scale', 'rotation', 'opacity'] as const;
export type Pose = Record<(typeof POSE)[number], number>;
/** Letak, ukuran, putaran, dan kejelasan overlay pada detik ke-`local` sejak mulai tampil, menurut titik geraknya. */
export const overlayPose = (o: Pick<Overlay, 'x' | 'y' | 'rotation' | 'opacity' | 'keys'>, local: number): Pose =>
  o.keys.length ? valuesAt(o.keys, local, POSE) : { x: o.x, y: o.y, scale: 1, rotation: o.rotation, opacity: o.opacity };

export const ANIM_SECONDS = 0.45;
/** Keadaan overlay pada waktu timeline t: letak dari titik geraknya, ditambah animasi masuk/keluar. dx/dy pecahan tinggi layar, scale terhadap titik tengah overlay. */
export function overlayState(o: Overlay, t: number): { visible: boolean; alpha: number; dx: number; dy: number; scale: number; pose: Pose } {
  const local = t - o.start, pose = overlayPose(o, local);
  if (local < 0 || local >= o.duration) return { visible: false, alpha: 0, dx: 0, dy: 0, scale: 1, pose };
  const span = Math.min(ANIM_SECONDS, o.duration / 2);
  const ein = Math.min(1, local / span), eout = Math.min(1, (o.duration - local) / span);
  const ease = (x: number) => 1 - (1 - x) ** 3;
  /** melewati ukuran akhir sedikit lalu kembali, seperti stiker yang ditempel */
  const bounce = (x: number) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
  let alpha = 1, dx = 0, dy = 0, scale = 1;
  if (o.animIn !== 'none') alpha *= ein;
  if (o.animOut !== 'none') alpha *= eout;
  if (o.animIn === 'slide-up') dy += 0.06 * (1 - ease(ein));
  if (o.animIn === 'slide-left') dx += 0.06 * (1 - ease(ein));
  if (o.animOut === 'slide-up') dy -= 0.06 * (1 - ease(eout));
  if (o.animOut === 'slide-left') dx -= 0.06 * (1 - ease(eout));
  if (o.animIn === 'pop') scale *= Math.max(0.01, bounce(ein));
  if (o.animOut === 'pop') scale *= Math.max(0.01, bounce(eout));
  if (o.animIn === 'zoom') scale *= 1.5 - 0.5 * ease(ein);
  if (o.animOut === 'zoom') scale *= 1.5 - 0.5 * ease(eout);
  return { visible: true, alpha: alpha * pose.opacity, dx, dy, scale: scale * pose.scale, pose };
}

/** Penguatan (0..1) musik/suara klip karena voice over sedang berbunyi. */
export function duckingGain(p: Pick<Project, 'audio' | 'ducking'>, t: number): number {
  if (!p.ducking.enabled) return 1;
  const RAMP = 0.35, low = 1 - 0.9 * p.ducking.amount;
  let g = 1;
  for (const a of p.audio) {
    if (a.kind !== 'voice') continue;
    const d = Math.max(a.start - t, t - (a.start + a.duration), 0);
    g = Math.min(g, d >= RAMP ? 1 : low + (1 - low) * (d / RAMP));
  }
  return g;
}
/** Posisi keyframe sederhana (sensor, jangkar) pada waktu sumber t; linear dan memilih putaran terpendek. */
export function pointAt(keys: readonly { t: number; yaw: number; pitch: number }[], t: number): { yaw: number; pitch: number } {
  const last = keys.length - 1;
  if (t <= keys[0]!.t) return keys[0]!;
  if (t >= keys[last]!.t) return keys[last]!;
  let lo = 0, hi = last;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m]!.t <= t) lo = m; else hi = m; }
  const a = keys[lo]!, b = keys[hi]!, u = (t - a.t) / Math.max(1e-9, b.t - a.t);
  const d = ((((b.yaw - a.yaw + 180) % 360) + 360) % 360) - 180;
  return { yaw: a.yaw + d * u, pitch: a.pitch + (b.pitch - a.pitch) * u };
}
export const audioEnd = (a: AudioItem) => a.start + a.duration;
