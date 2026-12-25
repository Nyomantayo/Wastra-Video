import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { Clip, Media, SpeedKey } from '../../../shared/project.ts';
import { speedAt, toSourceTime, type PlacedClip } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { More } from '../features/common/bits.tsx';
import { clock } from '../lib/format.ts';
import { track } from '../ui/drag.ts';
import { cx, IconButton, Section, Segmented, Slider } from '../ui/kit.tsx';
import { changeClip } from './change.ts';

/** Titik kurva: [bagian klip 0..1, kecepatan]. */
const CURVES: { id: string; label: string; tip: string; points: [number, number][] }[] = [
  { id: 'slow-mid', label: 'Pelan di tengah', tip: 'Momen penting di tengah klip diperlambat', points: [[0, 1], [0.3, 1], [0.42, 0.35], [0.58, 0.35], [0.7, 1], [1, 1]] },
  { id: 'fast-mid', label: 'Cepat di tengah', tip: 'Bagian membosankan di tengah dipercepat', points: [[0, 1], [0.18, 1], [0.32, 5], [0.68, 5], [0.82, 1], [1, 1]] },
  { id: 'fast-slow', label: 'Cepat lalu pelan', tip: 'Melesat, lalu melambat di akhir', points: [[0, 4], [0.5, 4], [0.68, 0.6], [1, 0.6]] },
  { id: 'slow-fast', label: 'Pelan lalu cepat', tip: 'Tenang di awal, lalu melesat', points: [[0, 0.6], [0.32, 0.6], [0.5, 4], [1, 4]] },
  { id: 'pulse', label: 'Naik turun', tip: 'Cepat dan pelan bergantian mengikuti irama', points: [[0, 1], [0.12, 1], [0.22, 5], [0.38, 5], [0.48, 0.6], [0.6, 0.6], [0.7, 5], [0.86, 5], [1, 1]] },
];
const LOW = Math.log2(0.1), HIGH = 4;
const round = (v: number, d: number) => Math.round(v * d) / d;
const format = { show: (v: number) => `${(2 ** v).toFixed(2).replace('.', ',')}×`, parse: (n: number) => Math.log2(Math.max(0.1, n)) };
const toSpeed = (v: number) => round(clamp(2 ** v, 0.1, 16), 100);
const build = (c: Clip, points: [number, number][]): SpeedKey[] => points.map(([f, speed]) => ({ t: round(c.in + f * (c.out - c.in), 1000), speed }));
const sameCurve = (a: readonly SpeedKey[], b: readonly SpeedKey[]) => a.length === b.length && a.every((k, i) => Math.abs(k.t - b[i]!.t) < 0.02 && Math.abs(k.speed - b[i]!.speed) < 0.01);

export function SpeedSection({ p, media }: { p: PlacedClip; media: Media | undefined }) {
  const { clip } = p, set = changeClip(clip.id), curve = clip.speedCurve, curved = curve.length > 0;
  const [chosen, setChosen] = useState(0);
  const slowest = curved ? Math.min(...curve.map((k) => k.speed)) : clip.speed, fastest = curved ? Math.max(...curve.map((k) => k.speed)) : clip.speed;
  const key = curve[Math.min(chosen, curve.length - 1)];
  return (
    <Section title="Kecepatan dan suara" aside={clock(p.duration)}>
      <div className="chip-grid two">
        <button type="button" aria-pressed={!curved} onClick={() => set({ speedCurve: [] })}>Tetap</button>
        {CURVES.map((c) => <button key={c.id} type="button" data-tip={c.tip} aria-pressed={curved && sameCurve(curve, build(clip, c.points))} onClick={() => { setChosen(0); set({ speedCurve: build(clip, c.points) }); }}>{c.label}</button>)}
      </div>
      {!curved && <Slider label="Kecepatan" value={Math.log2(clip.speed)} min={-3} max={HIGH} step={0.01} origin={0} hint="Klik dua kali untuk kembali normal" format={format} onChange={(v, f) => set({ speed: toSpeed(v) }, f)} />}
      {curved && <>
        <SpeedGraph p={p} chosen={chosen} choose={setChosen} />
        {key && <div className="row">
          <div className="grow"><Slider label={`Titik ${Math.min(chosen, curve.length - 1) + 1}`} value={Math.log2(key.speed)} min={LOW} max={HIGH} step={0.01} origin={0} format={format} onChange={(v, f) => set({ speedCurve: curve.map((k) => (k === key ? { ...k, speed: toSpeed(v) } : k)) }, f)} /></div>
          <IconButton icon={Trash2} size={14} tip="Hapus titik ini" disabled={curve.length < 3} onClick={() => { setChosen(Math.max(0, chosen - 1)); set({ speedCurve: curve.filter((k) => k !== key) }); }} />
        </div>}
        <p className="hint">Geser titiknya: ke atas makin cepat, ke bawah makin pelan. Klik dua kali pada garis untuk menambah titik.</p>
      </>}
      {slowest < 0.5 && !!media && media.fps < 50 && <p className="hint">Rekaman ini {Math.round(media.fps)} gambar per detik. Di bawah 0,5× gerakannya bisa terlihat patah-patah.</p>}
      {media?.hasAudio && <Slider label="Suara asli" value={clip.volume} min={0} max={2} mul={100} unit="%" origin={1} onChange={(volume, f) => set({ volume }, f)} />}
      {media?.hasAudio && clip.volume > 0 && <Enhance value={clip.audioEnhance} onChange={(audioEnhance) => set({ audioEnhance })} />}
      <More>
        <Slider label="Buram gerak" value={clip.motionBlur} min={0} max={1} mul={100} unit="%" origin={0} onChange={(motionBlur, f) => set({ motionBlur }, f)} />
        <p className="hint">{fastest > 1.5 ? 'Membuat bagian yang dipercepat terlihat mengalir.' : 'Paling terasa pada klip yang dipercepat.'} Baru terlihat di hasil ekspor.</p>
      </More>
    </Section>
  );
}

