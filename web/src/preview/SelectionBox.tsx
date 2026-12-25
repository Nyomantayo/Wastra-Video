import { RotateCw } from 'lucide-react';
import { useEffect, useRef, type PointerEvent } from 'react';
import { clamp, DEG, wrapDeg } from '../../../shared/math.ts';
import { player } from '../engine/player.ts';
import { poseNow, poseOps } from '../lib/overlay-keys.ts';
import { commitDraft, setDraft, useEditor } from '../state/editor.ts';
import { track } from '../ui/drag.ts';

/** Kotak pilihan di atas teks/gambar; posisinya mengikuti frame yang baru digambar. */
export function SelectionBox() {
  const id = useEditor((s) => (s.selection?.kind === 'overlay' ? s.selection.id : null)), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!id) return;
    const place = () => {
      const el = ref.current, b = player.boxes.get(id), canvas = el?.parentElement?.querySelectorAll('canvas')[1];
      if (!el || !canvas) return;
      el.hidden = !b;
      if (!b) return;
      el.style.left = `${(b.x / canvas.width) * 100}%`;
      el.style.top = `${(b.y / canvas.height) * 100}%`;
      el.style.width = `${(b.width / canvas.width) * 100}%`;
      el.style.height = `${(b.height / canvas.height) * 100}%`;
      el.style.transform = b.turn ? `rotate(${b.turn}deg)` : '';
      // Pegangan putar pindah ke bawah bila kotaknya dekat tepi atas layar.
      el.dataset.low = b.y / canvas.height < 0.12 ? '1' : '';
    };
    place();
    return player.onFrame(place);
  }, [id]);
  if (!id) return null;

  const resize = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const o = useEditor.getState().project?.overlays.find((x) => x.id === id);
    if (!o) return;
    const r = ref.current!.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const from = Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)), { scale } = poseNow(o);
    player.pause();
    track(e, (_dx, _dy, m) => {
      const k = Math.hypot(m.clientX - cx, m.clientY - cy) / from;
      if (o.keys.length) { setDraft(poseOps(o, { scale: scale * k })); return; }
      const patch = o.type === 'text' ? { size: Math.round(clamp(o.size * k, 0.01, 0.5) * 1e4) / 1e4 } : { width: Math.round(clamp(o.width * k, 0.05, o.type === 'video' ? 1 : 2) * 1e4) / 1e4 };
      setDraft([{ op: 'overlay.update', id, patch }]);
    }, (moved) => { if (moved) commitDraft(); });
  };
  const turn = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const o = useEditor.getState().project?.overlays.find((x) => x.id === id);
    if (!o) return;
    const r = ref.current!.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, angle = (x: number, y: number) => Math.atan2(y - cy, x - cx) / DEG, from = angle(e.clientX, e.clientY), { rotation } = poseNow(o);
    player.pause();
    track(e, (_dx, _dy, m) => {
      const free = wrapDeg(rotation + angle(m.clientX, m.clientY) - from), step = Math.round(free / 45) * 45;
      // Menempel di kelipatan 45 derajat; Shift untuk putaran bebas.
      setDraft(poseOps(o, { rotation: !m.shiftKey && Math.abs(free - step) < 4 ? step : Math.round(free * 10) / 10 }));
    }, (moved) => { if (moved) commitDraft(); });
  };
  return (
    <div ref={ref} className="select-box" hidden>
      {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} className={c} onPointerDown={resize} />)}
      <button type="button" className="turn" tabIndex={-1} aria-label="Putar" data-tip="Geser untuk memutar" onPointerDown={turn}><RotateCw size={12} /></button>
    </div>
  );
}
