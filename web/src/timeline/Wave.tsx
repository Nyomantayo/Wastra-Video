import { useEffect, useRef } from 'react';
import type { Peaks } from '../lib/api.ts';

/** Bentuk gelombang untuk bagian yang terlihat saja; x0..x0+width dalam piksel relatif terhadap item. */
export function Wave({ peaks, x0, width, height, from, perPixel, loop, gain = 1, color }: { peaks: Peaks; x0: number; width: number; height: number; from: number; perPixel: number; loop?: number; gain?: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null), w = Math.max(1, Math.round(width));
  useEffect(() => {
    const el = ref.current!, dpr = Math.min(2, devicePixelRatio || 1), ctx = el.getContext('2d')!;
    el.width = w * dpr;
    el.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = color;
    const { rate, peaks: p } = peaks, k = Math.min(1.5, gain);
    for (let x = 0; x < w; x++) {
      let t = from + (x0 + x) * perPixel;
      if (loop) t %= loop;
      const a = Math.floor(t * rate), b = Math.max(a + 1, Math.ceil((t + perPixel) * rate));
      let v = 0;
      for (let i = a; i < b && i < p.length; i++) if (p[i]! > v) v = p[i]!;
      const h = Math.max(1, Math.min(1, Math.sqrt(v) * k) * height);
      ctx.fillRect(x, (height - h) / 2, 1, h);
    }
  }, [peaks, x0, w, height, from, perPixel, loop, gain, color]);
  return <canvas ref={ref} className="wave" style={{ left: x0, width: w, height }} aria-hidden />;
}