export function Enhance({ value, onChange }: { value: Clip['audioEnhance']; onChange: (v: Clip['audioEnhance']) => void }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Segmented label="Perbaiki suara" value={value} onChange={onChange} options={[{ value: 'none', label: 'Asli' }, { value: 'voice', label: 'Jernihkan', tip: 'Suara orang lebih jelas' }, { value: 'wind', label: 'Kurangi angin', tip: 'Gemuruh angin diredam' }]} />
      {value !== 'none' && <p className="hint">Perbaikan suara baru terdengar di hasil ekspor.</p>}
    </div>
  );
}

const yOf = (speed: number) => (1 - (Math.log2(speed) - LOW) / (HIGH - LOW)) * 100;
function SpeedGraph({ p, chosen, choose }: { p: PlacedClip; chosen: number; choose: (i: number) => void }) {
  const { clip } = p, curve = clip.speedCurve, span = clip.out - clip.in, set = changeClip(clip.id), box = useRef<HTMLDivElement>(null), head = useRef<HTMLElement>(null);
  useEffect(() => player.onTime((t) => {
    const f = (toSourceTime(p, t) - clip.in) / span, el = head.current;
    if (el) { el.hidden = f < 0 || f > 1; el.style.left = `${f * 100}%`; }
  }), [p]);
  const line = Array.from({ length: 81 }, (_, i) => { const f = i / 80; return `${(f * 100).toFixed(2)},${yOf(speedAt(clip, clip.in + f * span)).toFixed(2)}`; }).join(' ');
  const at = (x: number, y: number) => {
    const r = box.current!.getBoundingClientRect(), v = LOW + (1 - clamp((y - r.top) / r.height, 0, 1)) * (HIGH - LOW);
    // Menempel ke 1x supaya mudah kembali ke kecepatan normal.
    return { t: clip.in + clamp((x - r.left) / r.width, 0, 1) * span, speed: Math.abs(v) < 0.14 ? 1 : toSpeed(v) };
  };
  const drag = (i: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    choose(i);
    player.pause();
    const low = i ? curve[i - 1]!.t + 0.05 : 0, high = i < curve.length - 1 ? curve[i + 1]!.t - 0.05 : Infinity;
    let next = curve;
    track(e, (_dx, _dy, m) => {
      const to = at(m.clientX, m.clientY);
      next = curve.map((k, j) => (j === i ? { t: round(clamp(to.t, low, high), 1000), speed: to.speed } : k));
      set({ speedCurve: next }, false);
    }, (moved) => { if (moved) set({ speedCurve: next }); });
  };
  const add = (e: MouseEvent) => {
    if (curve.length >= 50) return;
    const { t } = at(e.clientX, e.clientY), index = curve.filter((k) => k.t < t).length;
    if (curve.some((k) => Math.abs(k.t - t) < 0.05)) return;
    set({ speedCurve: [...curve.slice(0, index), { t: round(t, 1000), speed: round(speedAt(clip, t), 100) }, ...curve.slice(index)] });
    choose(index);
  };
  return (
    <div className="speed-graph" ref={box} onDoubleClick={add}>
      {[4, 1, 0.25].map((s) => <span key={s} className={cx('grid num', s === 1 && 'normal')} style={{ top: `${yOf(s)}%` }}><b>{String(s).replace('.', ',')}×</b></span>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden><polyline points={line} vectorEffect="non-scaling-stroke" /></svg>
      <i className="head" ref={head} />
      {curve.map((k, i) => k.t >= clip.in - 0.001 && k.t <= clip.out + 0.001 && (
        <button key={i} type="button" className={cx('dot', i === chosen && 'on')} aria-label={`Titik ${i + 1}, ${String(k.speed).replace('.', ',')} kali`} style={{ left: `${((k.t - clip.in) / span) * 100}%`, top: `${yOf(k.speed)}%` }} onPointerDown={drag(i)} onDoubleClick={(e) => e.stopPropagation()} />
      ))}
    </div>
  );
}
