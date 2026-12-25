/** Garis volume di atas balok timeline: klik garisnya untuk menambah titik, geser titiknya untuk mengubah volume. */
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp } from '../../../../shared/math.ts';
import type { VolumeKey } from '../../../../shared/project.ts';
import { keyVolume, withKey, type Course } from '../../../../shared/sound.ts';
import { sourceAt } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { commitDraft } from '../../state/editor.ts';
import { dragTimeline } from '../../timeline/drag.ts';
import { openMenu } from '../../ui/Menu.tsx';

/** Garis paling atas = 300%. Akar kuadrat memberi ruang lebih untuk volume kecil, tempat telinga paling peka. */
const TOP = 3, rise = (v: number) => Math.sqrt(clamp(v / TOP, 0, 1)), fall = (y: number) => TOP * clamp(y, 0, 1) ** 2;
const ms = (t: number) => Math.round(t * 1000) / 1000;

export function VolumeLine({ duration, course, volume, keys, zoom, width, height, from, to, active, put }: {
  duration: number; course: Course; volume: number; keys: VolumeKey[]; zoom: number; width: number; height: number;
  /** bagian yang terlihat, piksel dalam balok */
  from: number; to: number;
  /** balok terpilih: garis dan titiknya bisa dipegang */
  active: boolean; put: (keys: VolumeKey[], final: boolean) => void;
}) {
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  if (volume <= 0 || (!active && !keys.length)) return null;
  const pad = 3, y = (v: number) => height - pad - rise(v) * (height - pad * 2), srcAt = (x: number) => sourceAt(course, x / zoom);
  // Titik di luar bagian yang dipakai tetap memengaruhi garis di tepinya, tetapi tidak bisa dipegang.
  const spots = keys.map((k) => ({ k, x: place(course, k.t, duration) * zoom })).filter(({ x }) => x >= -0.5 && x <= width + 0.5);
  const xs = [from, ...spots.map((s) => s.x).filter((x) => x > from && x < to), to], fine = course.speedCurve.length ? Array.from({ length: Math.ceil((to - from) / 6) }, (_, i) => from + i * 6) : [];
  const line = [...xs, ...fine].sort((a, b) => a - b).map((x) => `${x.toFixed(1)},${y(volume * keyVolume(keys, srcAt(x))).toFixed(1)}`).join(' ');
  /** nilai pengali dari tinggi garis; menempel di volume aslinya */
  const valueAt = (py: number) => { const v = fall((height - pad - py) / (height - pad * 2)); return clamp(Math.abs(rise(v) - rise(volume)) < 0.05 ? 1 : v / volume, 0, 4); };
  const say = (x: number, v: number) => setTip({ x: clamp(x, 18, Math.max(18, width - 18)), text: `${Math.round(v * volume * 100)}%` });
  const drag = (e: PointerEvent<Element>, first: VolumeKey, others: VolumeKey[], fresh: boolean) => {
    e.stopPropagation();
    player.pause();
    const x0 = place(course, first.t, duration) * zoom, y0 = y(volume * first.v), low = others.findLast((k) => k.t < first.t)?.t ?? -1, high = others.find((k) => k.t > first.t)?.t ?? Infinity;
    if (fresh) { put(withKey(others, first.t, first.v), false); say(x0, first.v); }
    dragTimeline(e, (dx, dy, m) => {
      // Shift: hanya naik turun, waktunya tetap.
      const x = m.shiftKey ? x0 : clamp(x0 + dx, 0, width), t = clamp(ms(srcAt(x)), low + 0.06, high - 0.06), v = Math.round(valueAt(y0 + dy) * 1000) / 1000;
      put([...others, { t: Math.max(0, t), v }].sort((a, b) => a.t - b.t), false);
      say(x, v);
    }, (moved) => { setTip(null); if (moved || fresh) commitDraft(); });
  };
  const add = (e: PointerEvent<SVGPolylineElement>) => {
    if (e.button !== 0) return;
    const x = e.clientX - e.currentTarget.ownerSVGElement!.getBoundingClientRect().left, t = ms(Math.max(0, srcAt(x)));
    if (keys.length >= 500 || keys.some((k) => Math.abs(k.t - t) < 0.06)) return;
    drag(e, { t, v: keyVolume(keys, t) }, keys, true);
  };
  const press = (k: VolumeKey) => (e: KeyboardEvent) => {
    const step = { ArrowUp: 0.05, ArrowDown: -0.05 }[e.key];
    if (step === undefined && e.key !== 'Delete' && e.key !== 'Backspace') return;
    e.preventDefault();
    e.stopPropagation();
    put(step === undefined ? keys.filter((x) => x !== k) : keys.map((x) => (x === k ? { ...k, v: clamp(Math.round((k.v + step) * 100) / 100, 0, 4) } : x)), true);
  };
  return (
    <div className="volume-line" style={{ height }} data-on={active || undefined}>
      <svg width={width} height={height} aria-hidden>
        <polyline className="edge" points={line} /><polyline points={line} />
        {active && <polyline className="grab" points={line} onPointerDown={add} />}
      </svg>
      {active && spots.map(({ k, x }, i) => (
        <button key={i} type="button" className="volume-dot" style={{ left: x, top: y(volume * k.v) }} aria-label={`Titik volume ${i + 1}, ${Math.round(k.v * volume * 100)}%. Panah atas dan bawah untuk mengubah, Delete untuk menghapus`}
          onPointerDown={(e) => { if (e.button === 0) drag(e, k, keys.filter((o) => o !== k), false); }} onKeyDown={press(k)}
          onDoubleClick={(e) => { e.stopPropagation(); put(keys.filter((o) => o !== k), true); }}
          onContextMenu={(e) => { e.stopPropagation(); openMenu(e, [{ label: 'Hapus titik volume', danger: true, run: () => put(keys.filter((o) => o !== k), true) }, { label: 'Hapus semua titik', danger: true, run: () => put([], true) }]); }} />
      ))}
      {tip && <span className="volume-tip num" style={{ left: tip.x }}>{tip.text}</span>}
    </div>
  );
}

/** Waktu di dalam balok (detik timeline) untuk waktu sumber s. */
function place(c: Course, s: number, duration: number): number {
  if (!c.speedCurve.length) return (s - c.in) / c.speed;
  // Kebalikan sourceAt: naik terus, jadi cukup dibelah dua.
  if (s < c.in) return -1;
  let lo = 0, hi = duration + 1;
  if (sourceAt(c, hi) < s) return hi;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (sourceAt(c, mid) < s) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
