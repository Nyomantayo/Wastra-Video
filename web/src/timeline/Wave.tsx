import { useEffect, useRef } from 'react';
import type { VolumeKey } from '../../../shared/project.ts';
import { keyVolume, type Course } from '../../../shared/sound.ts';
import { sourceAt } from '../../../shared/timeline.ts';
import type { Peaks } from '../lib/api.ts';

/** Volume yang ikut membentuk gelombang: yang terlihat besar memang terdengar keras. */
export interface Loudness { volume: number; keys: VolumeKey[]; duration: number; fadeIn?: number; fadeOut?: number }

const STEP = 8, levels = new WeakMap<readonly number[], number[][]>();
/** Puncak yang diringkas per 8, 64, 512, … supaya rekaman berjam-jam tidak dibaca utuh setiap kali digulir. */
function mips(p: number[]): number[][] {
  let all = levels.get(p);
  if (all) return all;
  all = [p];
  for (let from = p; from.length > 256;) {
    const next: number[] = new Array(Math.ceil(from.length / STEP)).fill(0);
    from.forEach((v, i) => { const k = (i / STEP) | 0; if (v > next[k]!) next[k] = v; });
    all.push(next);
    from = next;
  }
  levels.set(p, all);
  return all;
}
/** Puncak tertinggi pada petak a..b (boleh pecahan). Bila lebih sempit dari satu petak, nilainya disambung lurus supaya tidak bertangga. */
function top(p: number[], a: number, b: number): number {
  if (b - a < 1) { const x = Math.max(0, (a + b) / 2 - 0.5), i = Math.floor(x), v = p[i] ?? 0; return v + ((p[i + 1] ?? v) - v) * (x - i); }
  const all = mips(p);
  let k = 0, size = 1, out = 0;
  while (k < all.length - 1 && (b - a) / size > STEP * 2) { k++; size *= STEP; }
  const list = all[k]!;
  for (let i = Math.max(0, Math.floor(a / size)), end = Math.min(list.length, Math.ceil(b / size)); i < end; i++) if (list[i]! > out) out = list[i]!;
  return out;
}

/** Bentuk gelombang untuk bagian yang terlihat saja; x0..x0+width dalam piksel relatif terhadap item. Merah = pecah. */
export function Wave({ peaks, x0, width, height, course, zoom, loop, loud, color }: { peaks: Peaks; x0: number; width: number; height: number; course: Course; zoom: number; loop?: number; loud: Loudness; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null), w = Math.max(1, Math.round(width));
  const { volume, keys, duration, fadeIn = 0, fadeOut = 0 } = loud, { in: from, speed, speedCurve } = course;
  useEffect(() => {
    const el = ref.current!, dpr = Math.min(2, devicePixelRatio || 1), ctx = el.getContext('2d')!, c = { in: from, speed, speedCurve }, { rate, peaks: p, rms } = peaks;
    el.width = w * dpr;
    el.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = color;
    const broken = new Path2D(), body = new Path2D(), core = new Path2D(), size = (v: number) => Math.max(1, Math.min(1, Math.sqrt(v)) * height);
    let s1 = sourceAt(c, x0 / zoom);
    for (let x = 0; x < w; x++) {
      const t = (x0 + x) / zoom, s0 = s1;
      s1 = sourceAt(c, (x0 + x + 1) / zoom);
      if (s0 < 0) continue;
      let gain = volume * keyVolume(keys, s0);
      if (fadeIn > 0 && t < fadeIn) gain *= t / fadeIn;
      if (fadeOut > 0 && duration - t < fadeOut) gain *= Math.max(0, duration - t) / fadeOut;
      const at = loop ? s0 % loop : s0, a = at * rate, b = (at + s1 - s0) * rate, v = top(p, a, b) * gain, h = size(v);
      // 0,99 dan bukan 1: puncak yang tersimpan sudah dibulatkan.
      (v > 0.99 ? broken : body).rect(x, (height - h) / 2, 1, h);
      if (rms) { const inner = Math.min(h, size(top(rms, a, b) * gain)); core.rect(x, (height - inner) / 2, 1, inner); }
    }
    ctx.fill(body);
    ctx.fillStyle = '#ff6b5e';
    ctx.fill(broken);
    // Rata-ratanya digambar di atas puncaknya: bagian yang benar-benar keras terlihat lebih padat daripada bunyi sekejap.
    ctx.fillStyle = color;
    ctx.fill(core);
  }, [peaks, x0, w, height, from, speed, speedCurve, zoom, loop, volume, keys, duration, fadeIn, fadeOut, color]);
  return <canvas ref={ref} className="wave" style={{ left: x0, width: w, height }} aria-hidden />;
}
