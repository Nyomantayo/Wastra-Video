import { GripHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { screenToAngles } from '../../../shared/camera.ts';
import { clamp } from '../../../shared/math.ts';
import { player } from '../engine/player.ts';
import { currentClip } from '../lib/actions.ts';
import { nearestTurn, setCameraOps } from '../lib/camera-edit.ts';
import { commitDraft, select, setDraft, useEditor } from '../state/editor.ts';
import { track } from '../ui/drag.ts';
import { viewAt } from './look.ts';

const W = 384, H = 192;
const CORNERS = ['top left', 'top right', 'bottom right', 'bottom left'] as const;
type Corner = (typeof CORNERS)[number];
const KEY = 'editor360.minimap';
const savedCorner = (): Corner => CORNERS.find((c) => c === localStorage.getItem(KEY)) ?? 'top left';
/** Pegangan yang tidak boleh tertutup peta. */
const HANDLES = '.select-box:not([hidden]), .censor-box:not([hidden])', ROOM = 34;

/** Panorama utuh dengan bingkai pandangan kamera; klik untuk langsung mengarahkan kamera ke titik itu. */
export function MiniMap({ size }: { size: { w: number; side: number; below: number } }) {
  const [corner, setCorner] = useState(savedCorner), [y, x] = corner.split(' ') as ['top' | 'bottom', 'left' | 'right'], outside = size.side > 170;
  const style = { [x]: outside ? 12 : size.side + 10, [y]: outside ? 12 : size.below + 10, width: outside ? Math.min(200, size.side - 24) : clamp(size.w * 0.22, 120, 200) };
  const pano = useRef<HTMLCanvasElement>(null), lines = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    player.setMinimap(pano.current!.getContext('2d'));
    const ctx = lines.current!.getContext('2d')!;
    const off = player.onFrame(() => {
      const c = currentClip();
      box.current!.hidden = !c?.is360;
      if (!c?.is360) return;
      const el = box.current!, m = el.getBoundingClientRect(), chosen = el.parentElement!.querySelector(HANDLES)?.getBoundingClientRect();
      el.dataset.back = chosen && chosen.left - ROOM < m.right && chosen.right + ROOM > m.left && chosen.top - ROOM < m.bottom && chosen.bottom + ROOM > m.top ? '1' : '';
      const cam = viewAt(c), { width, height } = player.project!.canvas, long = Math.max(width, height), ax = width / long, ay = height / long;
      ctx.clearRect(0, 0, W, H);
      ctx.beginPath();
      const STEPS = 24;
      let last = 0;
      const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
      for (let side = 0; side < 4; side++) for (let i = side ? 1 : 0; i <= STEPS; i++) {
        const [x0, y0] = corner[side]!, [x1, y1] = corner[side + 1]!, k = i / STEPS;
        const a = screenToAngles((x0 + (x1 - x0) * k) * ax, (y0 + (y1 - y0) * k) * ay, cam), x = (a.yaw / 360 + 0.5) * W, y = (0.5 - a.pitch / 180) * H;
        // Garis yang melewati tepi panorama diputus supaya tidak melintang.
        if ((side === 0 && i === 0) || Math.abs(x - last) > W / 2) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        last = x;
      }
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgb(0 0 0 / 55%)'; ctx.stroke();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#f2b632'; ctx.stroke();
    });
    player.invalidate();
    return () => { off(); player.setMinimap(null); };
  }, []);
  const aim = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const c = currentClip();
    if (e.button !== 0 || !c || player.keepAlive) return;
    player.pause();
    const r = e.currentTarget.getBoundingClientRect();
    const set = (x: number, y: number) => setDraft(setCameraOps(c.clip, c.source, {
      yaw: nearestTurn(((x - r.left) / r.width - 0.5) * 360, viewAt(c).yaw),
      pitch: clamp((0.5 - (y - r.top) / r.height) * 180, -90, 90),
    }));
    set(e.clientX, e.clientY);
    track(e, (_x, _y, m) => set(m.clientX, m.clientY), () => { commitDraft(); if (useEditor.getState().selection?.id !== c.clip.id) select({ kind: 'clip', id: c.clip.id }); });
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const el = box.current!, room = el.parentElement!.getBoundingClientRect(), put = (c: Corner) => { setCorner(c); try { localStorage.setItem(KEY, c); } catch { /* penyimpanan penuh */ } };
    track(e, (dx, dy) => { el.style.transform = `translate(${dx}px, ${dy}px)`; }, (moved) => {
      const r = el.getBoundingClientRect();
      el.style.transform = '';
      if (moved) put(`${r.top + r.height / 2 < room.top + room.height / 2 ? 'top' : 'bottom'} ${r.left + r.width / 2 < room.left + room.width / 2 ? 'left' : 'right'}`);
      else put(CORNERS[(CORNERS.indexOf(corner) + 1) % 4]!);
      player.invalidate();
    });
  };
  return (
    <div className="minimap" ref={box} hidden style={style} data-tip="Klik untuk mengarahkan kamera" onPointerDown={aim}>
      <canvas ref={pano} width={W} height={H} /><canvas ref={lines} width={W} height={H} />
      <button type="button" className="grip" aria-label="Pindahkan peta ke sudut lain" data-tip="Geser ke sudut lain" onPointerDown={move}><GripHorizontal size={14} /></button>
    </div>
  );
}
