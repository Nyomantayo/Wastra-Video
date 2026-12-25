import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Tip { text: string; keys: string | undefined; rect: DOMRect }

/** Satu tooltip untuk seluruh aplikasi: elemen cukup memberi atribut data-tip (dan data-keys untuk pintasan). */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null), ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState({ x: -999, y: -999 });
  useEffect(() => {
    let timer = 0, target: HTMLElement | null = null, warm = 0;
    const hide = () => { clearTimeout(timer); if (target) warm = performance.now(); target = null; setTip(null); };
    const show = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
      if (el === target) return;
      hide();
      if (!el?.dataset.tip) return;
      if (e.type === 'focusin' && !el.matches(':focus-visible')) return;
      target = el;
      timer = window.setTimeout(() => { if (el.isConnected) setTip({ text: el.dataset.tip!, keys: el.dataset.keys, rect: el.getBoundingClientRect() }); }, performance.now() - warm < 300 ? 60 : 450);
    };
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide, true);
    document.addEventListener('scroll', hide, true);
    return () => {
      hide();
      document.removeEventListener('pointerover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
      document.removeEventListener('scroll', hide, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!tip || !ref.current) return;
    const r = ref.current.getBoundingClientRect(), t = tip.rect;
    const x = Math.max(6, Math.min(t.left + t.width / 2 - r.width / 2, innerWidth - r.width - 6));
    const y = t.bottom + r.height + 12 < innerHeight ? t.bottom + 7 : t.top - r.height - 7;
    setPos({ x, y });
  }, [tip]);
  if (!tip) return null;
  return <div ref={ref} className="tip" role="tooltip" style={{ left: pos.x, top: pos.y }}>{tip.text}{tip.keys && <kbd>{tip.keys}</kbd>}</div>;
}
