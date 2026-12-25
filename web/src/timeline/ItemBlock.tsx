import { Copy, PictureInPicture2, Scissors, Trash2 } from 'lucide-react';
import { memo, type PointerEvent, type ReactNode } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { OpInput } from '../../../shared/ops.ts';
import type { AudioItem, ImageOverlay, Overlay, VideoOverlay } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { duplicateSelection, removeSelection, shiftPoses, splitAtPlayhead } from '../lib/actions.ts';
import { mediaUrl } from '../lib/api.ts';
import { baseName } from '../lib/format.ts';
import { getMedia, useMedia } from '../state/app.ts';
import { commitDraft, select, setDraft, useEditor } from '../state/editor.ts';
import { track } from '../ui/drag.ts';
import { cx } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { thumbStyle, usePeaks, useThumbs } from '../ui/Thumb.tsx';
import { clearHints, PAD, snapDelta, snapPoints, type View } from './layout.ts';
import { Wave } from './Wave.tsx';

const MIN = 0.2;
type Props = { zoom: number; view: View } & ({ kind: 'overlay'; item: Overlay } | { kind: 'audio'; item: AudioItem });

/** Teks, gambar, musik, atau suara: bisa digeser bebas dan dipotong di kedua ujung. */
export const ItemBlock = memo(function ItemBlock(props: Props) {
  const { kind, item, zoom } = props, clipLike = kind === 'overlay' ? (props.item.type === 'video' ? props.item : null) : props.item.loop ? null : props.item, speed = clipLike && 'speed' in clipLike ? clipLike.speed : 1, selected = useEditor((s) => s.selection?.kind === kind && s.selection.id === item.id);
  const left = item.start * zoom + PAD, width = Math.max(6, item.duration * zoom - 1);
  const draft = (patch: { start?: number; duration?: number; in?: number; keys?: Overlay['keys'] }) => setDraft([kind === 'overlay' ? { op: 'overlay.update', id: item.id, patch } : { op: 'audio.update', id: item.id, patch }] satisfies OpInput[]);
  const pick = () => { if (!selected) select({ kind, id: item.id }); };

  const act = (what: 'move' | 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    pick();
    const points = snapPoints(useEditor.getState().project!, item.id), end = item.start + item.duration;
    // Audio dan video kecil tidak bisa lebih panjang dari rekamannya, dan memotong awalnya ikut memajukan isinya.
    const from = clipLike?.in ?? 0, length = clipLike ? getMedia(clipLike.mediaId)?.duration || Infinity : Infinity;
    track(e, (dx) => {
      const dt = dx / zoom;
      if (what === 'move') draft({ start: Math.max(0, item.start + snapDelta(points, [item.start, end], dt)) });
      else if (what === 'right') draft({ duration: clamp(item.duration + snapDelta(points, [end], dt), MIN, (length - from) / speed) });
      else {
        const back = Math.min(item.start, clipLike ? from / speed : item.start), d = clamp(snapDelta(points, [item.start], dt), -back, item.duration - MIN);
        draft({ start: item.start + d, duration: item.duration - d, ...(clipLike ? { in: Math.max(0, from + d * speed) } : {}), ...(kind === 'overlay' && props.item.keys.length ? { keys: shiftPoses(props.item, d) } : {}) });
      }
    }, (moved) => { clearHints(); if (moved) commitDraft(); });
  };
  const color = kind === 'audio' ? props.item.kind : props.item.type === 'video' ? 'pip' : 'text';
  return (
    <div className={cx('item', color, selected && 'on')} style={{ left, width }} onPointerDown={act('move')}
      onDoubleClick={() => { player.pause(); player.seek(item.start + Math.min(0.5, item.duration / 2)); }}
      onContextMenu={(e) => { pick(); openMenu(e, [
        { label: 'Potong di playhead', icon: Scissors, keys: 'S', run: splitAtPlayhead },
        { label: 'Duplikat', icon: Copy, keys: 'Ctrl D', run: duplicateSelection },
        'line',
        { label: 'Hapus', icon: Trash2, keys: 'Delete', danger: true, run: removeSelection },
      ]); }}>
      {kind === 'audio' ? <Sound a={props.item} zoom={zoom} width={width} left={left} view={props.view} /> : props.item.type === 'text' ? <Name>{props.item.text}</Name> : props.item.type === 'image' ? <Picture o={props.item} /> : <Film o={props.item} zoom={zoom} width={width} left={left} view={props.view} />}
      {kind === 'overlay' && width > 24 && props.item.keys.map((k, i) => k.t <= item.duration && <i key={i} className="pose-key" style={{ left: clamp(k.t * zoom, 6, width - 6) }} />)}
      <i className="trim l" onPointerDown={act('left')} /><i className="trim r" onPointerDown={act('right')} />
    </div>
  );
});
const Name = ({ children }: { children: ReactNode }) => <span className="item-name ellipsis">{children}</span>;

function Picture({ o }: { o: ImageOverlay }) {
  const media = useMedia(o.mediaId);
  return <><img className="item-pic" src={mediaUrl.proxy(o.mediaId)} alt="" draggable={false} /><span className="item-name ellipsis pic">{media ? baseName(media.name) : 'Gambar'}</span></>;
}
const FILM = 28;
/** Cuplikan video kecil, hanya bagian yang terlihat di layar. */
function Film({ o, zoom, width, left, view }: { o: VideoOverlay; zoom: number; width: number; left: number; view: View }) {
  const media = useMedia(o.mediaId), info = useThumbs(o.mediaId, media?.status === 'ready'), tileW = info ? (info.tileW * FILM) / info.tileH : 50, tiles: number[] = [];
  const from = clamp(view.from - left, 0, width), to = clamp(view.to - left, 0, width);
  for (let i = Math.floor(from / tileW); i * tileW < to; i++) tiles.push(i);
  return (
    <>
      {info && tiles.map((i) => <div key={i} className="tile" style={{ left: i * tileW, width: tileW, ...thumbStyle(o.mediaId, info, o.in + ((i + 0.5) * tileW * o.speed) / zoom, FILM) }} />)}
      <span className="item-name ellipsis tag"><PictureInPicture2 size={12} />{media ? baseName(media.name) : 'Video kecil'}</span>
    </>
  );
}

function Sound({ a, zoom, width, left, view }: { a: AudioItem; zoom: number; width: number; left: number; view: View }) {
  const media = useMedia(a.mediaId), peaks = usePeaks(a.mediaId, media?.status === 'ready');
  const from = clamp(view.from - left, 0, width), to = clamp(view.to - left, 0, width);
  return (
    <>
      {peaks && to > from && <Wave peaks={peaks} x0={Math.floor(from)} width={to - from} height={20} from={a.in} perPixel={1 / zoom} gain={a.volume} color="rgb(255 255 255 / 30%)" {...(a.loop && media ? { loop: media.duration } : {})} />}
      {a.fadeIn > 0 && <svg className="fade in" width={a.fadeIn * zoom} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0H10L0 10z" /></svg>}
      {a.fadeOut > 0 && <svg className="fade out" width={a.fadeOut * zoom} viewBox="0 0 10 10" preserveAspectRatio="none"><path d="M0 0H10V10z" /></svg>}
      <Name>{media?.transcript ?? (a.name || media?.name)}</Name>
    </>
  );
}
