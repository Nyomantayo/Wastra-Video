import type { PointerEvent as ReactPointerEvent } from 'react';

/** Menjalankan aksi drag; selesai saat pointer dilepas. Didengar di window, karena pegangannya bisa hilang dari layar di tengah geseran. */
export function track(e: ReactPointerEvent, move: (dx: number, dy: number, e: PointerEvent) => void, end: (moved: boolean) => void) {
  const x = e.clientX, y = e.clientY, el = e.currentTarget as HTMLElement;
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const onMove = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    if (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 3) return;
    moved = true;
    move(m.clientX - x, m.clientY - y, m);
  };
  const onEnd = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onEnd, true);
    window.removeEventListener('pointercancel', onEnd, true);
    end(moved);
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onEnd, true);
}
