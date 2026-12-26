/** Hitungan posisi di timeline: piksel, magnet, dan pembagian baris. */
import { create } from 'zustand';
import type { Project } from '../../../shared/project.ts';
import { layoutClips, type PlacedClip } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { useUi, type RowSize } from '../state/ui.ts';

/** Lebar kolom nama trek; sama dengan --head di timeline.css. */
export const HEAD = 174;
/** Jarak kosong sebelum detik 0. */
export const PAD = 14;
/** Tinggi satu lajur dan tinggi klip utama, piksel. */
export const ROWS: Record<RowSize, { lane: number; clip: number }> = { s: { lane: 23, clip: 46 }, m: { lane: 34, clip: 66 }, l: { lane: 48, clip: 96 } };
export const DENSE_LANE = 27;
export const MIN_ZOOM = 0.25, MAX_ZOOM = 420;
export interface View { from: number; to: number }

/** Petunjuk visual selama menggeser: garis magnet, posisi sisip, dan geseran sementara saat memotong awal klip. */
export const useDragHints = create<{ snap: number | null; insert: number | null; /** bagian kosong di bawah rekaman yang sedang ditarik */ over: string | null; shift: { index: number; seconds: number } | null; /** kotak pilih, piksel */ box: { x: number; y: number; w: number; h: number } | null; /** keterangan di dekat kursor selama menggeser */ note: { x: number; y: number; text: string } | null }>(() => ({ snap: null, insert: null, over: null, shift: null, box: null, note: null }));
export const clearHints = () => useDragHints.setState({ snap: null, insert: null, over: null, shift: null, box: null, note: null });

/** Titik tempat tepi bisa menempel: playhead, tepi klip dan item, penanda, ketukan, serta titik masuk dan keluar. */
export function snapPoints(p: Project, skip: string | ReadonlySet<string>): number[] {
  const out = [0, player.time], other = typeof skip === 'string' ? (id: string) => id !== skip : (id: string) => !skip.has(id);
  for (const c of layoutClips(p.clips)) if (other(c.clip.id)) out.push(c.start, c.end);
  for (const x of [...p.overlays, ...p.audio]) if (other(x.id)) out.push(x.start, x.start + x.duration);
  for (const m of p.markers) if (other(m.id)) out.push(m.t);
  if (p.range) out.push(p.range.from, p.range.to);
  return out;
}
/** Geseran dt disesuaikan supaya salah satu tepi (edges) menempel ke titik terdekat. */
export function snapDelta(points: readonly number[], edges: readonly number[], dt: number, on = useUi.getState().snap): number {
  const { zoom } = useUi.getState(), snap = on;
  let best = 8 / zoom, delta = dt, line: number | null = null;
  if (snap) for (const e of edges) for (const pt of points) {
    const d = Math.abs(e + dt - pt);
    if (d < best) { best = d; delta = pt - e; line = pt; }
  }
  useDragHints.setState({ snap: line });
  return delta;
}

/** Klip yang letaknya tidak berubah memakai objek lama, supaya hanya blok yang benar-benar bergeser yang dirender ulang. */
export function stableLayout(before: readonly PlacedClip[], now: PlacedClip[]): PlacedClip[] {
  const old = new Map(before.map((p) => [p.clip.id, p]));
  return now.map((p) => { const o = old.get(p.clip.id); return o && o.clip === p.clip && o.index === p.index && Math.abs(o.start - p.start) < 1e-9 && Math.abs(o.end - p.end) < 1e-9 && o.transition === p.transition ? o : p; });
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
