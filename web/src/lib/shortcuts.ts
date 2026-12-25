import { useEffect } from 'react';
import { player } from '../engine/player.ts';
import { stopLook } from '../preview/audience.ts';
import { redo, select, undo } from '../state/editor.ts';
import { setUi, useUi } from '../state/ui.ts';
import { addMarker, duplicateSelection, jumpKey, removeSelection, splitAtPlayhead, toggleKey } from './actions.ts';

export const SHORTCUTS: { keys: string; label: string }[] = [
  { keys: 'Spasi', label: 'Putar atau jeda' },
  { keys: 'S', label: 'Potong di playhead' },
  { keys: 'K', label: 'Pasang atau hapus keyframe kamera atau zoom' },
  { keys: 'M', label: 'Beri penanda di playhead' },
  { keys: '[ ]', label: 'Ke keyframe sebelumnya atau berikutnya' },
  { keys: '← →', label: 'Mundur atau maju 1 frame (Shift: 1 detik)' },
  { keys: 'Home End', label: 'Ke awal atau akhir video' },
  { keys: 'Delete', label: 'Hapus yang dipilih' },
  { keys: 'Ctrl D', label: 'Duplikat yang dipilih' },
  { keys: 'Ctrl Z', label: 'Urungkan' },
  { keys: 'Ctrl Shift Z', label: 'Ulangi' },
  { keys: 'Ctrl scroll', label: 'Perbesar atau perkecil timeline' },
  { keys: 'N', label: 'Nyalakan atau matikan magnet' },
  { keys: 'Esc', label: 'Lepas pilihan, atau keluar dari mode penonton' },
  { keys: '?', label: 'Buka daftar ini' },
];

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.matches('textarea, select, input:not([type=range]):not([type=checkbox]):not([type=color])'));

export function useShortcuts() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (typing(e.target) || useUi.getState().dialog) return;
      const ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), onControl = e.target instanceof HTMLElement && e.target.matches('button, input[type=range], a, [role=slider]');
      if (ctrl && key === 'z') { if (e.shiftKey) redo(); else undo(); }
      else if (ctrl && key === 'y') redo();
      else if (ctrl && key === 'd') duplicateSelection();
      else if (ctrl || e.altKey) return;
      else if (key === ' ') { if (e.repeat) { e.preventDefault(); return; } (e.target as HTMLElement).blur?.(); player.toggle(); }
      else if (key === 's') splitAtPlayhead();
      else if (key === 'k') toggleKey();
      else if (key === 'm') addMarker();
      else if (key === '[') jumpKey(-1);
      else if (key === ']') jumpKey(1);
      else if (key === 'n') setUi((s) => ({ snap: !s.snap }));
      else if (key === 'delete' || key === 'backspace') removeSelection();
      else if (key === 'arrowleft' || key === 'arrowright') {
        if (onControl && (e.target as HTMLElement).matches('input, [role=slider]')) return;
        const fps = player.project?.canvas.fps ?? 30;
        player.step((key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? Math.round(fps) : 1));
      } else if (key === 'home') { player.pause(); player.seek(0); }
      else if (key === 'end') { player.pause(); player.seek(player.duration); }
      else if (key === 'escape') { if (useUi.getState().looking) stopLook(); else select(null); }
      else if (key === '?') setUi({ dialog: 'shortcuts' });
      else return;
      e.preventDefault();
    };
    // Spasi pada tombol yang sedang fokus tidak boleh ikut menekan tombol itu.
    const up = (e: KeyboardEvent) => { if (e.key === ' ' && !typing(e.target) && !useUi.getState().dialog) e.preventDefault(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);
}
