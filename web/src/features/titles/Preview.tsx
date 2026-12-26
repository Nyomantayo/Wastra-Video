import { useEffect, useRef } from 'react';
import type { Overlay } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { loadFonts } from '../../lib/fonts.ts';
import { mediaUrl } from '../../lib/api.ts';
import { miniature, type Miniature, type Picture } from './miniature.ts';

type Ctx = CanvasRenderingContext2D;
const newCanvas = (w: number, h: number): Ctx => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c.getContext('2d')!; };
// Satu detak untuk semua pratinjau: ±15 gambar per detik sudah terlihat bergerak dan tidak membebani laptop biasa.
const EVERY = 66, runners = new Set<(now: number) => void>();
let raf = 0, last = 0;
const beat = (now: number) => { raf = runners.size ? requestAnimationFrame(beat) : 0; if (now - last < EVERY) return; last = now; for (const r of runners) r(now); };
const run = (r: (now: number) => void) => { runners.add(r); raf ||= requestAnimationFrame(beat); return () => { runners.delete(r); }; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const pictures = new Map<string, HTMLImageElement>();
const picture = (ready: () => void): Picture => (o) => {
  if (o.type !== 'image') return null;
  let i = pictures.get(o.mediaId);
  if (!i) { i = new Image(); i.src = mediaUrl.proxy(o.mediaId); pictures.set(o.mediaId, i); }
  if (!i.complete) { i.addEventListener('load', ready, { once: true }); return null; }
  return i.naturalWidth ? { image: i, ratio: i.naturalWidth / i.naturalHeight } : null;
};

/** Pratinjau bergerak dari susunan overlay, dipotong ke isinya. Hanya digambar selama terlihat di layar. */
export function Preview({ items, ratio = 16 / 9, hover = false, fill = 0.84, still }: { items: readonly Overlay[]; /** bentuk layar asal */ ratio?: number; /** hanya bergerak saat disorot */ hover?: boolean; /** bagian kotak yang boleh dipenuhi isinya */ fill?: number; /** detik yang tampil saat diam */ still?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!, ctx = el.getContext('2d')!, end = Math.max(...items.map((o) => o.start + o.duration)), host = hover ? el.closest('button') ?? el : null;
    // Yang panjang tidak diputar utuh: bagian masuknya, lalu langsung ke bagian keluarnya.
    const head = Math.min(end, 4.2), tail = end > head + 0.8 ? 0.8 : 0, period = head + tail + 0.12, rest = still ?? Math.min(end * 0.6, 2.6), t0 = performance.now();
    let m: Miniature | null = null, scale = 1, shift = { x: 0, y: 0 }, W = 1, H = 1, visible = false, stop: (() => void) | null = null, over = false, gone = false, resting = false;
    const build = () => {
      const w = el.width, h = el.height, base = Math.max(w, h * ratio), first = miniature(items, base, base / ratio, newCanvas, picture(build)).area;
      const z = Math.min(5, Math.max(1, Math.min((fill * w) / (first.width * base), (fill * h) / ((first.height * base) / ratio))));
      W = base * z; H = W / ratio; scale = 1;
      const clampTo = (v: number, size: number, full: number) => Math.min(0, Math.max(size - full, v));
      shift = { x: clampTo(w / 2 - (first.x + first.width / 2) * W, w, W), y: clampTo(h / 2 - (first.y + first.height / 2) * H, h, H) };
      m = miniature(items, W, H, newCanvas, picture(build));
      paint(rest);
    };
    const paint = (t: number) => {
      if (!m || gone) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, el.width, el.height);
      ctx.setTransform(scale, 0, 0, scale, shift.x, shift.y);
      m.draw(ctx, t, el.width, el.height);
    };
    // Selama video diputar contohnya diam pada gambar lengkapnya, bukan berhenti saat kebetulan kosong.
    const frame = (now: number) => { if (player.playing) { if (!resting) paint(rest); resting = true; return; } resting = false; const k = ((now - t0) / 1000) % period; paint(k < head ? k : k < head + tail ? end - (head + tail - k) : end + 1); };
    const update = () => { const go = visible && !!m && !calm() && (!hover || over); if (go && !stop) stop = run(frame); else if (!go && stop) { stop(); stop = null; paint(rest); } };
    const watch = new IntersectionObserver(([x]) => {
      visible = !!x?.isIntersecting;
      if (visible && !m) {
        const k = Math.min(2, devicePixelRatio || 1);
        el.width = Math.round(el.clientWidth * k); el.height = Math.round(el.clientHeight * k);
        const fonts = [...new Set(items.flatMap((o) => (o.type === 'text' ? [o.font, ...(o.accent?.font ? [o.accent.font] : [])] : [])))];
        void loadFonts(fonts).then(() => { if (!gone) { build(); update(); } });
      } else update();
    }, { rootMargin: '60px' });
    watch.observe(el);
    const enter = () => { over = true; update(); }, leave = () => { over = false; update(); };
    host?.addEventListener('pointerenter', enter); host?.addEventListener('pointerleave', leave); host?.addEventListener('focus', enter); host?.addEventListener('blur', leave);
    return () => { gone = true; stop?.(); watch.disconnect(); host?.removeEventListener('pointerenter', enter); host?.removeEventListener('pointerleave', leave); host?.removeEventListener('focus', enter); host?.removeEventListener('blur', leave); };
  }, [items, ratio, hover, fill, still]);
  return <canvas ref={ref} className="mini-preview" aria-hidden />;
}
