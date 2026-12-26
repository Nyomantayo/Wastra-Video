/** Pengukur suara di samping preview: puncak kiri dan kanan, kenyaringan, dan tanda bila campurannya terlalu keras. */
import { useEffect, useRef } from 'react';
import { player, usePlayback } from '../../engine/player.ts';
import { useSoundError } from '../../engine/mixer.ts';
import { useEditor } from '../../state/editor.ts';
import { useUi } from '../../state/ui.ts';

const FLOOR = -54, db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -120), at = (d: number) => Math.min(1, Math.max(0, (d - FLOOR) / (6 - FLOOR)));
/** Hijau = aman, kuning = keras, merah = melewati batas dan akan ditahan. */
const ZONES = [{ to: -12, color: '#63c08f' }, { to: 0, color: '#f2b632' }, { to: 6, color: '#f0705c' }];

export function LevelMeter() {
  const shown = useUi((s) => s.meter), busy = useEditor((s) => !!s.project && (s.project.clips.length > 0 || s.project.audio.length > 0));
  return shown && busy ? <Meter /> : null;
}

function Meter() {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), text = useRef<HTMLElement>(null), note = useRef<HTMLSpanElement>(null), playing = usePlayback((s) => s.playing), error = useSoundError((s) => s.message), loudness = useEditor((s) => s.project!.loudness);
  useEffect(() => {
    const el = canvas.current!, ctx = el.getContext('2d')!, bars = [0, 0], hold = [0, 0], since = [0, 0];
    let raf = 0, last = performance.now(), wrote = 0;
    const draw = () => {
      const now = performance.now(), dt = (now - last) / 1000, dpr = Math.min(2, devicePixelRatio || 1), w = el.clientWidth, h = el.clientHeight, m = playing ? player.mixer.meter() : null;
      last = now;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const bw = (w - 4) / 2;
      [m?.left ?? 0, m?.right ?? 0].forEach((v, i) => {
        const target = at(db(v));
        // Naik seketika, turun pelan: puncak yang hanya sekejap tetap sempat terlihat.
        bars[i] = Math.max(target, bars[i]! - dt * 0.6);
        if (target >= hold[i]!) { hold[i] = target; since[i] = now; } else if (now - since[i]! > 1200) hold[i] = Math.max(bars[i]!, hold[i]! - dt * 0.5);
        const x = i * (bw + 4);
        ctx.fillStyle = '#22292c';
        ctx.fillRect(x, 0, bw, h);
        let from = 0;
        for (const z of ZONES) { const to = at(z.to), end = Math.min(to, bars[i]!); if (end > from) { ctx.fillStyle = z.color; ctx.fillRect(x, h * (1 - end), bw, h * (end - from)); } from = to; }
        if (hold[i]! > 0.01) { ctx.fillStyle = '#fff'; ctx.fillRect(x, Math.min(h - 2, h * (1 - hold[i]!)), bw, 2); }
      });
      ctx.fillStyle = 'rgb(255 255 255 / 45%)';
      ctx.fillRect(0, h * (1 - at(0)), w, 1);
      if (now - wrote > 200) {
        wrote = now;
        const hot = !!m && m.top >= 1, quiet = !m || m.lufs < -60;
        box.current!.toggleAttribute('data-hot', hot);
        text.current!.textContent = quiet ? '–' : m.lufs.toFixed(0).replace('-', '−');
        note.current!.textContent = hot ? 'terlalu keras' : 'LUFS';
      }
      if (playing || bars.some((v) => v > 0) || hold.some((v) => v > 0.01)) raf = requestAnimationFrame(draw);
    };
    draw();
    const o = new ResizeObserver(() => { cancelAnimationFrame(raf); draw(); });
    o.observe(el);
    return () => { cancelAnimationFrame(raf); o.disconnect(); };
  }, [playing]);
  return (
    <div className="level-meter" ref={box} role="group" aria-label="Pengukur suara" data-tip={error ? `Suara preview terganggu: ${error}` : `Kenyaringan 3 detik terakhir. Garis putih = batas aman.${loudness === 'youtube' ? ' Saat ekspor, keras keseluruhannya disetel ke −14 LUFS.' : ''}`}>
      <canvas ref={canvas} aria-hidden />
      <div className="num"><b ref={text}>–</b><span ref={note}>LUFS</span></div>
    </div>
  );
}
