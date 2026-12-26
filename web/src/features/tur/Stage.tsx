import { ArrowUp, Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Tour, TourPlace, TourSpot } from '../../../../shared/tour.ts';
import { clamp } from '../../../../shared/math.ts';
import { track } from '../../ui/drag.ts';
import { cx, Spinner } from '../../ui/kit.tsx';
import { aim, onScreen, Sphere, turn, zoom, type Look } from '../../viewer/sphere.ts';
import { photoUrl } from './api.ts';

/** Foto tempat yang sedang disusun. Latarnya diputar, titiknya diseret ke tempat yang ditunjuk. */
export function TourStage({ tour, place, saved, chosen, onChoose, onMove, onLook, reset }: {
  tour: Tour; place: TourPlace; /** tempat ini sudah tersimpan, jadi fotonya bisa diminta */ saved: boolean; chosen: string | null; /** naik = kembali ke arah awal */ reset: number;
  onChoose: (id: string | null) => void; onMove: (id: string, at: { yaw: number; pitch: number }, final: boolean) => void; onLook: (l: Look) => void;
}) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), sphere = useRef<Sphere | null>(null), [look, setLook] = useState<Look>(place.look), [size, setSize] = useState({ w: 1, h: 1 }), [state, setState] = useState<'wait' | 'soft' | 'ready' | 'bad'>('wait'), [error, setError] = useState(''), [live, setLive] = useState<{ id: string; yaw: number; pitch: number } | null>(null), source = photoUrl(tour.id, place);
  useEffect(() => {
    const c = canvas.current!, fit = () => { const r = box.current!.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1); c.width = Math.max(2, Math.round(r.width * k)); c.height = Math.max(2, Math.round(r.height * k)); setSize({ w: r.width, h: r.height }); }, watch = new ResizeObserver(fit);
    try { sphere.current = new Sphere(c); } catch (e) { setState('bad'); setError((e as Error).message); return; }
    fit(); watch.observe(box.current!);
    return () => { watch.disconnect(); sphere.current?.free(); sphere.current = null; };
  }, []);
  useEffect(() => { setLook(place.look); }, [place.id, reset]);
  useEffect(() => {
    if (!saved) return;
    let on = true;
    setState('wait'); setError('');
    const open = async (url: string) => { const i = new Image(); i.src = url; await i.decode(); return i; };
    void (async () => {
      try {
        for (const small of [true, false]) { const i = await open(photoUrl(tour.id, place, small)); if (!on) return; sphere.current?.set(i); setState(small ? 'soft' : 'ready'); }
      } catch {
        if (!on) return;
        // <img> tidak memberi tahu sebabnya, jadi ditanyakan sekali ke server.
        const why = await fetch(source).then((r) => (r.ok ? null : r.json())).then((x: { error?: string } | null) => x?.error, () => undefined);
        if (on) { setState('bad'); setError(why ?? 'Foto tempat ini tidak bisa dibuka.'); }
      }
    })();
    return () => { on = false; };
  }, [source, saved]);
  useEffect(() => { if (state === 'soft' || state === 'ready') sphere.current?.draw(look); onLook(look); }, [look, size, state]);
  useEffect(() => { const el = box.current!, wheel = (e: WheelEvent) => { e.preventDefault(); setLook((l) => zoom(l, e.deltaY)); }; el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel); }, []);
  const name = (s: TourSpot) => { const to = tour.places.findIndex((p) => p.id === s.to); return s.label || (s.kind === 'go' ? tour.places[to]?.name || (to < 0 ? 'Pilih tujuan' : `Tempat ${to + 1}`) : 'Keterangan'); };
  return (
    <div ref={box} className="tur-stage" tabIndex={0} role="application" aria-label="Foto 360. Seret atau tekan tombol panah untuk menoleh."
      onPointerDown={(e) => { if (e.button) return; let from = look; track(e, (dx, dy) => { from = turn(look, dx, dy, size.w); setLook(from); }, (moved) => { if (!moved) onChoose(null); }); }}
      onKeyDown={(e) => { const d = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key]; if (d && e.target === e.currentTarget) { e.preventDefault(); setLook((l) => turn(l, (-d[0]! * size.w) / l.fov, (d[1]! * size.w) / l.fov, size.w)); } }}>
      <canvas ref={canvas} />
      {(state === 'soft' || state === 'ready') && place.spots.map((s) => {
        const at = live?.id === s.id ? live : s, p = onScreen(look, at.yaw, at.pitch, size.w, size.h);
        if (!p) return null;
        const step = (e: React.KeyboardEvent) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const k = e.shiftKey ? 5 : 1; onMove(s.id, { yaw: turn({ yaw: s.yaw, pitch: 0, fov: 90 }, -d[0]! * k, 0, 90).yaw, pitch: clamp(s.pitch + d[1]! * k, -89, 89) }, true); };
        return (
          <button key={s.id} type="button" className={cx('tur-spot', s.kind)} aria-pressed={chosen === s.id} aria-label={`${s.kind === 'go' ? 'Titik ke' : 'Titik keterangan'} ${name(s)}`} style={{ left: p.x, top: p.y, ...(s.kind === 'go' && { ['--c' as string]: tour.accent }) }} onKeyDown={step} onFocus={() => onChoose(s.id)}
            onPointerDown={(e) => { e.stopPropagation(); if (e.button) return; onChoose(s.id); let to = { yaw: s.yaw, pitch: s.pitch }; track(e, (dx, dy) => { to = aim(look, p.x + dx, p.y + dy, size.w, size.h); setLive({ id: s.id, ...to }); }, (moved) => { setLive(null); if (moved) onMove(s.id, { yaw: to.yaw, pitch: clamp(to.pitch, -89, 89) }, true); }); }}>
            {s.kind === 'go' ? <ArrowUp size={20} strokeWidth={2.6} /> : <Info size={20} strokeWidth={2.4} />}<span>{name(s)}</span>
          </button>
        );
      })}
      {(state === 'wait' || !saved) && state !== 'bad' && <span className="tur-wait"><Spinner size={18} />Menyiapkan foto</span>}
      {state === 'soft' && <span className="tur-wait corner"><Spinner size={14} />Memuat yang tajam</span>}
      {state === 'bad' && <p className="tur-wait">{error}</p>}
    </div>
  );
}
