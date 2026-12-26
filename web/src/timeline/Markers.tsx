import { Bookmark, Flag, Pencil, Trash2 } from 'lucide-react';
import { memo, useMemo, useState, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { Marker } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { removeSelection } from '../lib/actions.ts';
import { clock } from '../lib/format.ts';
import { keyText } from '../lib/keymap.ts';
import { commit, commitDraft, select, setDraft, useEditor } from '../state/editor.ts';
import { cx } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { companions, dragTimeline, groupEdges, press, settlePress } from './drag.ts';
import { InlineText } from './InlineText.tsx';
import { clearHints, PAD, snapDelta, snapPoints, type View } from './layout.ts';

/** Penanda yang baru dibuat langsung bisa diberi nama. */
let fresh: string | null = null;
export const nameMarker = (id: string) => { fresh = id; };

/** Baris penanda: bab dan catatan sebagai bendera, ketukan musik sebagai garis kecil. */
export const Markers = memo(function Markers({ markers, zoom, view, onEmpty }: { markers: Marker[]; zoom: number; view: View; onEmpty: (e: PointerEvent<HTMLElement>) => void }) {
  const { beats, flags } = useMemo(() => ({ beats: markers.filter((m) => m.kind === 'beat'), flags: markers.filter((m) => m.kind !== 'beat') }), [markers]);
  const near = (t: number) => t * zoom + PAD > view.from - 200 && t * zoom + PAD < view.to;
  const path = beats.filter((m) => near(m.t)).map((m) => `M${(m.t * zoom + PAD).toFixed(1)} 11V18`).join('');
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left, hit = beats.reduce<Marker | null>((best, m) => { const d = Math.abs(m.t * zoom + PAD - x); return d < 6 && (!best || d < Math.abs(best.t * zoom + PAD - x)) ? m : best; }, null);
    select(null);
    // Klik di dekat ketukan melompat tepat ke ketukannya.
    if (hit && e.button === 0 && !player.keepAlive) { player.pause(); player.seek(hit.t); } else onEmpty(e);
  };
  return (
    <div className="marker-row">
      <span className="tl-head"><Bookmark size={13} />Penanda</span>
      <div className="marker-lane" onPointerDown={down}>
        {path && <svg aria-hidden><path d={path} /></svg>}
        {flags.map((m, i) => (near(m.t) || m.id === fresh) && <FlagMark key={m.id} m={m} zoom={zoom} room={(flags[i + 1]?.t ?? Infinity) - m.t} />)}
      </div>
    </div>
  );
});

function FlagMark({ m, zoom, room }: { m: Marker; zoom: number; room: number }) {
  const on = useEditor((s) => s.chosen.has(m.id)), [editing, setEditing] = useState(m.id === fresh);
  const drag = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    e.stopPropagation();
    if (!press(e, { kind: 'marker', id: m.id })) return;
    const group = companions(m.id);
    if (group) {
      const p = useEditor.getState().project!, near = snapPoints(p, group), { edges, first } = groupEdges(p, group);
      dragTimeline(e, (dx) => setDraft([{ op: 'items.move', ids: [...group], by: Math.max(-first, snapDelta(near, edges, dx / zoom)) }]), (moved) => { clearHints(); if (moved) commitDraft(); else settlePress({ kind: 'marker', id: m.id }); });
      return;
    }
    const points = snapPoints(useEditor.getState().project!, m.id);
    dragTimeline(e, (dx) => setDraft([{ op: 'marker.update', id: m.id, patch: { t: Math.round(Math.max(0, m.t + snapDelta(points, [m.t], dx / zoom)) * 1000) / 1000 } }]), (moved) => {
      clearHints();
      if (moved) commitDraft();
      else { player.pause(); player.seek(clamp(m.t, 0, player.duration)); }
    });
  };
  const done = (name: string | null) => { fresh = null; setEditing(false); if (name !== null && name !== m.name) commit([{ op: 'marker.update', id: m.id, patch: { name } }]); };
  const title = m.name || (m.kind === 'chapter' ? 'Bab' : 'Catatan');
  return (
    <div className={cx('flag', `m-${m.kind}`, on && 'on')} style={{ left: m.t * zoom + PAD, maxWidth: Number.isFinite(room) ? Math.max(12, room * zoom - 3) : undefined }} role="button" data-id={m.id} aria-label={`${m.kind === 'chapter' ? 'Bab' : 'Catatan'} ${m.name} di ${clock(m.t)}`} title={editing ? undefined : `${title} · ${clock(m.t)}`} onPointerDown={editing ? (e) => e.stopPropagation() : drag} onDoubleClick={() => setEditing(true)}
      onContextMenu={(e) => { select({ kind: 'marker', id: m.id }); openMenu(e, [
        { label: 'Ganti nama', icon: Pencil, run: () => setEditing(true) },
        { label: m.kind === 'chapter' ? 'Jadikan catatan' : 'Jadikan bab YouTube', icon: Flag, run: () => void commit([{ op: 'marker.update', id: m.id, patch: { kind: m.kind === 'chapter' ? 'note' : 'chapter' } }]) },
        'line',
        { label: 'Hapus', icon: Trash2, keys: keyText('remove'), danger: true, run: removeSelection },
      ]); }}>
      <Flag size={10} fill="currentColor" /><span className="ellipsis">{title}</span>
      {editing && <InlineText label="Nama penanda" value={m.name} max={200} placeholder="Nama penanda" onDone={done} />}
    </div>
  );
}

/** Garis tipis ketukan di atas semua trek; hanya saat jaraknya cukup lebar supaya tidak penuh garis. */
export function BeatLines({ markers, zoom, view }: { markers: Marker[]; zoom: number; view: View }) {
  const beats = useMemo(() => markers.filter((m) => m.kind === 'beat'), [markers]);
  if (beats.length < 2 || ((beats.at(-1)!.t - beats[0]!.t) / (beats.length - 1)) * zoom < 14) return null;
  return <>{beats.map((m) => { const x = m.t * zoom + PAD; return x > view.from && x < view.to && <i key={m.id} className="beat-line" style={{ left: x }} />; })}</>;
}
