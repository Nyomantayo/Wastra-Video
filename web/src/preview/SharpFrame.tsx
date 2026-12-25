import { useEffect, useRef } from 'react';
import { overlayState } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { getMedia, useApp } from '../state/app.ts';
import { settled, useEditor } from '../state/editor.ts';
import { useUi } from '../state/ui.ts';

const IDLE = 500;
/** Di bawah ukuran ini server memakai proxy yang sama dengan preview, jadi tidak lebih tajam. */
const MIN_SIDE = 1080, MAX_SIDE = 1920;

/** Apa yang seharusnya tampil sekarang; null bila gambar tajam tidak boleh dipasang. */
function wanted(): string | null {
  const { project, selection } = useEditor.getState();
  if (!project?.clips.length || player.playing || player.peeking || player.keepAlive || document.hidden || !settled()) return null;
  // Membandingkan, melihat area, dan garis peringatan hanya ada di gambar preview.
  if (player.before !== null || player.showMask || player.zebra) return null;
  if (useApp.getState().jobs.some((j) => j.status === 'running')) return null;
  const o = selection?.kind === 'overlay' ? project.overlays.find((x) => x.id === selection.id) : undefined;
  if (o) {
    // Overlay yang sedang diedit tampil tanpa animasi; hasil ekspor di detik yang sama bisa sedang memudar.
    const s = overlayState(o, player.time);
    if (s.visible && (s.alpha !== s.pose.opacity || s.scale !== s.pose.scale || s.dx || s.dy)) return null;
  }
  const { width, height } = project.canvas, k = Math.min(1, Math.min(MAX_SIDE, Math.max(MIN_SIDE, player.longSide)) / Math.max(width, height));
  return `/api/projects/${encodeURIComponent(project.id)}/frame?t=${player.time.toFixed(4)}&w=${Math.round((width * k) / 2) * 2}&rev=${project.rev}&log=${[...project.clips, ...project.overlays].map((c) => ('mediaId' in c && getMedia(c.mediaId)?.log) || '').join('')}`;
}

/** Saat berhenti, gambar preview diganti hasil render dari rekaman asli yang lebih tajam. */
export function SharpFrame() {
  const on = useUi((s) => s.sharp), ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!on) return;
    const img = ref.current!;
    let key: string | null = null, timer = 0, request: AbortController | null = null, picture = '';
    const drop = () => {
      clearTimeout(timer);
      request?.abort();
      request = null;
      img.dataset.on = '';
      if (picture) { URL.revokeObjectURL(picture); picture = ''; img.removeAttribute('src'); }
    };
    const load = async (url: string) => {
      const mine = (request = new AbortController());
      try {
        const res = await fetch(url, { signal: mine.signal });
        if (!res.ok) return;
        const next = URL.createObjectURL(await res.blob());
        if (mine.signal.aborted) { URL.revokeObjectURL(next); return; }
        picture = img.src = next;
        await img.decode();
        if (!mine.signal.aborted && wanted() === url) img.dataset.on = '1';
      } catch { /* dibatalkan atau server sibuk: preview biasa tetap tampil */ }
    };
    const check = () => {
      const now = wanted();
      if (now === key) return;
      key = now;
      drop();
      if (now) timer = window.setTimeout(() => void load(now), IDLE);
    };
    check();
    const off = [player.onFrame(check), player.onTime(check), useEditor.subscribe(check), useApp.subscribe(check)];
    document.addEventListener('visibilitychange', check);
    return () => { off.forEach((f) => f()); document.removeEventListener('visibilitychange', check); drop(); };
  }, [on]);
  return on ? <img ref={ref} className="sharp" alt="" draggable={false} /> : null;
}
