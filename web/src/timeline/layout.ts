/** Hitungan posisi di timeline: piksel, magnet, dan pembagian baris. */
import { create } from 'zustand';
import type { Project } from '../../../shared/project.ts';
import { layoutClips } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { useUi } from '../state/ui.ts';

/** Jarak kosong sebelum detik 0. */
export const PAD = 14;
export const MIN_ZOOM = 0.25, MAX_ZOOM = 420;
export interface View { from: number; to: number }

/** Petunjuk visual selama menggeser: garis magnet, posisi sisip, dan geseran sementara saat memotong awal klip. */
export const useDragHints = create<{ snap: number | null; insert: number | null; shift: { index: number; seconds: number } | null }>(() => ({ snap: null, insert: null, shift: null }));
export const clearHints = () => useDragHints.setState({ snap: null, insert: null, shift: null });

export function snapPoints(p: Project, skip: string): number[] {
  const out = [0, player.time];
  for (const c of layoutClips(p.clips)) if (c.clip.id !== skip) out.push(c.start, c.end);
  for (const x of [...p.overlays, ...p.audio]) if (x.id !== skip) out.push(x.start, x.start + x.duration);
  for (const m of p.markers) if (m.id !== skip) out.push(m.t);
  return out;
}
/** Geseran dt disesuaikan supaya salah satu tepi (edges) menempel ke titik terdekat. */
export function snapDelta(points: number[], edges: number[], dt: number): number {
  const { snap, zoom } = useUi.getState();
  let best = 8 / zoom, delta = dt, line: number | null = null;
  if (snap) for (const e of edges) for (const pt of points) {
    const d = Math.abs(e + dt - pt);
    if (d < best) { best = d; delta = pt - e; line = pt; }
  }
  useDragHints.setState({ snap: line });
  return delta;
}

/** Item yang waktunya tumpang tindih dibagi ke beberapa baris. */
export function packLanes<T extends { id: string; start: number; duration: number }>(items: readonly T[]): T[][] {
  const lanes: T[][] = [];
  for (const it of [...items].sort((a, b) => a.start - b.start)) {
    const lane = lanes.find((l) => { const last = l.at(-1)!; return last.start + last.duration <= it.start + 0.001; });
    if (lane) lane.push(it); else lanes.push([it]);
  }
  return lanes;
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
export const rulerStep = (zoom: number) => STEPS.find((s) => s * zoom >= 68) ?? 3600;
