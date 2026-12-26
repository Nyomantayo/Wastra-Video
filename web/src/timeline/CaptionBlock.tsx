import { ListVideo, Pencil } from 'lucide-react';
import { memo, useState, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { CaptionItem } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { MIN_CAPTION } from '../features/captions/edit.ts';
import { commit, commitDraft, setDraft, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { cx } from '../ui/kit.tsx';
import { companions, dragTimeline, groupEdges, press, refuseDrag, settlePress } from './drag.ts';
import { InlineText } from './InlineText.tsx';
import { clearHints, PAD, snapDelta, snapPoints } from './layout.ts';
import { blockMenu } from './menus.tsx';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Satu teks otomatis: digeser, dipotong di ujungnya, atau diketik ulang di tempat. Tidak bisa menimpa tetangganya. */
export const CaptionBlock = memo(function CaptionBlock({ c, zoom, min, max, lane, locked }: { c: CaptionItem; zoom: number; min: number; max: number; lane: number; locked: boolean }) {
  const on = useEditor((s) => s.chosen.has(c.id)), [editing, setEditing] = useState(false);
  const width = Math.max(3, (c.end - c.start) * zoom - 1), height = lane - (lane < 30 ? 4 : 6);
  const act = (what: 'move' | 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    e.stopPropagation();
    if (!press(e, { kind: 'caption', id: c.id })) return;
    if (locked) return refuseDrag(e);
    const project = useEditor.getState().project!, group = what === 'move' ? companions(c.id) : null;
    if (group) {
      const near = snapPoints(project, group), { edges: all, first } = groupEdges(project, group);
      dragTimeline(e, (dx) => setDraft([{ op: 'items.move', ids: [...group], by: Math.max(-first, snapDelta(near, all, dx / zoom)) }]), (moved) => { clearHints(); if (moved) commitDraft(); else settlePress({ kind: 'caption', id: c.id }); });
      return;
    }
    const points = [...snapPoints(project, c.id), min, ...(max < Infinity ? [max] : [])], edges = what === 'move' ? [c.start, c.end] : [what === 'left' ? c.start : c.end];
    dragTimeline(e, (dx) => {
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
      else if (what === 'move') { settlePress({ kind: 'caption', id: c.id }); player.pause(); player.seek(c.start + 0.01); }
    });
  };
  const done = (text: string | null) => { setEditing(false); if (text && text !== c.text) commit([{ op: 'caption.update', id: c.id, patch: { text } }]); };
  return (
    <div className={cx('item caption', on && 'on', editing && 'editing', locked && 'locked')} style={{ left: c.start * zoom + PAD, width, top: (lane - height) / 2, height, lineHeight: `${height}px` }} data-id={c.id} title={editing ? undefined : c.text} onPointerDown={editing ? (e) => e.stopPropagation() : act('move')} onDoubleClick={() => { if (!locked) setEditing(true); }}
      onContextMenu={(e) => blockMenu(e, 'caption', c.id, [
        { label: 'Ubah tulisan', icon: Pencil, disabled: locked, run: () => setEditing(true) },
        { label: 'Buka daftar teks', icon: ListVideo, run: () => setUi({ tab: 'captions' }) },
        'line',
      ])}>
      {width > 16 && <span className="item-name ellipsis">{c.text}</span>}
      {editing ? <InlineText label="Tulisan" value={c.text} max={500} onDone={done} /> : !locked && width > 12 && <><i className="trim l" onPointerDown={act('left')} /><i className="trim r" onPointerDown={act('right')} /></>}
    </div>
  );
});
