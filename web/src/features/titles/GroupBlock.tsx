import { Layers } from 'lucide-react';
import { memo, type PointerEvent } from 'react';
import { clamp } from '../../../../shared/math.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import type { Overlay } from '../../../../shared/project.ts';
import type { Layer } from '../../../../shared/tracks.ts';
import { player } from '../../engine/player.ts';
import { commitDraft, selectMany, setDraft, togglePick, useEditor } from '../../state/editor.ts';
import { companions, dragTimeline, groupEdges, refuseDrag } from '../../timeline/drag.ts';
import { clearHints, PAD, snapDelta, snapPoints } from '../../timeline/layout.ts';
import { groupMenu } from '../../timeline/menus.tsx';
import { cx } from '../../ui/kit.tsx';
import { withGroup } from './groups.ts';

/** Isi teks pertama yang bermakna, untuk mengenali grup di timeline. */
export const groupLabel = (list: readonly Overlay[]) => list.flatMap((o) => (o.type === 'text' && o.text.replace(/[^\p{L}]/gu, '').length > 2 ? [o.text.replaceAll('*', '')] : []))[0] ?? list.find((o) => o.groupName)?.groupName ?? 'Grup';

/** Satu grup di timeline: satu blok yang digeser, dipanjangkan, dan dipindah lajurnya seperti teks biasa. */
export const GroupBlock = memo(function GroupBlock({ layer, zoom, top, lane, index, layers, locked }: { layer: Layer; zoom: number; top: number; lane: number; /** nomor lajur, 0 = paling bawah, dan banyaknya lajur */ index: number; layers: number; locked: boolean }) {
  const { items, start, duration } = layer, group = items[0]!.group!, end = start + duration, selected = useEditor((s) => s.chosen.has(items[0]!.id) && items.every((o) => s.chosen.has(o.id))), part = useEditor((s) => !selected && items.some((o) => s.chosen.has(o.id)));
  const left = start * zoom + PAD, width = Math.max(3, duration * zoom - 1), tiny = width < 12, height = lane - (lane < 30 ? 4 : 6);
  const all = () => selectMany(withGroup(items[0]!), { kind: 'overlay', id: items[0]!.id });
  const act = (what: 'move' | 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { picked, chosen, project } = useEditor.getState();
    if (e.ctrlKey || e.metaKey) { if (selected) for (const o of items) togglePick({ kind: 'overlay', id: o.id }); else selectMany([...picked, ...withGroup(items[0]!)]); return; }
    if (e.shiftKey && picked.length) { selectMany([...picked, ...withGroup(items[0]!)]); return; }
    if (!items.every((o) => chosen.has(o.id))) all();
    if (locked) return refuseDrag(e);
    const others = what === 'move' ? companions(items[0]!.id) : null, points = snapPoints(project!, others ?? new Set(items.map((o) => o.id))), { edges, first } = others ? groupEdges(project!, others) : { edges: [start, end], first: start };
    dragTimeline(e, (dx, dy) => {
      const dt = dx / zoom, ops: OpInput[] = [];
      if (what === 'move') {
        const alone = (others?.size ?? 0) <= items.length, rows = alone && Math.abs(dy) > lane * 0.6 ? Math.round(-dy / lane) : 0, by = rows && Math.abs(dx) < 8 ? 0 : Math.max(-first, snapDelta(points, edges, dt));
        ops.push({ op: 'items.move', ids: [...(others ?? items.map((o) => o.id))], by });
        const to = rows ? clamp(index + rows, -1, layers) : index;
        if (to !== index) ops.push({ op: 'overlay.order', id: items[0]!.id, lane: to });
      } else if (what === 'right') ops.push({ op: 'overlays.time', group, start, duration: Math.max(0.5, duration + snapDelta(points, [end], dt)) });
      else { const d = clamp(snapDelta(points, [start], dt), -start, duration - 0.5); ops.push({ op: 'overlays.time', group, start: start + d, duration: duration - d }); }
      setDraft(ops);
    }, (moved) => { clearHints(); if (moved) commitDraft(); else if (picked.length > items.length) all(); });
  };
  return (
    <div className={cx('item text group', selected && 'on', part && 'part', tiny && 'tiny', locked && 'locked')} style={{ left, width, top, height, lineHeight: `${height}px` }} data-id={items[0]!.id} data-group={group} title={tiny ? groupLabel(items) : undefined}
      onPointerDown={act('move')} onDoubleClick={() => { player.pause(); player.seek(start + Math.min(1, duration / 2)); }} onContextMenu={(e) => { if (!selected) all(); groupMenu(e); }}>
      {!tiny && <>
        <span className="item-name ellipsis tag"><Layers size={12} />{groupLabel(items)}</span>
        {!locked && <><i className="trim l" onPointerDown={act('left')} /><i className="trim r" onPointerDown={act('right')} /></>}
      </>}
    </div>
  );
});
