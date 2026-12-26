import { RotateCw } from 'lucide-react';
import { useEffect, useRef, type PointerEvent } from 'react';
import { clamp, DEG, wrapDeg } from '../../../shared/math.ts';
import type { OpInput } from '../../../shared/ops.ts';
import type { Overlay } from '../../../shared/project.ts';
import { isStroke } from '../../../shared/shapes.ts';
import { player } from '../engine/player.ts';
import { pickedOverlays, scaleOps } from '../features/titles/groups.ts';
import { frameOf } from '../features/titles/snap.ts';
import { poseNow, poseOps } from '../lib/overlay-keys.ts';
import { commitDraft, setDraft, useEditor } from '../state/editor.ts';
import { cx } from '../ui/kit.tsx';
import { track } from '../ui/drag.ts';

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
type Edge = 'n' | 'e' | 's' | 'w';

/** Kotak pilihan di atas teks, bentuk, gambar, atau satu grup; posisinya mengikuti frame yang baru digambar. */
export function SelectionBox() {
  const main = useEditor((s) => (s.selection?.kind === 'overlay' ? s.selection.id : null)), picked = useEditor((s) => s.picked), many = picked.length > 1 && picked.every((x) => x.kind === 'overlay');
  const id = many || picked.length === 1 ? main : null, ref = useRef<HTMLDivElement>(null), o = useEditor((s) => (id ? s.project!.overlays.find((x) => x.id === id) : undefined));
  useEffect(() => {
    if (!id) return;
    const ids = new Set(picked.map((x) => x.id));
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const c = player.size, one = many ? undefined : player.boxes.get(id), f = many ? frameOf(ids) : null;
      const b = one ? { x: one.x / c.width, y: one.y / c.height, w: one.width / c.width, h: one.height / c.height, turn: one.turn } : f ? { x: f.x0, y: f.y0, w: f.x1 - f.x0, h: f.y1 - f.y0, turn: 0 } : null;
      el.hidden = !b;
      if (!b) return;
      el.style.left = `${b.x * 100}%`; el.style.top = `${b.y * 100}%`; el.style.width = `${b.w * 100}%`; el.style.height = `${b.h * 100}%`;
      el.style.transform = b.turn ? `rotate(${b.turn}deg)` : '';
      // Pegangan putar pindah ke bawah bila kotaknya dekat tepi atas layar.
      el.dataset.low = b.y < 0.12 ? '1' : '';
      // Pegangan tepi disembunyikan pada kotak kecil supaya tidak saling menutupi.
      el.dataset.small = el.offsetWidth < 44 || el.offsetHeight < 30 ? '1' : '';
      // Ujung garis lengkung tidak berada di tengah tinggi kotaknya.
      const x = many ? undefined : useEditor.getState().project?.overlays.find((y) => y.id === id);
      el.style.setProperty('--end', `${x?.type === 'shape' ? (x.bend * el.offsetWidth) / 2 : 0}px`);
    };
    place();
    return player.onFrame(place);
  }, [id, many, picked]);
  if (!id || !o) return null;

  const current = () => useEditor.getState().project?.overlays.find((x) => x.id === id);
  const screen = () => ref.current!.parentElement!.getBoundingClientRect();
  const finish = (moved: boolean) => { if (moved) commitDraft(); };
  const send = (x: Overlay, patch: Record<string, unknown>, at: { x: number; y: number; rotation?: number } | null) => {
    const base = at && !x.anchor ? poseOps(x, at)[0] as Extract<OpInput, { op: 'overlay.update' }> : null;
    setDraft([{ op: 'overlay.update', id, patch: { ...base?.patch, ...patch } } as OpInput]);
  };
  const resize = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = current(), list = pickedOverlays(), f = many ? frameOf(new Set(list.map((y) => y.id))) : null;
    if (!x) return;
    const r = ref.current!.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2, from = Math.max(8, Math.hypot(e.clientX - mx, e.clientY - my)), { scale } = poseNow(x);
    player.pause();
    track(e, (_dx, _dy, m) => {
      const k = Math.max(0.05, Math.hypot(m.clientX - mx, m.clientY - my) / from);
      if (f) { setDraft(scaleOps(list, k, (f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2)); return; }
      if (x.keys.length) { setDraft(poseOps(x, { scale: scale * k })); return; }
      const at = poseNow(x);
      // Teks yang tepinya dikunci tetap membesar dari tengah kotaknya.
      setDraft(scaleOps([x], k, x.type === 'text' && x.origin !== 'center' && !x.anchor ? (mx - screen().left) / screen().width : at.x, at.y));
    }, finish);
  };
  /** Tarik satu sisi: lebar atau tinggi bentuk berubah, sisi seberangnya diam. Pada teks: lebar baris. */
  const stretch = (edge: Edge) => (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = current();
    if (!x || (x.type !== 'shape' && x.type !== 'text')) return;
    const r = screen(), S = Math.min(r.width, r.height), pose = poseNow(x), a = pose.rotation * DEG, sx = edge === 'e' ? 1 : edge === 'w' ? -1 : 0, sy = edge === 's' ? 1 : edge === 'n' ? -1 : 0;
    player.pause();
    track(e, (dx, dy, m) => {
      const lx = dx * Math.cos(a) + dy * Math.sin(a), ly = dy * Math.cos(a) - dx * Math.sin(a), pull = lx * sx + ly * sy;
      if (x.type === 'text') { send(x, { maxWidth: r4(clamp(x.maxWidth + ((x.origin === 'center' ? 2 : 1) * pull) / r.width, 0.1, 1)) }, null); return; }
      const both = m.altKey ? 2 : 1, old = sx ? x.width : x.height, size = r4(clamp(old + (both * pull) / S / pose.scale, sx ? 0.02 : 0.005, 8)), move = both === 2 ? 0 : ((size - old) * pose.scale * S) / 2;
      send(x, sx ? { width: size } : { height: size }, { x: pose.x + ((sx * Math.cos(a) - sy * Math.sin(a)) * move) / r.width, y: pose.y + ((sx * Math.sin(a) + sy * Math.cos(a)) * move) / r.height });
    }, finish);
  };
  /** Tarik satu ujung garis atau panah; ujung lainnya diam. */
  const point = (end: 1 | -1) => (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = current();
    if (!x || x.type !== 'shape') return;
    const r = screen(), S = Math.min(r.width, r.height), pose = poseNow(x), a = pose.rotation * DEG, half = (x.width * pose.scale * S) / 2, low = x.bend * half, cx0 = pose.x * r.width - low * Math.sin(a), cy0 = pose.y * r.height + low * Math.cos(a);
    const px = cx0 - end * half * Math.cos(a), py = cy0 - end * half * Math.sin(a), qx = cx0 + end * half * Math.cos(a), qy = cy0 + end * half * Math.sin(a);
    player.pause();
    track(e, (dx, dy, m) => {
      let tx = qx + dx, ty = qy + dy;
      // Shift: hanya mendatar, tegak, atau miring 45 derajat.
      if (m.shiftKey) { const d = Math.hypot(tx - px, ty - py), g = (Math.round(Math.atan2(ty - py, tx - px) / (Math.PI / 4)) * Math.PI) / 4; tx = px + d * Math.cos(g); ty = py + d * Math.sin(g); }
      const length = Math.max(S * 0.02, Math.hypot(tx - px, ty - py)), turn = Math.atan2((ty - py) * end, (tx - px) * end), drop = (x.bend * length) / 2;
      send(x, { width: r4(clamp(length / S / pose.scale, 0.02, 8)) }, { x: ((px + tx) / 2 + drop * Math.sin(turn)) / r.width, y: ((py + ty) / 2 - drop * Math.cos(turn)) / r.height, rotation: Math.round((turn / DEG) * 10) / 10 });
    }, finish);
  };
  const turn = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = current();
    if (!x) return;
    const r = ref.current!.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2, angle = (ax: number, ay: number) => Math.atan2(ay - my, ax - mx) / DEG, from = angle(e.clientX, e.clientY), { rotation } = poseNow(x);
    player.pause();
    track(e, (_dx, _dy, m) => {
      const free = wrapDeg(rotation + angle(m.clientX, m.clientY) - from), step = Math.round(free / 45) * 45;
      // Menempel di kelipatan 45 derajat; Shift untuk putaran bebas.
      setDraft(poseOps(x, { rotation: !m.shiftKey && Math.abs(free - step) < 4 ? step : Math.round(free * 10) / 10 }));
    }, finish);
  };
  const line = !many && o.type === 'shape' && (o.shape === 'line' || o.shape === 'arrow'), edges: Edge[] = many || (o.type === 'shape' && o.shape === 'qr') ? [] : o.type === 'shape' && !line ? (isStroke(o.shape) && o.shape === 'underline' ? ['e', 'w'] : ['n', 'e', 's', 'w']) : o.type === 'text' ? ['e', 'w'] : [];
  return (
    <div ref={ref} className={cx('select-box', line && 'line', many && 'many')} hidden>
      {line ? ([-1, 1] as const).map((s) => <i key={s} className={s < 0 ? 'p0' : 'p1'} onPointerDown={point(s)} />) : <>
        {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} className={c} onPointerDown={resize} />)}
        {edges.map((c) => <i key={c} className={`edge ${c}`} onPointerDown={stretch(c)} />)}
      </>}
      {!many && <button type="button" className="turn" tabIndex={-1} aria-label="Putar" data-tip="Geser untuk memutar" onPointerDown={turn}><RotateCw size={12} /></button>}
    </div>
  );
}
