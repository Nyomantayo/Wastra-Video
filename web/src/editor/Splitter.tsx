import type { PointerEvent } from 'react';
import { setSize, useUi } from '../state/ui.ts';

const LIMITS = { left: [220, 420], right: [250, 440], timeline: [160, 560] } as const;

/** Pembatas panel yang bisa digeser. */
export function Splitter({ panel, label }: { panel: keyof typeof LIMITS; label: string }) {
  const value = useUi((s) => s.sizes[panel]), [min, max] = LIMITS[panel], vertical = panel === 'timeline';
  const start = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, from = vertical ? e.clientY : e.clientX, sign = panel === 'left' ? 1 : -1;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => {
      const room = vertical ? innerHeight - 330 : max;
      setSize(panel, Math.max(min, Math.min(max, room, value + sign * ((vertical ? m.clientY : m.clientX) - from))));
    };
    const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  return (
    <div
      className={`splitter ${panel}`} role="separator" tabIndex={0} aria-label={label} aria-orientation={vertical ? 'horizontal' : 'vertical'} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      onPointerDown={start}
      onKeyDown={(e) => {
        const [less, more] = vertical ? ['ArrowDown', 'ArrowUp'] : ['ArrowLeft', 'ArrowRight'], d = e.key === more ? 1 : e.key === less ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        setSize(panel, Math.max(min, Math.min(max, value + d * 16 * (panel === 'right' ? -1 : 1))));
      }}
    />
  );
}
