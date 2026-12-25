import { useEffect, useRef, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import { pointAt } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { toScreen, toSpot } from '../features/smart/place.ts';
import { currentClip, type Current } from '../lib/actions.ts';
import { activeAt, censorOps, shiftKeys } from '../lib/places.ts';
import { commitDraft, setDraft, useEditor } from '../state/editor.ts';
import { track } from '../ui/drag.ts';

/** Sensor terpilih yang sedang ada di klip pada playhead. */
function chosen(): { c: Current; censor: Current['clip']['censors'][number] } | null {
  const s = useEditor.getState().selection, c = currentClip();
  if (s?.kind !== 'censor' || c?.clip.id !== s.id || !c.media) return null;
  const censor = c.clip.censors.find((x) => x.id === s.censor);
  return censor ? { c, censor } : null;
}

/** Bingkai sensor di preview: geser untuk memindahkan, tarik titik di kanan untuk mengubah ukuran. */
export function CensorBox() {
  const on = useEditor((s) => s.selection?.kind === 'censor'), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const place = () => {
      const el = ref.current, host = el?.parentElement, x = chosen();
      if (!el || !host) return;
      const at = x && activeAt(x.censor, x.c.source) ? toScreen(x.c, { ...pointAt(x.censor.keys, x.c.source), size: x.censor.size }, host.clientWidth, host.clientHeight) : null;
      el.hidden = !at;
      if (!at || !x) return;
      el.style.cssText = `left:${at.x - at.r}px;top:${at.y - at.r}px;width:${at.r * 2}px;height:${at.r * 2}px`;
      el.dataset.shape = x.censor.shape;
    };
    place();
    const off = player.onFrame(place), watch = new ResizeObserver(place);
    watch.observe(ref.current!.parentElement!);
    return () => { off(); watch.disconnect(); };
  }, [on]);
  if (!on) return null;

  const move = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = chosen(), host = ref.current!.parentElement!, W = host.clientWidth, H = host.clientHeight;
    if (e.button !== 0 || !x) return;
    player.pause();
    const { c, censor } = x, from = toScreen(c, { ...pointAt(censor.keys, c.source), size: censor.size }, W, H);
    if (!from) return;
    track(e, (dx, dy) => setDraft(censorOps(c.clip, censor.id, { keys: shiftKeys(censor.keys, c.source, toSpot(c, from.x + dx, from.y + dy, W, H), c.is360) })), (moved) => { if (moved) commitDraft(); });
  };
  const resize = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const x = chosen(), r = ref.current!.getBoundingClientRect(), cx = r.left + r.width / 2, start = Math.max(6, e.clientX - cx);
    if (e.button !== 0 || !x) return;
    player.pause();
    track(e, (_dx, _dy, m) => setDraft(censorOps(x.c.clip, x.censor.id, { size: Math.round(clamp((x.censor.size * Math.max(4, m.clientX - cx)) / start, 1, x.c.is360 ? 90 : 100) * 10) / 10 })), (moved) => { if (moved) commitDraft(); });
  };
  return <div ref={ref} className="censor-box" hidden onPointerDown={move}><i onPointerDown={resize} /></div>;
}
