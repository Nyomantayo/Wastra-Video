import { Copy, Diamond, Scissors, Trash2, Volume2, VolumeX } from 'lucide-react';
import { memo, useMemo, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { Clip, Media } from '../../../shared/project.ts';
import { layoutClips, speedAt, toSourceTime, toTimelineTime, type PlacedClip } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { duplicateSelection, removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { useMedia } from '../state/app.ts';
import { commit, commitDraft, select, setDraft, useEditor } from '../state/editor.ts';
import { track } from '../ui/drag.ts';
import { cx } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { thumbStyle, usePeaks, useThumbs } from '../ui/Thumb.tsx';
import { clearHints, PAD, snapDelta, snapPoints, useDragHints, type View } from './layout.ts';
import { Wave } from './Wave.tsx';

const MIN = 0.1;
export const CLIP_HEIGHT = 66;
const THUMB_H = 50;

export const ClipBlock = memo(function ClipBlock({ p, zoom, view }: { p: PlacedClip; zoom: number; view: View }) {
  const { clip } = p, media = useMedia(clip.mediaId);
  const selected = useEditor((s) => s.selection !== null && s.selection.id === clip.id && s.selection.kind !== 'transition');
  const shift = useDragHints((s) => (s.shift && p.index >= s.shift.index ? s.shift.seconds : 0));
  const left = (p.start + shift) * zoom + PAD, width = Math.max(4, p.duration * zoom - 1);

  const pick = () => { if (!selected) select({ kind: 'clip', id: clip.id }); };
  const reorder = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget, others = layoutClips(useEditor.getState().project!.clips).filter((o) => o.clip.id !== clip.id);
    const x0 = e.clientX - el.getBoundingClientRect().left;
    let index = p.index;
    pick();
    track(e, (dx) => {
      el.style.transform = `translate(${dx}px, -5px)`;
      el.dataset.drag = '1';
      const t = p.start + (dx + x0) / zoom;
      index = others.filter((o) => (o.start + o.end) / 2 < t).length;
      const before = others[index - 1], after = others[index];
      useDragHints.setState({ insert: index === p.index ? null : before ? before.end : after ? after.start : null });
    }, (moved) => {
      el.style.transform = '';
      delete el.dataset.drag;
      clearHints();
      if (moved) { if (index !== p.index) commit([{ op: 'clip.move', id: clip.id, index }]); }
      else { player.pause(); player.seek(clamp(p.start + x0 / zoom, p.start, p.end - 0.001)); }
    });
  };
  const trim = (side: 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    pick();
    player.pause();
    const points = snapPoints(useEditor.getState().project!, clip.id), limit = media && media.kind !== 'image' ? media.duration : Infinity, image = media?.kind === 'image';
    track(e, (dx) => {
      let patch: Partial<Pick<Clip, 'in' | 'out'>>, seconds = 0;
      if (side === 'right') {
        const dt = snapDelta(points, [p.end], dx / zoom);
        patch = { out: clamp(clip.out + dt * speedAt(clip, clip.out), clip.in + MIN * speedAt(clip, clip.in), limit) };
      } else {
        const dt = snapDelta(points, [p.start], dx / zoom);
        if (image) { patch = { out: Math.max(clip.in + MIN, clip.out - dt) }; seconds = clip.out - patch.out!; }
        else { patch = { in: clamp(toSourceTime(p, p.start + dt), 0, clip.out - MIN * speedAt(clip, clip.out)) }; seconds = toTimelineTime(p, patch.in!) - p.start; }
        // Selama digeser tepi kiri mengikuti kursor; klip-klip merapat kembali saat dilepas.
        useDragHints.setState({ shift: { index: p.index, seconds } });
      }
      setDraft([{ op: 'clip.update', id: clip.id, patch }]);
      const now = player.layout.find((x) => x.clip.id === clip.id);
      if (now) player.peek(side === 'left' ? now.start + now.transition + 0.001 : now.end - 0.02);
    }, (moved) => { clearHints(); player.peek(null); if (moved) commitDraft(); });
  };

  return (
    <div className={cx('clip', selected && 'on')} style={{ left, width, height: CLIP_HEIGHT }} onPointerDown={reorder}
      onContextMenu={(e) => { pick(); openMenu(e, [
        { label: 'Potong di playhead', icon: Scissors, keys: 'S', run: splitAtPlayhead },
        { label: 'Duplikat', icon: Copy, keys: 'Ctrl D', run: duplicateSelection },
        ...(media?.hasAudio ? [{ label: clip.volume > 0 ? 'Bisukan klip' : 'Bunyikan klip', icon: clip.volume > 0 ? VolumeX : Volume2, run: () => void commit([{ op: 'clip.update', id: clip.id, patch: { volume: clip.volume > 0 ? 0 : 1 } }]) }] : []),
        'line',
        { label: 'Hapus', icon: Trash2, keys: 'Delete', danger: true, run: removeSelection },
      ]); }}>
      <Picture p={p} media={media} zoom={zoom} width={width} left={left} view={view} />
      <div className="clip-name"><span className="ellipsis">{clip.name || `Scene ${p.index + 1}`}</span>{clip.speedCurve?.length ? <em>kecepatan berubah</em> : clip.speed !== 1 && <em className="num">{String(clip.speed).replace('.', ',')}×</em>}{media?.hasAudio && clip.volume === 0 && <VolumeX size={11} />}</div>
      {clip.camera.length > 1 && width > 56 && <Keys p={p} zoom={zoom} />}
      <i className="trim l" onPointerDown={trim('left')} /><i className="trim r" onPointerDown={trim('right')} />
    </div>
  );
});

/** Cuplikan gambar dan gelombang suara, hanya bagian yang terlihat di layar. */
function Picture({ p, media, zoom, width, left, view }: { p: PlacedClip; media: Media | undefined; zoom: number; width: number; left: number; view: View }) {
  const { clip } = p, video = media && media.kind !== 'image' && media.kind !== 'audio', ready = media?.status === 'ready';
  const info = useThumbs(video ? media.id : null, ready), peaks = usePeaks(media?.hasAudio ? media.id : null, ready);
  const from = clamp(view.from - left, 0, width), to = clamp(view.to - left, 0, width);
  if (to <= from) return null;
  const tiles: number[] = [], tileW = info ? (info.tileW * THUMB_H) / info.tileH : 89;
  for (let i = Math.floor(from / tileW); i * tileW < to; i++) tiles.push(i);
  // Kecepatan rata-rata cukup untuk gelombang suara; cuplikan gambar memakai waktu sumber yang tepat.
  const per = (clip.out - clip.in) / Math.max(1e-6, p.duration) / zoom;
  return (
    <div className="clip-pic">
      {media?.kind === 'image' && ready ? <div className="tile" style={{ inset: 0, backgroundImage: `url(/api/media/${media.id}/proxy)`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }} />
        : info && media && tiles.map((i) => <div key={i} className="tile" style={{ left: i * tileW, width: tileW, height: THUMB_H, ...thumbStyle(media.id, info, toSourceTime(p, p.start + ((i + 0.5) * tileW) / zoom), THUMB_H) }} />)}
      {peaks && clip.volume > 0 && <Wave peaks={peaks} x0={Math.floor(from)} width={to - from} height={16} from={clip.in} perPixel={per} gain={clip.volume} color="rgb(255 255 255 / 62%)" />}
      {clip.speedCurve.length > 0 && <SpeedLine p={p} zoom={zoom} from={from} to={to} />}
    </div>
  );
}

/** Kurva kecepatan di atas cuplikan: garis putus-putus = 1x, di atasnya lebih cepat, di bawahnya lebih pelan. */
function SpeedLine({ p, zoom, from, to }: { p: PlacedClip; zoom: number; from: number; to: number }) {
  const points = useMemo(() => {
    const out: string[] = [], n = Math.max(2, Math.ceil((to - from) / 4));
    for (let i = 0; i <= n; i++) {
      const x = from + ((to - from) * i) / n, s = speedAt(p.clip, toSourceTime(p, p.start + x / zoom));
      out.push(`${x.toFixed(1)},${(THUMB_H * (0.5 - Math.log10(Math.max(0.1, s)) * 0.42)).toFixed(1)}`);
    }
    return out.join(' ');
  }, [p, zoom, from, to]);
  return <svg className="speed-line" aria-hidden><line x1="0" x2="100%" y1={THUMB_H / 2} y2={THUMB_H / 2} /><polyline className="edge" points={points} /><polyline points={points} /></svg>;
}

function Keys({ p, zoom }: { p: PlacedClip; zoom: number }) {
  const { clip } = p, chosen = useEditor((s) => (s.selection?.kind === 'key' && s.selection.id === clip.id ? s.selection.t : null));
  const drag = (t: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = toTimelineTime(p, t), points = [player.time, p.start, p.end];
    player.pause();
    select({ kind: 'key', id: clip.id, t });
    track(e, (dx) => {
      const next = clamp(Math.round(toSourceTime(p, at + snapDelta(points, [at], dx / zoom)) * 1000) / 1000, clip.in, clip.out);
      // Dua keyframe tidak boleh menempati waktu yang sama.
      if (clip.camera.some((k) => k.t !== t && Math.abs(k.t - next) < 0.05)) return;
      setDraft([{ op: 'clip.update', id: clip.id, patch: { camera: clip.camera.map((k) => (k.t === t ? { ...k, t: next } : k)) } }]);
      select({ kind: 'key', id: clip.id, t: next });
      player.peek(toTimelineTime(p, next));
    }, (moved) => {
      clearHints();
      player.peek(null);
      if (moved) commitDraft();
      else player.seek(clamp(at, p.start, p.end - 0.001));
    });
  };
  // key memakai urutan, bukan waktu: elemen tidak boleh diganti saat sedang digeser.
  return <>{clip.camera.map((k, i) => k.t >= clip.in - 0.001 && k.t <= clip.out + 0.001 && (
    <button key={i} type="button" className={cx('key', chosen !== null && Math.abs(chosen - k.t) < 0.001 && 'on')} style={{ left: (toTimelineTime(p, k.t) - p.start) * zoom }} aria-label="Keyframe kamera" data-tip="Geser untuk mengubah waktu, klik untuk membuka" onPointerDown={drag(k.t)}
      onContextMenu={(e) => { select({ kind: 'key', id: clip.id, t: k.t }); openMenu(e, [{ label: 'Hapus keyframe', icon: Trash2, danger: true, run: removeSelection }]); }}>
      <Diamond size={13} fill="currentColor" strokeWidth={1.5} stroke="#15191a" />
    </button>
  ))}</>;
}
