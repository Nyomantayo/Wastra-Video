import { PictureInPicture2 } from 'lucide-react';
import { memo, type PointerEvent, type ReactNode } from 'react';
import { clamp } from '../../../shared/math.ts';
import { heardTrack, mixOf } from '../../../shared/sound.ts';
import { clipDuration, sourceAt } from '../../../shared/timeline.ts';
import type { OpInput } from '../../../shared/ops.ts';
import { SHAPE_LABELS } from '../../../shared/shapes.ts';
import type { AudioItem, ImageOverlay, Overlay, VideoOverlay, VolumeKey } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { putOps, shiftVolume } from '../features/audio/sound.ts';
import { VolumeLine } from '../features/audio/VolumeLine.tsx';
import { shiftPoses } from '../lib/actions.ts';
import { mediaUrl } from '../lib/api.ts';
import { baseName } from '../lib/format.ts';
import { getMedia, useMedia } from '../state/app.ts';
import { commitDraft, setDraft, useEditor } from '../state/editor.ts';
import { cx } from '../ui/kit.tsx';
import { thumbStyle, usePeaks, useThumbs } from '../ui/Thumb.tsx';
import { companions, dragTimeline, groupEdges, press, refuseDrag, settlePress } from './drag.ts';
import { clearHints, PAD, snapDelta, snapPoints, useDragHints, type View } from './layout.ts';
import { blockMenu } from './menus.tsx';
import { Wave } from './Wave.tsx';

const MIN = 0.2;
/** Di bawah lebar ini blok hanya berupa kotak warna. */
const TINY = 12;
type Props = { zoom: number; view: View; /** jarak dari atas trek dan tinggi lajur, piksel */ top: number; lane: number; locked: boolean } & ({ kind: 'overlay'; item: Overlay; /** nomor lajur sekarang, 0 = paling bawah, dan banyaknya lajur */ layer: number; layers: number } | { kind: 'audio'; item: AudioItem });

