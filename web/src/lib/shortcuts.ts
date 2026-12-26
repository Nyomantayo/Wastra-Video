import { useEffect } from 'react';
import { player } from '../engine/player.ts';
import { breakGroup, makeGroup } from '../features/titles/groups.ts';
import { stopLook } from '../preview/audience.ts';
import { useColor } from '../features/color/state.ts';
import { redo, select, undo } from '../state/editor.ts';
import { setUi, toast, useUi } from '../state/ui.ts';
import { openSelectionMenu } from '../timeline/menus.tsx';
import { timelineView } from '../timeline/view.ts';
import { layerOpen } from '../ui/layers.ts';
import { addMarker, duplicateSelection, jumpKey, removeSelection, splitAtPlayhead, toggleKey } from './actions.ts';
import { copySelection, openPasteLook, paste } from './clipboard.ts';
import { comboOf, commandFor, keyText, type CommandId } from './keymap.ts';
import { clearRange, jumpEdit, markClip, markRange, moveLayer, removePicked, selectAll, splitAll, toggleRipple, toggleSnap, trimToPlayhead } from './timeline-edit.ts';

/** Sebagian jendela disimpan di panelnya sendiri, bukan di `dialog`, jadi yang dilihat adalah semua lapisan yang terbuka. */
const covered = () => !!useUi.getState().dialog || layerOpen();
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.matches('textarea, select, input:not([type=range]):not([type=checkbox]):not([type=color])'));
const step = (n: number) => player.step(n);
const second = () => Math.round(player.project?.canvas.fps ?? 30);
const goTo = (t: number) => { player.pause(); player.seek(t); };

/** K dulu memasang keyframe. Yang masih terbiasa diberi tahu sekali saja. */
function stop() {
  player.pause();
  try { if (localStorage.getItem('editor360.k-moved')) return; localStorage.setItem('editor360.k-moved', '1'); } catch { return; }
  toast(`Tombol K sekarang untuk berhenti. Keyframe dipasang dengan ${keyText('key')}. Gaya pintasan bisa dipilih di daftar pintasan (?).`, { key: 'k-moved', ms: 9000 });
}

const RUN: Record<CommandId, (e: KeyboardEvent) => void> = {
  play: (e) => { if (e.repeat) return; (e.target as HTMLElement).blur?.(); player.toggle(); },
  back: (e) => { if (!e.repeat) player.shuttle(-1); }, stop, forward: (e) => { if (!e.repeat) player.shuttle(1); },
  frameBack: () => step(-1), frameNext: () => step(1), secondBack: () => step(-second()), secondNext: () => step(second()),
  prevEdit: () => jumpEdit(-1), nextEdit: () => jumpEdit(1), home: () => goTo(0), end: () => goTo(player.duration),
  split: splitAtPlayhead, splitAll, trimStart: () => trimToPlayhead('start'), trimEnd: () => trimToPlayhead('end'), remove: removeSelection, removeKeep: () => removePicked(true), ripple: toggleRipple, snap: toggleSnap,
  selectAll, copy: () => { copySelection(); }, cut: () => { if (copySelection(true)) removePicked(); }, paste, pasteLook: openPasteLook, duplicate: duplicateSelection,
  deselect: () => { if (useUi.getState().looking) stopLook(); else select(null); }, menu: openSelectionMenu,
  markIn: () => markRange('in'), markOut: () => markRange('out'), markClip, clearRange, marker: addMarker, key: toggleKey, prevKey: () => jumpKey(-1), nextKey: () => jumpKey(1),
  group: makeGroup, ungroup: breakGroup, layerUp: () => moveLayer('up'), layerDown: () => moveLayer('down'), zoomIn: () => timelineView.zoom(1.4), zoomOut: () => timelineView.zoom(1 / 1.4), fit: () => timelineView.fit(),
  // Dilepas di keyup di bawah.
  compare: () => useColor.setState({ held: true }), undo, redo, help: () => setUi({ dialog: 'shortcuts' }),
};
/** Ditahan pun hanya berlaku sekali: tanpa ini satu tekanan yang lama memotong atau menempel berkali-kali. */
const ONCE = new Set<CommandId>(['split', 'splitAll', 'trimStart', 'trimEnd', 'remove', 'removeKeep', 'copy', 'cut', 'paste', 'pasteLook', 'duplicate', 'marker', 'key', 'markIn', 'markOut', 'ripple', 'snap', 'menu', 'group', 'ungroup']);

export function useShortcuts() {
  useEffect(() => {
    let menuAt = 0;
    const down = (e: KeyboardEvent) => {
      if (typing(e.target) || covered()) return;
      const id = commandFor(comboOf(e), useUi.getState().keys);
      if (!id) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      // Panah pada penggeser dan pemilih tetap milik kontrol itu sendiri.
      if (e.key.startsWith('Arrow') && el?.matches('input, [role=slider], [role=radio]')) return;
      // Kepala trek dan tombol lain punya menunya sendiri.
      if (id === 'menu') { if (el?.closest('.tl-head, [data-menu]')) return; menuAt = performance.now(); }
      // Teks yang sedang diblok di layar disalin seperti biasa.
      if (id === 'copy' && !getSelection()?.isCollapsed) return;
      e.preventDefault();
      if (e.repeat && ONCE.has(id)) return;
      RUN[id](e);
    };
    // Spasi pada tombol yang sedang fokus tidak boleh ikut menekan tombol itu.
    const up = (e: KeyboardEvent) => { useColor.setState({ held: false }); if (e.key === ' ' && !typing(e.target) && !covered()) e.preventDefault(); };
    // Tombol Menu juga mengirim "contextmenu"; menunya sudah dibuka oleh pintasan di atas.
    const context = (e: MouseEvent) => { if (performance.now() - menuAt < 600) { e.preventDefault(); e.stopPropagation(); } };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('contextmenu', context, true);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('contextmenu', context, true); };
  }, []);
}
