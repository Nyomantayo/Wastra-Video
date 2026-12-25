/** Tujuan video: 360 yang bisa diputar penontonnya, atau video biasa dengan bentuk layar tertentu. */
import { Globe } from 'lucide-react';
import type { OpInput } from '../../../shared/ops.ts';
import { CANVAS_PRESETS, type CanvasPreset, type Project } from '../../../shared/project.ts';

export type GoalId = '360' | CanvasPreset;
export interface Goal { id: GoalId; label: string; hint: string; width: number; height: number }
export const GOALS: Goal[] = [
  { id: '360', label: 'YouTube 360', hint: 'Penonton bisa melihat ke segala arah', width: 1920, height: 1080 },
  ...Object.entries(CANVAS_PRESETS).map(([id, p]) => ({ id: id as CanvasPreset, hint: `${p.width} × ${p.height}`, ...p })),
];
export const goalOf = ({ output, canvas }: Pick<Project, 'output' | 'canvas'>) =>
  output === '360' ? GOALS[0] : GOALS.find((g) => g.id !== '360' && g.width === canvas.width && g.height === canvas.height);
export const goalOps = (g: Goal): OpInput[] => [{ op: 'project.update', output: g.id === '360' ? '360' : 'flat', canvas: { width: g.width, height: g.height } }];

export function Ratio({ width, height, size = 34 }: { width: number; height: number; size?: number }) {
  const k = size / Math.max(width, height);
  return <span className="ratio" style={{ width: size, height: size }}><i style={{ width: width * k, height: height * k }} /></span>;
}
export const GoalIcon = ({ goal, size }: { goal: Goal; size: number }) => goal.id === '360'
  ? <span className="ratio" style={{ width: size, height: size }}><Globe size={size * 0.88} strokeWidth={size > 30 ? 1.3 : 1.8} /></span>
  : <Ratio width={goal.width} height={goal.height} size={size} />;