/** Teks, gambar, musik, atau suara: bisa digeser bebas dan dipotong di kedua ujung. Teks dan gambar juga bisa dipindah lajurnya. */
export const ItemBlock = memo(function ItemBlock(props: Props) {
  const { kind, item, zoom, top, lane, locked } = props, clipLike = kind === 'overlay' ? (props.item.type === 'video' ? props.item : null) : props.item.loop ? null : props.item, selected = useEditor((s) => s.chosen.has(item.id));
  const left = item.start * zoom + PAD, width = Math.max(3, item.duration * zoom - 1), tiny = width < TINY, height = lane - (lane < 30 ? 4 : 6);
  const patchOp = (patch: { start?: number; duration?: number; in?: number; keys?: Overlay['keys']; volumeKeys?: VolumeKey[] }): OpInput => (kind === 'overlay' ? { op: 'overlay.update', id: item.id, patch } : { op: 'audio.update', id: item.id, patch });

  const act = (what: 'move' | 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!press(e, { kind, id: item.id })) return;
    if (locked) return refuseDrag(e);
    const project = useEditor.getState().project!, group = what === 'move' ? companions(item.id) : null, points = snapPoints(project, group ?? item.id), end = item.start + item.duration;
    // Audio dan video kecil tidak bisa lebih panjang dari rekamannya, dan memotong awalnya ikut memajukan isinya.
    const from = clipLike?.in ?? 0, length = clipLike ? getMedia(clipLike.mediaId)?.duration || Infinity : Infinity;
    // Suara video bisa punya kurva kecepatan, jadi sisa rekaman dihitung lewat kurva itu.
    const course = clipLike ? { in: from, speed: clipLike.speed, speedCurve: 'speedCurve' in clipLike ? clipLike.speedCurve : [] } : null, used = course ? sourceAt(course, item.duration) - from : 0;
    const longest = course && length < Infinity ? clipDuration({ ...course, out: length }) : Infinity, before = course ? clipDuration({ ...course, in: 0, out: from }) : Infinity;
    const slip = what === 'move' && e.altKey && clipLike, { edges, first } = group ? groupEdges(project, group) : { edges: [item.start, end], first: item.start };
    dragTimeline(e, (dx, dy, m) => {
      const dt = dx / zoom;
      if (slip) {
        const d = clamp((-dt * used) / item.duration, -from, Math.max(-from, length - from - used));
        setDraft([patchOp({ in: Math.max(0, from + d) })]);
        useDragHints.setState({ note: { x: m.clientX, y: m.clientY, text: `Isi digeser ${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1).replace('.', ',')} dtk` } });
      } else if (group) setDraft([{ op: 'items.move', ids: [...group], by: Math.max(-first, snapDelta(points, edges, dt)) }]);
      else if (what === 'move') {
        const rows = Math.abs(dy) > lane * 0.6 ? Math.round(-dy / lane) : 0;
        // Tangan yang memindah lajur jarang lurus sempurna; geseran waktu yang kecil diabaikan.
        const start = rows && Math.abs(dx) < 8 ? item.start : Math.max(0, item.start + snapDelta(points, edges, dt));
        // Satu lajur di atas yang teratas, atau di bawah yang terbawah, membuat lajur baru.
        const to = kind === 'overlay' && rows ? clamp(props.layer + rows, -1, props.layers) : null;
        setDraft([patchOp({ start }), ...(to !== null && kind === 'overlay' && to !== props.layer ? [{ op: 'overlay.order' as const, id: item.id, lane: to }] : [])]);
      } else if (what === 'right') setDraft([patchOp({ duration: clamp(item.duration + snapDelta(points, [end], dt), MIN, Math.max(MIN, longest)) })]);
      else {
        const back = Math.min(item.start, before), d = clamp(snapDelta(points, [item.start], dt), -back, item.duration - MIN);
        setDraft([patchOp({ start: item.start + d, duration: item.duration - d, ...(course ? { in: Math.max(0, d < 0 ? backTo(course, -d) : sourceAt(course, d)) } : {}), ...(kind === 'audio' && props.item.loop && props.item.volumeKeys.length ? { volumeKeys: shiftVolume(props.item.volumeKeys, props.item.in, d) } : {}), ...(kind === 'overlay' && props.item.keys.length ? { keys: shiftPoses(props.item, d) } : {}) })]);
      }
    }, (moved) => { clearHints(); if (moved) commitDraft(); else settlePress({ kind, id: item.id }); });
  };
  const color = kind === 'audio' ? (props.item.kind === 'clip' ? 'own' : props.item.kind) : props.item.type === 'video' ? 'pip' : 'text', name = kind === 'audio' ? props.item.name : props.item.type === 'text' ? (props.item.route ? props.item.text.replace(/[{}]/g, '') : props.item.text) : undefined;
  return (
    <div className={cx('item', color, selected && 'on', tiny && 'tiny', locked && 'locked')} style={{ left, width, top, height, lineHeight: `${height}px` }} data-id={item.id} title={tiny ? name : undefined} onPointerDown={act('move')}
      onDoubleClick={() => { player.pause(); player.seek(item.start + Math.min(0.5, item.duration / 2)); }}
      onContextMenu={(e) => blockMenu(e, kind, item.id)}>
      {!tiny && <>
        {kind === 'audio' ? <Sound a={props.item} zoom={zoom} width={width} left={left} view={props.view} height={height} active={selected && !locked} /> : props.item.type === 'text' ? <Name>{props.item.accent || props.item.route ? props.item.text.replace(/[*{}]/g, '') : props.item.text}</Name> : props.item.type === 'shape' ? <Name>{SHAPE_LABELS[props.item.shape]}</Name> : props.item.type === 'image' ? <Picture o={props.item} /> : <Film o={props.item} zoom={zoom} width={width} left={left} view={props.view} height={height} active={selected && !locked} />}
        {kind === 'overlay' && width > 24 && props.item.keys.map((k, i) => k.t >= 0 && k.t <= item.duration && <i key={i} className="pose-key" style={{ left: clamp(k.t * zoom, 6, width - 6) }} />)}
        {!locked && <><i className="trim l" onPointerDown={act('left')} /><i className="trim r" onPointerDown={act('right')} /></>}
      </>}
    </div>
  );
});
/** Waktu sumber `back` detik timeline sebelum course.in. */
function backTo(c: { in: number; speed: number; speedCurve: AudioItem['speedCurve'] }, back: number): number {
  if (!c.speedCurve.length) return c.in - back * c.speed;
  let lo = 0, hi = c.in;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (clipDuration({ ...c, in: mid, out: c.in }) > back) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const Name = ({ children }: { children: ReactNode }) => <span className="item-name ellipsis">{children}</span>;

function Picture({ o }: { o: ImageOverlay }) {
  const media = useMedia(o.mediaId);
  return <><img className="item-pic" src={mediaUrl.proxy(o.mediaId)} alt="" draggable={false} /><span className="item-name ellipsis pic">{media ? baseName(media.name) : 'Gambar'}</span></>;
}
/** Cuplikan video kecil, hanya bagian yang terlihat di layar. */
function Film({ o, zoom, width, left, view, height, active }: { o: VideoOverlay; zoom: number; width: number; left: number; view: View; height: number; active: boolean }) {
  const media = useMedia(o.mediaId), info = useThumbs(o.mediaId, media?.status === 'ready'), tileW = info ? (info.tileW * height) / info.tileH : 50, tiles: number[] = [];
  const from = clamp(view.from - left, 0, width), to = clamp(view.to - left, 0, width);
  for (let i = Math.floor(from / tileW); i * tileW < to; i++) tiles.push(i);
  return (
    <>
      {info && tiles.map((i) => <div key={i} className="tile" style={{ left: i * tileW, width: tileW, ...thumbStyle(o.mediaId, info, o.in + ((i + 0.5) * tileW * o.speed) / zoom, height) }} />)}
      <span className="item-name ellipsis tag"><PictureInPicture2 size={12} />{media ? baseName(media.name) : 'Video kecil'}</span>
      {media?.hasAudio && <VolumeLine duration={o.duration} course={{ in: o.in, speed: o.speed, speedCurve: [] }} volume={o.volume} keys={o.volumeKeys} zoom={zoom} width={width} height={height} from={from} to={to} active={active} put={(volumeKeys, final) => putOps([{ op: 'overlay.update', id: o.id, patch: { volumeKeys } }], final)} />}
    </>
  );
}

function Sound({ a, zoom, width, left, view, height, active }: { a: AudioItem; zoom: number; width: number; left: number; view: View; height: number; active: boolean }) {
  const media = useMedia(a.mediaId), peaks = usePeaks(a.mediaId, media?.status === 'ready', heardTrack({ mix: mixOf(a.audioMix) }));
  const from = clamp(view.from - left, 0, width), to = clamp(view.to - left, 0, width);
  return (
    <>
      {peaks && to > from && <Wave peaks={peaks} x0={Math.floor(from)} width={to - from} height={height - 6} course={a} zoom={zoom} loud={{ volume: a.volume, keys: a.volumeKeys, duration: a.duration, fadeIn: a.fadeIn, fadeOut: a.fadeOut }} color="rgb(255 255 255 / 30%)" {...(a.loop && media ? { loop: media.duration } : {})} />}
      {a.fadeIn > 0 && <svg className="fade in" width={a.fadeIn * zoom} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0H10L0 10z" /></svg>}
      {a.fadeOut > 0 && <svg className="fade out" width={a.fadeOut * zoom} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0H10V10z" /></svg>}
      <Name>{media?.transcript ?? (a.name || media?.name)}</Name>
      <VolumeLine duration={a.duration} course={a} volume={a.volume} keys={a.volumeKeys} zoom={zoom} width={width} height={height} from={from} to={to} active={active} put={(volumeKeys, final) => putOps([{ op: 'audio.update', id: a.id, patch: { volumeKeys } }], final)} />
    </>
  );
}
