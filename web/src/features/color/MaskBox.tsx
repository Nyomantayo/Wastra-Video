/** Batas area warna di preview: geser isinya untuk memindahkan, tarik titiknya untuk mengubah ukuran, kemiringan, dan kelembutan. */
import { useEffect, useRef, type PointerEvent } from 'react';
import { cameraAt } from '../../../../shared/camera.ts';
import { lineOutline, maskActive, maskOutline } from '../../../../shared/mask.ts';
import { clamp } from '../../../../shared/math.ts';
import type { Mask } from '../../../../shared/project.ts';
import { pointAt } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { currentClip, type Current } from '../../lib/actions.ts';
import { shiftKeys } from '../../lib/places.ts';
import { commitDraft, setDraft } from '../../state/editor.ts';
import { track } from '../../ui/drag.ts';
import { toScreen, toSpot } from '../smart/place.ts';
import { maskOps, useColor } from './state.ts';

type Point = { x: number; y: number } | null;
type Knob = 'right' | 'bottom' | 'turn';
interface Shape { edge: Point[]; inner: Point[][]; closed: boolean; mid: Point; knobs: Partial<Record<Knob, Point>> }

function chosen(): { c: Current; m: Mask } | null {
  const at = useColor.getState().mask, c = currentClip();
  if (!at || c?.clip.id !== at.clip || !c.media) return null;
  const m = c.clip.masks.find((x) => x.id === at.mask);
  return m ? { c, m } : null;
}
/** Semua titik gambar batas area pada layar W x H. Bagian di luar pandangan bernilai null. */
function shapeOf(c: Current, m: Mask, W: number, H: number): Shape | null {
  if (m.shape === 'all' || !maskActive(m, c.source)) return null;
  const t = c.source, wide = c.is360, tall = c.media!.height / c.media!.width, on = (list: { yaw: number; pitch: number }[]): Point[] => list.map((p) => toScreen(c, { ...p, size: 1 }, W, H));
  if (m.shape !== 'line') {
    const edge = on(maskOutline(m, t, wide, tall)), i = m.shape === 'box' ? [18, 30, 6] : [0, 16, 48], mid = toScreen(c, { ...pointAt(m.keys, t), size: 1 }, W, H), top = edge[i[2]!];
    // Titik pemutar sedikit di luar tepi atas.
    const far = top && mid ? Math.hypot(top.x - mid.x, top.y - mid.y) || 1 : 1, turn = top && mid ? { x: top.x + ((top.x - mid.x) / far) * 24, y: top.y + ((top.y - mid.y) / far) * 24 } : null;
    // Di dalam garis putus-putus koreksinya berlaku penuh; sama dengan hitungan di shared/mask.ts.
    const fade = Math.min(m.width, m.height) * m.soft, core = m.shape === 'box' ? maskOutline({ ...m, width: Math.max(0.01, m.width - fade), height: Math.max(0.01, m.height - fade) }, t, wide, tall) : maskOutline(m, t, wide, tall, Math.max(0.001, 1 - m.soft));
    return { edge, inner: m.soft > 0.03 ? [on(core)] : [], closed: true, mid, knobs: { right: edge[i[0]!] ?? null, bottom: edge[i[1]!] ?? null, turn } };
  }
  const span = wide ? 179 : 90, edge = on(lineOutline(m, t, wide, tall, 0, span)), half = m.height / 2, up = on(lineOutline(m, t, wide, tall, half, span)), down = on(lineOutline(m, t, wide, tall, -half, span));
  // Pada video 360 garisnya mengelilingi penonton: pegangannya diletakkan di bagian yang sedang terlihat.
  const seen = edge.map((p, i) => ({ p, i })).filter((q) => q.p && q.p.x > 0 && q.p.x < W && q.p.y > -H * 0.2 && q.p.y < H * 1.2), near = (x: number) => seen.reduce<(typeof seen)[number] | null>((a, q) => (!a || Math.abs(q.p!.x - x) < Math.abs(a.p!.x - x) ? q : a), null);
  const mid = near(W * 0.5), side = near(W * 0.8);
  return { edge, inner: [up, down], closed: false, mid: mid?.p ?? null, knobs: { bottom: mid ? down[mid.i] ?? null : null, turn: side?.p ?? null } };
}
/** Titik-titik menjadi garis SVG; lompatan karena bagian di luar pandangan memutus garisnya. */
function path(list: Point[], closed: boolean): string {
  let d = '', pen = false;
  for (const p of list) { if (!p) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`; pen = true; }
  return closed && list.every(Boolean) ? `${d}Z` : d;
}

export function MaskBox() {
  const on = useColor((s) => s.mask !== null), ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!on) return;
    const place = () => {
      const svg = ref.current, host = svg?.parentElement, x = chosen();
      if (!svg || !host) return;
      const W = host.clientWidth, H = host.clientHeight, s = x && !player.playing ? shapeOf(x.c, x.m, W, H) : null;
      svg.toggleAttribute('hidden', !s);
      if (!s) return;
      svg.dataset.closed = s.closed ? '1' : '';
      const set = (name: string, d: string) => svg.querySelectorAll(`[data-part="${name}"]`).forEach((el) => el.setAttribute('d', d));
      set('edge', path(s.edge, s.closed));
      set('inner', s.inner.map((l) => path(l, s.closed)).join(''));
      svg.querySelectorAll<SVGCircleElement>('circle').forEach((el) => {
        const p = el.dataset.knob === 'mid' ? s.mid : s.knobs[el.dataset.knob as Knob];
        el.toggleAttribute('hidden', !p);
        if (p) { el.setAttribute('cx', p.x.toFixed(1)); el.setAttribute('cy', p.y.toFixed(1)); }
      });
    };
    place();
    const off = player.onFrame(place), watch = new ResizeObserver(place);
    watch.observe(ref.current!.parentElement!);
    return () => { off(); watch.disconnect(); };
  }, [on]);
  if (!on) return null;

  const begin = (e: PointerEvent<SVGElement>) => {
    e.stopPropagation();
    const x = chosen(), host = ref.current!.parentElement!, W = host.clientWidth, H = host.clientHeight;
    if (e.button !== 0 || !x) return null;
    player.pause();
    const r = host.getBoundingClientRect();
    return { ...x, W, H, x0: e.clientX - r.left, y0: e.clientY - r.top, shape: shapeOf(x.c, x.m, W, H) };
  };
  const done = (moved: boolean) => { if (moved) commitDraft(); };
  const move = (e: PointerEvent<SVGElement>) => {
    const b = begin(e);
    if (!b) return;
    const { c, m, W, H } = b, now = pointAt(m.keys, c.source), grab = toSpot(c, b.x0, b.y0, W, H), from = m.shape === 'line' ? null : toScreen(c, { ...now, size: 1 }, W, H);
    track(e, (dx, dy) => {
      const to = from ? toSpot(c, from.x + dx, from.y + dy, W, H) : toSpot(c, b.x0 + dx, b.y0 + dy, W, H);
      // Garis langit pada video 360 hanya naik dan turun: ke kiri dan kanan ia memang mengelilingi penonton.
      const spot = from ? to : { yaw: c.is360 ? now.yaw : now.yaw + to.yaw - grab.yaw, pitch: now.pitch + to.pitch - grab.pitch };
      setDraft(maskOps(c.clip, m.id, { keys: shiftKeys(m.keys, c.source, spot, c.is360) }));
    }, done);
  };
  const pull = (knob: Knob) => (e: PointerEvent<SVGElement>) => {
    const b = begin(e), mid = b?.shape?.mid, start = b?.shape?.knobs[knob];
    if (!b || !mid || !start) return;
    const { c, m } = b, max = c.is360 ? (m.shape === 'line' ? 120 : 340) : 200, len = Math.hypot(start.x - mid.x, start.y - mid.y) || 1, ux = (start.x - mid.x) / len, uy = (start.y - mid.y) / len, r1 = (v: number) => Math.round(v * 10) / 10;
    track(e, (dx, dy) => {
      const x = start.x + dx - mid.x, y = start.y + dy - mid.y;
      if (knob === 'turn') {
        const d = ((Math.atan2(y, x) - Math.atan2(uy, ux)) * 180) / Math.PI, turn = ((m.turn + d + 540) % 360) - 180;
        // Mendekati lurus: dibantu tepat lurus.
        setDraft(maskOps(c.clip, m.id, { turn: Math.abs(turn) < 1.5 ? 0 : Math.round(turn) }));
        return;
      }
      const k = Math.max(4, x * ux + y * uy) / len;
      setDraft(maskOps(c.clip, m.id, knob === 'right' ? { width: r1(clamp(m.width * k, 1, max)) } : { height: r1(clamp(m.height * k, 1, max)) }));
    }, done);
  };
  return (
    <svg ref={ref} className="mask-box" aria-hidden="true">
      <path data-part="edge" className="hit" onPointerDown={move} />
      <path data-part="inner" className="inner" /><path data-part="edge" className="under" /><path data-part="edge" className="edge" />
      <circle data-knob="mid" className="mid" r={4} onPointerDown={move} />
      <circle data-knob="right" r={7} onPointerDown={pull('right')} /><circle data-knob="bottom" r={7} onPointerDown={pull('bottom')} /><circle data-knob="turn" className="turn" r={6} onPointerDown={pull('turn')} />
    </svg>
  );
}
/** Lebar pandangan sekarang, untuk ukuran awal area baru. */
export const viewWidth = (c: Current) => (c.is360 ? cameraAt(c.clip.camera, c.source).fov : 100);
