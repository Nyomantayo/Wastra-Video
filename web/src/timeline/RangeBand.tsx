import type { PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { Range } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { clock } from '../lib/format.ts';
import { commitDraft, setDraft, useEditor } from '../state/editor.ts';
import { openMenu } from '../ui/Menu.tsx';
import { dragTimeline } from './drag.ts';
import { clearHints, PAD, snapDelta, snapPoints } from './layout.ts';
import { rangeMenu } from './menus.tsx';

/** Titik masuk dan keluar di penggaris; kedua ujungnya bisa diseret. */
export function RangeBand({ range, zoom }: { range: Range; zoom: number }) {
  const drag = (side: 'from' | 'to') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    e.stopPropagation();
    const points = snapPoints({ ...useEditor.getState().project!, range: null }, '');
    dragTimeline(e, (dx) => {
      const t = Math.round((range[side] + snapDelta(points, [range[side]], dx / zoom)) * 1000) / 1000;
      setDraft([{ op: 'project.update', range: side === 'from' ? { ...range, from: clamp(t, 0, range.to - 0.1) } : { ...range, to: Math.max(range.from + 0.1, t) } }]);
    }, (moved) => { clearHints(); if (moved) commitDraft(); else { player.pause(); player.seek(range[side]); } });
  };
  return (
    <div className="range" style={{ left: range.from * zoom + PAD, width: (range.to - range.from) * zoom }} title={`Bagian yang ditandai: ${clock(range.from)} sampai ${clock(range.to)}`} onContextMenu={(e) => openMenu(e, rangeMenu(player.time))}>
      <i className="l" aria-hidden onPointerDown={drag('from')} /><i className="r" aria-hidden onPointerDown={drag('to')} />
    </div>
  );
}
