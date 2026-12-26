/** Perhitungan posisi di timeline, dipakai UI dan ekspor. */
import { cameraAt, valuesAt } from './camera.ts';
import { wrapDeg } from './math.ts';
import { backOut, bounceOut, easeOut, noise } from './pen.ts';
import type { AudioItem, Clip, Overlay, Project } from './project.ts';

type Pace = Pick<Clip, 'in' | 'speed'> & { speedCurve?: Clip['speedCurve'] };
type Timed = Pace & Pick<Clip, 'out'>;

/** Kecepatan putar pada waktu media sumber s. */
export function speedAt(c: Pace, s: number): number {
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
function elapsed(c: Pace, a: number, b: number): number {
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
export function sourceAt(c: Pace, t: number): number {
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
  /** titik nol isinya bila berbeda dari `start`, lihat onFrames() di sound.ts */
  origin?: number;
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
export const toSourceTime = (p: PlacedClip, t: number) => sourceAt(p.clip, t - (p.origin ?? p.start));
export const toTimelineTime = (p: PlacedClip, src: number) => (p.origin ?? p.start) + (src >= p.clip.in ? elapsed(p.clip, p.clip.in, src) : -elapsed(p.clip, src, p.clip.in));

/** Klip yang tampil pada waktu t: [klip] atau [klip lama, klip baru] saat transisi, beserta kemajuannya 0..1. */
export function clipsAt<P extends PlacedClip>(layout: readonly P[], t: number): { from: P | null; to: P | null; mix: number } {
  for (let i = layout.length - 1; i >= 0; i--) {
    const p = layout[i]!;
    if (t >= p.start && (t < p.end || i === layout.length - 1)) {
      const at = p.origin ?? p.start;
      if (p.transition > 0 && t < at + p.transition && i > 0) return { from: layout[i - 1]!, to: p, mix: Math.max(0, (t - at) / p.transition) };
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

/**
 * Keadaan overlay pada waktu timeline t: letak dari titik geraknya, ditambah animasi masuk/keluar dan gerakan berulang.
 * dx/dy/blur pecahan tinggi layar, scale terhadap titik tengah overlay, sx/sy = pengali tambahan per sumbu, turn = putaran tambahan (derajat),
 * from..to = bagian lebarnya yang tampil (animasi sapuan).
 */
export interface OverlayState { visible: boolean; alpha: number; dx: number; dy: number; scale: number; sx: number; sy: number; turn: number; blur: number; from: number; to: number; pose: Pose }
/** Mengubah keadaan menurut satu animasi. p: 0 = belum tampil, 1 = di tempatnya; way = 1 masuk, -1 keluar (arahnya dibalik supaya gerakannya berlanjut). */
function animate(s: OverlayState, kind: Overlay['animIn'], p: number, way: 1 | -1): void {
  if (kind === 'none') return;
  const rest = 1 - easeOut(p);
  if (kind === 'wipe') { if (way > 0) s.to = Math.min(s.to, p); else s.from = Math.max(s.from, 1 - p); return; }
  if (kind === 'grow') { s.sx *= Math.max(0.001, easeOut(p)); return; }
  s.alpha *= kind === 'drop' || kind === 'swing' || kind === 'flip' ? Math.min(1, p * 3) : kind.startsWith('fly') ? Math.min(1, p * 5) : p;
  if (kind === 'slide-up') s.dy += 0.06 * rest * way;
  else if (kind === 'slide-down') s.dy -= 0.06 * rest * way;
  else if (kind === 'slide-left') s.dx += 0.06 * rest * way;
  else if (kind === 'slide-right') s.dx -= 0.06 * rest * way;
  else if (kind === 'fly-up') s.dy += 1.1 * rest * way;
  else if (kind === 'fly-down') s.dy -= 1.1 * rest * way;
  else if (kind === 'fly-left') s.dx += 1.9 * rest * way;
  else if (kind === 'fly-right') s.dx -= 1.9 * rest * way;
  else if (kind === 'pop') s.scale *= Math.max(0.01, backOut(p));
  else if (kind === 'zoom') s.scale *= 1.5 - 0.5 * easeOut(p);
  else if (kind === 'drop') s.dy -= way > 0 ? 0.5 * (1 - bounceOut(p)) : -0.5 * rest;
  else if (kind === 'spin') { s.turn -= 200 * rest * way; s.scale *= Math.max(0.01, easeOut(p)); }
  else if (kind === 'flip') s.sx *= Math.max(0.001, Math.sin((p * Math.PI) / 2));
  else if (kind === 'swing') s.turn += 38 * (1 - p) ** 2 * Math.cos(p * Math.PI * 3) * way;
  else if (kind === 'blur') s.blur = Math.max(s.blur, 0.035 * (1 - p));
}
export function overlayState(o: Overlay, t: number): OverlayState {
  const local = t - o.start, pose = overlayPose(o, local), s: OverlayState = { visible: true, alpha: 1, dx: 0, dy: 0, scale: 1, sx: 1, sy: 1, turn: 0, blur: 0, from: 0, to: 1, pose };
  if (local < 0 || local >= o.duration) return { ...s, visible: false, alpha: 0 };
  const half = o.duration / 2, draws = o.type === 'shape', kind = (k: Overlay['animIn']) => (k === 'draw' ? (draws ? 'none' : 'wipe') : k);
  animate(s, kind(o.animIn), Math.min(1, local / Math.min(o.animInTime, half)), 1);
  animate(s, kind(o.animOut), Math.min(1, (o.duration - local) / Math.min(o.animOutTime, half)), -1);
  if (o.loop !== 'none') {
    const turn = local / o.loopTime, wave = Math.sin(turn * Math.PI * 2);
    if (o.loop === 'pulse') s.scale *= 1 + 0.03 * (1 - Math.cos(turn * Math.PI * 2));
    else if (o.loop === 'heartbeat') { const k = ((turn % 1) + 1) % 1, beat = (at: number) => Math.max(0, 1 - Math.abs(k - at) / 0.1); s.scale *= 1 + 0.12 * Math.max(beat(0.12), 0.75 * beat(0.36)); }
    else if (o.loop === 'float') s.dy -= 0.012 * wave;
    else if (o.loop === 'sway') s.turn += 5 * wave;
    else if (o.loop === 'shake') { const n = Math.floor(local * 14); s.dx += (noise(1, n) - 0.5) * 0.012; s.dy += (noise(2, n) - 0.5) * 0.012; s.turn += (noise(3, n) - 0.5) * 3; }
    else if (o.loop === 'spin') s.turn += 360 * turn;
    else if (o.loop === 'blink') s.alpha *= ((turn % 1) + 1) % 1 < 0.6 ? 1 : 0.12;
  }
  s.alpha *= pose.opacity;
  s.scale *= pose.scale;
  return s;
}
/** Bagian bentuk yang sudah digambar (0..1) pada detik ke-`local`; dipelankan di awal dan akhir seperti gerakan tangan. */
export function drawnAt(o: Pick<Overlay, 'animIn' | 'animOut' | 'animInTime' | 'animOutTime' | 'duration'>, local: number): number {
  const half = o.duration / 2, soft = (x: number) => { const v = Math.max(0, Math.min(1, x)); return v * v * (3 - 2 * v); };
  return Math.min(o.animIn === 'draw' ? soft(local / Math.min(o.animInTime, half)) : 1, o.animOut === 'draw' ? soft((o.duration - local) / Math.min(o.animOutTime, half)) : 1);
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
