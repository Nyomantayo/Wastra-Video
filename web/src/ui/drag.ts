import type { PointerEvent as ReactPointerEvent } from 'react';

/** Menjalankan aksi drag; selesai saat pointer dilepas. */
export function track(e: ReactPointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, end: (moved: boolean) => void) {
  const x = e.clientX, y = e.clientY, el = e.currentTarget as HTMLElement;
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const onMove = (m: PointerEvent) => {
    if (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 3) return;
    moved = true;
    move(m.clientX - x, m.clientY - y, m);
  };
  const onEnd = () => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onEnd);
    el.removeEventListener('pointercancel', onEnd);
    end(moved);
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onEnd);
  el.addEventListener('pointercancel', onEnd);
}
