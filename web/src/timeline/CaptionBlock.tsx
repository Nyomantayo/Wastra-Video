import { ListVideo, Pencil, Scissors, Trash2 } from 'lucide-react';
import { memo, useState, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { CaptionItem } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { MIN_CAPTION } from '../features/captions/edit.ts';
import { removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { commit, commitDraft, select, setDraft, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { track } from '../ui/drag.ts';
import { cx } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { InlineText } from './InlineText.tsx';
import { clearHints, PAD, snapDelta, snapPoints } from './layout.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Satu teks otomatis: digeser, dipotong di ujungnya, atau diketik ulang di tempat. Tidak bisa menimpa tetangganya. */
export const CaptionBlock = memo(function CaptionBlock({ c, zoom, min, max }: { c: CaptionItem; zoom: number; min: number; max: number }) {
  const on = useEditor((s) => s.selection?.kind === 'caption' && s.selection.id === c.id), [editing, setEditing] = useState(false);
  const width = Math.max(4, (c.end - c.start) * zoom - 1);
  const act = (what: 'move' | 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    e.stopPropagation();
    if (!on) select({ kind: 'caption', id: c.id });
    const points = [...snapPoints(useEditor.getState().project!, c.id), min, ...(max < Infinity ? [max] : [])], edges = what === 'move' ? [c.start, c.end] : [what === 'left' ? c.start : c.end];
    track(e, (dx) => {
      const dt = snapDelta(points, edges, dx / zoom);
      let { start, end } = c;
      if (what === 'move') { const d = clamp(dt, min - c.start, max - c.end); start += d; end += d; }
      else if (what === 'left') start = clamp(c.start + dt, min, c.end - MIN_CAPTION);
      else end = clamp(c.end + dt, c.start + MIN_CAPTION, max);
      // Waktu tiap kata ikut bergeser; bila ada kata yang jadi di luar teksnya, waktunya dihitung ulang.
      const words = c.wordStarts?.map((t) => r3(what === 'move' ? t + start - c.start : t)) ?? [], fits = words.every((t) => t >= start - 0.05 && t < end);
      setDraft([{ op: 'caption.update', id: c.id, patch: { start: r3(start), end: r3(end), wordStarts: fits ? words : [] } }]);
    }, (moved) => {
      clearHints();
      if (moved) commitDraft();
      else if (what === 'move') { player.pause(); player.seek(c.start + 0.01); }
    });
  };
  const done = (text: string | null) => { setEditing(false); if (text && text !== c.text) commit([{ op: 'caption.update', id: c.id, patch: { text } }]); };
  return (
    <div className={cx('item caption', on && 'on', editing && 'editing')} style={{ left: c.start * zoom + PAD, width }} title={editing ? undefined : c.text} onPointerDown={editing ? (e) => e.stopPropagation() : act('move')} onDoubleClick={() => setEditing(true)}
      onContextMenu={(e) => { select({ kind: 'caption', id: c.id }); openMenu(e, [
        { label: 'Ubah tulisan', icon: Pencil, run: () => setEditing(true) },
        { label: 'Potong di playhead', icon: Scissors, keys: 'S', run: splitAtPlayhead },
        { label: 'Buka daftar teks', icon: ListVideo, run: () => setUi({ tab: 'captions' }) },
        'line',
        { label: 'Hapus', icon: Trash2, keys: 'Delete', danger: true, run: removeSelection },
      ]); }}>
      {width > 16 && <span className="item-name ellipsis">{c.text}</span>}
      {editing ? <InlineText label="Tulisan" value={c.text} max={500} onDone={done} /> : <><i className="trim l" onPointerDown={act('left')} /><i className="trim r" onPointerDown={act('right')} /></>}
    </div>
  );
});
