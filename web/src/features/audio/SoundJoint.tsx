/** Pegangan di bawah sambungan klip: geser ke kiri supaya suara klip berikutnya masuk lebih awal, ke kanan supaya suara klip sebelumnya diteruskan. */
import type { KeyboardEvent, PointerEvent } from 'react';
import { clamp } from '../../../../shared/math.ts';
import type { Joint } from '../../../../shared/sound.ts';
import type { PlacedClip } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { useMedia } from '../../state/app.ts';
import { commitDraft, useEditor } from '../../state/editor.ts';
import { heardIn, waveHeight } from '../../timeline/ClipBlock.tsx';
import { PAD, useDragHints } from '../../timeline/layout.ts';
import { Wave } from '../../timeline/Wave.tsx';
import { dragTimeline } from '../../timeline/drag.ts';
import { cx } from '../../ui/kit.tsx';
import { usePeaks } from '../../ui/Thumb.tsx';
import { putOps } from './sound.ts';

export function SoundJoint({ a, b, joint, zoom, height }: { a: PlacedClip; b: PlacedClip; joint: Joint; zoom: number; /** tinggi klip */ height: number }) {
  const near = useEditor((s) => s.chosen.has(a.clip.id) || s.chosen.has(b.clip.id)), shift = useDragHints((s) => s.shift !== null);
  const cut = b.clip.audioCut, moved = Math.abs(cut) > 0.004, middle = b.start + b.transition / 2, at = (joint.from + joint.to) / 2;
  if (shift || joint.max - joint.min < 0.1 || (!near && !moved)) return null;
  const put = (v: number, final: boolean) => putOps([{ op: 'clip.update', id: b.clip.id, patch: { audioCut: Math.round(clamp(v, joint.min - b.start, joint.max - b.start) * 100) / 100 } }], final);
  const drag = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    player.pause();
    // Menempel kembali ke potongan gambarnya, supaya mudah dibatalkan.
    dragTimeline(e, (dx) => { const v = cut + dx / zoom; put(Math.abs(v * zoom) < 5 ? 0 : v, false); }, (done) => { if (done) commitDraft(); });
  };
  const press = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -0.05, ArrowRight: 0.05, Delete: -cut }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    put(cut + step, true);
  };
  const early = at < middle, from = Math.min(at, middle), to = Math.max(at, middle);
  return (
    <>
      {moved && <Spill p={early ? b : a} from={from} to={to} zoom={zoom} height={waveHeight(height)} />}
      <button type="button" className={cx('sound-joint', moved && 'moved')} style={{ left: at * zoom + PAD, height: waveHeight(height) }} onPointerDown={drag} onKeyDown={press} onDoubleClick={() => put(0, true)}
        aria-label={`Titik ganti suara, ${moved ? `${Math.abs(cut).toFixed(2).replace('.', ',')} detik ${early ? 'lebih awal' : 'lebih lambat'}` : 'bersamaan dengan gambar'}`} data-tip="Geser: suara berganti lebih awal atau lebih lambat dari gambarnya" />
    </>
  );
}

/** Suara klip tetangga yang terdengar di bawah gambar klip lain. */
function Spill({ p, from, to, zoom, height }: { p: PlacedClip; from: number; to: number; zoom: number; height: number }) {
  const heard = heardIn(p.clip), media = useMedia(heard.mediaId), peaks = usePeaks(media?.hasAudio ? media.id : null, media?.status === 'ready', heard.track), width = (to - from) * zoom;
  // Gelombangnya digambar dari awal klipnya sendiri, jadi pikselnya bisa negatif (sebelum klip mulai).
  const x0 = (from - p.start) * zoom;
  return <div className="sound-spill" style={{ left: from * zoom + PAD, width, height }}>{peaks && <div style={{ position: 'absolute', left: -x0, top: 0 }}><Wave peaks={peaks} x0={x0} width={width} height={height} course={heard.course} zoom={zoom} loud={{ volume: p.clip.volume, keys: heard.keys, duration: Infinity }} color="rgb(255 255 255 / 70%)" /></div>}</div>;
}
