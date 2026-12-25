import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { useEditor } from '../../state/editor.ts';
import { track as drag } from '../../ui/drag.ts';
import type { Detected } from '../common/api.ts';
import { spotAt, stopPicking, suggest, track, trackable, useFollow } from './follow.ts';
import { boxToSpot, clickSize, toScreen, toSpot } from './place.ts';

/** Lapisan di atas preview: memilih objek, lalu lingkaran yang menunjukkan hasil pelacakan. */
export function StageTools() {
  const picking = useFollow((s) => s.picking), id = useEditor((s) => s.project?.id), mine = useFollow((s) => s.result?.projectId === id || !!s.target);
  useEffect(() => () => { stopPicking(); }, []);
  if (picking) return <Picker />;
  return mine ? <Ring /> : null;
}

function Picker() {
  const layer = useRef<HTMLDivElement>(null), found = useFollow((s) => s.suggestions), [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [marks, setMarks] = useState<{ item: Detected; x: number; y: number; r: number }[]>([]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopPicking(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  // Saran dicari ulang setelah playhead berhenti bergerak.
  useEffect(() => {
    let timer = 0;
    const off = player.onTime(() => { clearTimeout(timer); timer = window.setTimeout(() => void suggest(), 350); });
    return () => { off(); clearTimeout(timer); };
  }, []);
  useEffect(() => {
    const place = () => {
      const c = currentClip(), el = layer.current;
      if (!el || !trackable(c) || !found || found.mediaId !== c.media!.id || Math.abs(found.t - c.source) > 0.05) { setMarks([]); return; }
      const W = el.clientWidth, H = el.clientHeight, people = found.items.filter((i) => i.kind === 'person');
      // Wajah milik orang yang sudah ditandai tidak perlu ditandai dua kali.
      const items = [...people, ...found.items.filter((f) => f.kind === 'face' && !people.some((p) => Math.abs(p.yaw - f.yaw) < p.size / 2 && Math.abs(p.pitch - f.pitch) < p.size * 1.6))];
      setMarks(items.flatMap((item) => { const s = toScreen(c, item, W, H); return s && s.x > -20 && s.y > -20 && s.x < W + 20 && s.y < H + 20 ? [{ item, ...s }] : []; }));
    };
    place();
    return player.onFrame(place);
  }, [found]);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const r = layer.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    player.pause();
    const at = (m: { clientX: number; clientY: number }) => ({ x: Math.max(0, Math.min(r.width, m.clientX - r.left)), y: Math.max(0, Math.min(r.height, m.clientY - r.top)) });
    let end = { x, y };
    drag(e, (_dx, _dy, m) => { end = at(m); setRect({ x: Math.min(x, end.x), y: Math.min(y, end.y), w: Math.abs(end.x - x), h: Math.abs(end.y - y) }); }, (moved) => {
      setRect(null);
      const c = currentClip();
      if (!trackable(c)) return;
      if (moved && Math.abs(end.x - x) > 8 && Math.abs(end.y - y) > 8) { void track(c, boxToSpot(c, x, y, end.x, end.y, r.width, r.height)); return; }
      const hit = marks.filter((m) => Math.hypot(m.x - x, m.y - y) < Math.max(18, m.r)).sort((a, b) => a.r - b.r)[0];
      void track(c, hit ? { yaw: hit.item.yaw, pitch: hit.item.pitch, size: hit.item.size } : { ...toSpot(c, x, y, r.width, r.height), size: clickSize(c) });
    });
  };
  return (
    <div ref={layer} className="pick-layer" onPointerDown={down} onDoubleClick={(e) => e.stopPropagation()}>
      {marks.map((m, i) => <span key={i} className="pick-mark" style={{ left: m.x, top: m.y, width: m.r * 2, height: m.r * 2 }}><b>{m.item.kind === 'face' ? 'Wajah' : 'Orang'}</b></span>)}
      {rect && <i className="pick-box" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
      <div className="pick-help" onPointerDown={(e) => e.stopPropagation()}>
        <span>Klik objeknya, atau tarik kotak di sekelilingnya</span>
        <button type="button" onClick={stopPicking}>Batal <kbd>Esc</kbd></button>
      </div>
    </div>
  );
}

/** Lingkaran penunjuk objek; mengikuti frame yang baru digambar tanpa merender ulang React. */
function Ring() {
  const ref = useRef<HTMLDivElement>(null), result = useFollow((s) => s.result), target = useFollow((s) => s.target);
  useEffect(() => {
    const place = () => {
      const el = ref.current, host = el?.parentElement?.parentElement, c = currentClip();
      if (!el || !host) return;
      const mediaId = result?.mediaId, spot = !trackable(c) ? null : target ? (c.clip.id === target.clipId && Math.abs(c.source - target.t) < 0.05 ? target : null) : result && c.media!.id === mediaId ? spotAt(result, c.source) : null;
      const s = spot && c ? toScreen(c, spot, host.clientWidth, host.clientHeight) : null;
      el.hidden = !s;
      if (!s) return;
      el.style.transform = `translate(${s.x - s.r}px, ${s.y - s.r}px)`;
      el.style.width = el.style.height = `${s.r * 2}px`;
    };
    place();
    player.invalidate();
    return player.onFrame(place);
  }, [result, target]);
  return <div className="track-clip"><div ref={ref} className="track-ring" data-busy={target ? '' : undefined} hidden /></div>;
}
