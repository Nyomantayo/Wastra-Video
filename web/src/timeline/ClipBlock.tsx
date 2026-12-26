import { Diamond, Lock, Plus, Trash2, TriangleAlert, VolumeX } from 'lucide-react';
import { memo, useMemo, type PointerEvent } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { Clip, Media } from '../../../shared/project.ts';
import { heardTrack, mixOf, swapped } from '../../../shared/sound.ts';
import { layoutClips, speedAt, toSourceTime, toTimelineTime, type PlacedClip } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { isEmptySlot } from '../../../shared/slot.ts';
import { pickFor } from '../features/contoh/slots.ts';
import { putOps } from '../features/audio/sound.ts';
import { VolumeLine } from '../features/audio/VolumeLine.tsx';
import { openMediaDialog } from '../features/media/state.ts';
import { removeSelection } from '../lib/actions.ts';
import { keyText } from '../lib/keymap.ts';
import { getMedia, useMedia } from '../state/app.ts';
import { commit, commitDraft, select, setDraft, useEditor } from '../state/editor.ts';
import { track } from '../ui/drag.ts';
import { cx } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { thumbStyle, usePeaks, useThumbs } from '../ui/Thumb.tsx';
import { dragTimeline, press, refuseDrag, settlePress } from './drag.ts';
import { clearHints, PAD, snapDelta, snapPoints, useDragHints, type View } from './layout.ts';
import { blockMenu } from './menus.tsx';
import { Wave } from './Wave.tsx';

const MIN = 0.1;
/** Tinggi baris nama di atas cuplikan gambar. */
const NAME_H = 16;
/** Tinggi gelombang suara di dasar klip, untuk klip setinggi `height`. */
export const waveHeight = (height: number) => clamp(Math.round((height - NAME_H) * 0.44), 14, 34);
/** Di bawah lebar ini klip cukup berupa kotak: cuplikan, nama, dan pegangannya tidak akan terbaca. */
const TINY = 16;

export const ClipBlock = memo(function ClipBlock({ p, zoom, view, height, locked }: { p: PlacedClip; zoom: number; view: View; height: number; locked: boolean }) {
  const { clip } = p, media = useMedia(clip.mediaId), vacant = isEmptySlot(clip), over = useDragHints((s) => s.over === clip.id);
  const selected = useEditor((s) => s.chosen.has(clip.id)), parted = useEditor((s) => s.project!.audio.some((a) => a.clipId === clip.id));
  const shift = useDragHints((s) => (s.shift && p.index >= s.shift.index ? s.shift.seconds : 0));
  const left = (p.start + shift) * zoom + PAD, width = Math.max(3, p.duration * zoom - 1);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget, x0 = e.clientX - el.getBoundingClientRect().left;
    if (!press(e, { kind: 'clip', id: clip.id })) return;
    if (locked) return refuseDrag(e);
    if (e.altKey) { slip(e); return; }
    // Rombongan klip yang dipilih pindah bersama, urutannya tetap.
    const { picked, project } = useEditor.getState(), group = new Set(picked.filter((x) => x.kind === 'clip').map((x) => x.id)), all = layoutClips(project!.clips);
    const others = all.filter((o) => !group.has(o.clip.id)), start = all.findIndex((o) => group.has(o.clip.id)), together = all.slice(start, start + group.size).every((o) => group.has(o.clip.id));
    const same = together ? start : -1, box = el.closest('.lane')!;
    let index = same;
    dragTimeline(e, (dx) => {
      for (const b of box.querySelectorAll<HTMLElement>('.clip.on')) { b.style.transform = `translate(${dx}px, -5px)`; b.dataset.drag = '1'; }
      const t = p.start + (dx + x0) / zoom;
      index = others.filter((o) => (o.start + o.end) / 2 < t).length;
      const before = others[index - 1], after = others[index];
      useDragHints.setState({ insert: index === same ? null : before ? before.end : after ? after.start : null });
    }, (moved) => {
      for (const b of box.querySelectorAll<HTMLElement>('.clip')) { b.style.transform = ''; delete b.dataset.drag; }
      clearHints();
      if (moved) { if (index !== same && index >= 0) commit([{ op: 'clip.move', id: clip.id, index, ...(group.size > 1 ? { also: [...group].filter((id) => id !== clip.id) } : {}) }]); }
      else { settlePress({ kind: 'clip', id: clip.id }); player.pause(); player.seek(clamp(p.start + x0 / zoom, p.start, p.end - 0.001)); }
    });
  };
  /** Alt+seret: bagian rekaman yang dipakai bergeser, letak dan panjang klipnya tetap. */
  const slip = (e: PointerEvent<HTMLDivElement>) => {
    if (!media || media.kind === 'image') return;
    player.pause();
    const speed = clip.speedCurve.length ? (clip.out - clip.in) / Math.max(1e-6, p.duration) : clip.speed, whole = clip.camera.length === 2 && Math.abs(clip.camera[0]!.t - clip.in) < 0.05 && Math.abs(clip.camera[1]!.t - clip.out) < 0.05;
    dragTimeline(e, (dx, _y, m) => {
      const d = clamp((-dx / zoom) * speed, -clip.in, media.duration - clip.out), at = (t: number) => Math.round((t + d) * 1000) / 1000;
      setDraft([{ op: 'clip.update', id: clip.id, ripple: false, patch: { in: at(clip.in), out: at(clip.out), ...(clip.speedCurve.length ? { speedCurve: clip.speedCurve.map((k) => ({ ...k, t: Math.max(0, at(k.t)) })) } : {}), ...(whole ? { camera: clip.camera.map((k) => ({ ...k, t: Math.max(0, at(k.t)) })) } : {}) } }]);
      useDragHints.setState({ note: { x: m.clientX, y: m.clientY, text: `Isi klip digeser ${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1).replace('.', ',')} dtk` } });
      player.peek(clamp(player.time, p.start + p.transition + 0.001, p.end - 0.02));
    }, (moved) => { clearHints(); player.peek(null); if (moved) commitDraft(); });
  };
  const trim = (side: 'left' | 'right') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.stopPropagation();
    if (!press(e, { kind: 'clip', id: clip.id }) || locked) return;
    settlePress({ kind: 'clip', id: clip.id });
    player.pause();
    const points = snapPoints(useEditor.getState().project!, clip.id), limit = media && media.kind !== 'image' ? media.duration : Infinity, image = media?.kind === 'image';
    dragTimeline(e, (dx) => {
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

  const tiny = width < TINY;
  return (
    <div className={cx('clip', selected && 'on', (!media || media.missing) && !vacant && 'missing', tiny && 'tiny', locked && 'locked', vacant && 'vacant', over && 'over')} style={{ left, width, height }} data-id={clip.id} title={tiny ? clip.name || `Scene ${p.index + 1}` : vacant ? clip.slot?.hint : undefined} onDoubleClick={vacant ? () => void pickFor(clip.id) : undefined} onPointerDown={down} onContextMenu={(e) => blockMenu(e, 'clip', clip.id)}>
      {!tiny && <>
        {vacant ? <div className="clip-pic"><Plus aria-hidden /></div> : <Picture p={p} media={media} zoom={zoom} width={width} left={left} view={view} height={height - NAME_H} active={selected && !locked} />}
        <div className="clip-name"><span className="ellipsis">{clip.name || `Scene ${p.index + 1}`}</span>{clip.speedCurve?.length ? <em>kecepatan berubah</em> : clip.speed !== 1 && <em className="num">{String(clip.speed).replace('.', ',')}×</em>}{media?.hasAudio && clip.volume === 0 && !parted && <VolumeX size={11} />}{locked && <Lock size={10} />}</div>
        {(!media || media.missing) && <button type="button" className="lost" data-tip="File rekamannya tidak ada di tempatnya. Klik untuk mencarinya." onPointerDown={(e) => e.stopPropagation()} onClick={() => openMediaDialog(media ? { kind: 'find', id: media.id } : { kind: 'replace', id: clip.mediaId, clipId: clip.id })}><TriangleAlert size={13} />{width > 90 && <span className="ellipsis">File hilang</span>}</button>}
        {clip.camera.length > 1 && width > 56 && <Keys p={p} zoom={zoom} locked={locked} />}
        {!locked && <><i className="trim l" onPointerDown={trim('left')} /><i className="trim r" onPointerDown={trim('right')} /></>}
      </>}
    </div>
  );
});

/** Cuplikan gambar dan gelombang suara, hanya bagian yang terlihat di layar. */
function Picture({ p, media, zoom, width, left, view, height, active }: { p: PlacedClip; media: Media | undefined; zoom: number; width: number; left: number; view: View; height: number; active: boolean }) {
  const { clip } = p, video = media && media.kind !== 'image' && media.kind !== 'audio', ready = media?.status === 'ready';
  const info = useThumbs(video ? media.id : null, ready), heard = heardIn(clip), voice = useMedia(heard.mediaId), peaks = usePeaks(voice?.hasAudio ? voice.id : null, voice?.status === 'ready', heard.track), waveH = waveHeight(height + NAME_H);
  const from = clamp(view.from - left, 0, width), to = clamp(view.to - left, 0, width);
  if (to <= from) return null;
  const tiles: number[] = [], tileW = info ? (info.tileW * height) / info.tileH : (height * 16) / 9;
  for (let i = Math.floor(from / tileW); i * tileW < to; i++) tiles.push(i);
  return (
    <div className="clip-pic">
      {media?.kind === 'image' && ready ? <div className="tile" style={{ inset: 0, backgroundImage: `url(/api/media/${media.id}/proxy)`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }} />
        : info && media && tiles.map((i) => <div key={i} className="tile" style={{ left: i * tileW, width: tileW, height, ...thumbStyle(media.id, info, toSourceTime(p, p.start + ((i + 0.5) * tileW) / zoom), height) }} />)}
      {peaks && clip.volume > 0 && width > 30 && <Wave peaks={peaks} x0={Math.floor(from)} width={to - from} height={waveH} course={heard.course} zoom={zoom} loud={{ volume: clip.volume, keys: heard.keys, duration: p.duration }} color="rgb(255 255 255 / 50%)" />}
      {voice?.hasAudio && width > 30 && <VolumeLine duration={p.duration} course={clip} volume={clip.volume} keys={clip.volumeKeys} zoom={zoom} width={width} height={waveH} from={from} to={to} active={active} put={(volumeKeys, final) => putOps([{ op: 'clip.update', id: clip.id, patch: { volumeKeys } }], final)} />}
      {clip.speedCurve.length > 0 && <SpeedLine p={p} zoom={zoom} from={from} to={to} height={height} />}
    </div>
  );
}

/** Rekaman yang benar-benar terdengar dari klip ini: suaranya sendiri, atau mikrofon terpisah. */
export function heardIn(c: Clip): { mediaId: string; track: number } & ReturnType<typeof swapped> {
  const course = { in: c.in, speed: c.speed, speedCurve: c.speedCurve };
  return c.audioFrom ? { mediaId: c.audioFrom.mediaId, track: 0, ...swapped(course, c.volumeKeys, c.audioFrom) } : { mediaId: c.mediaId, track: heardTrack({ mix: mixOf(c.audioMix) }), course, keys: c.volumeKeys };
}

/** Kurva kecepatan di atas cuplikan: garis putus-putus = 1x, di atasnya lebih cepat, di bawahnya lebih pelan. */
function SpeedLine({ p, zoom, from, to, height }: { p: PlacedClip; zoom: number; from: number; to: number; height: number }) {
  const points = useMemo(() => {
    const out: string[] = [], n = Math.max(2, Math.ceil((to - from) / 4));
    for (let i = 0; i <= n; i++) {
      const x = from + ((to - from) * i) / n, s = speedAt(p.clip, toSourceTime(p, p.start + x / zoom));
      out.push(`${x.toFixed(1)},${(height * (0.5 - Math.log10(Math.max(0.1, s)) * 0.42)).toFixed(1)}`);
    }
    return out.join(' ');
  }, [p, zoom, from, to, height]);
  return <svg className="speed-line" aria-hidden><line x1="0" x2="100%" y1={height / 2} y2={height / 2} /><polyline className="edge" points={points} /><polyline points={points} /></svg>;
}

function Keys({ p, zoom, locked }: { p: PlacedClip; zoom: number; locked: boolean }) {
  const { clip } = p, chosen = useEditor((s) => (s.selection?.kind === 'key' && s.selection.id === clip.id ? s.selection.t : null));
  const drag = (t: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = toTimelineTime(p, t), points = [player.time, p.start, p.end];
    player.pause();
    select({ kind: 'key', id: clip.id, t });
    track(e, (dx) => {
      if (locked) return;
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
    <button key={i} type="button" className={cx('key', chosen !== null && Math.abs(chosen - k.t) < 0.001 && 'on')} style={{ left: (toTimelineTime(p, k.t) - p.start) * zoom }} aria-label="Keyframe kamera" data-menu data-tip="Geser untuk mengubah waktu, klik untuk membuka" onPointerDown={drag(k.t)}
      onContextMenu={(e) => { select({ kind: 'key', id: clip.id, t: k.t }); openMenu(e, [{ label: 'Hapus keyframe', icon: Trash2, keys: keyText('remove'), danger: true, run: removeSelection }]); }}>
      <Diamond size={13} fill="currentColor" strokeWidth={1.5} stroke="#15191a" />
    </button>
  ))}</>;
}

/** Seret titik sambungan: akhir klip kiri dan awal klip kanan berubah bersama, sisanya tidak bergeser. */
export function rollJoint(e: PointerEvent<HTMLElement>, a: PlacedClip, b: PlacedClip, zoom: number, click: () => void) {
  const ma = getMedia(a.clip.mediaId), mb = getMedia(b.clip.mediaId), still = (m: Media | undefined) => m?.kind === 'image', va = speedAt(a.clip, a.clip.out), vb = speedAt(b.clip, b.clip.in);
  const lo = Math.max(-(a.duration - Math.max(MIN, b.transition + a.transition)), still(mb) ? -Infinity : -b.clip.in / vb), hi = Math.min(b.duration - Math.max(MIN, b.transition), still(ma) ? Infinity : ((ma?.duration ?? a.clip.out) - a.clip.out) / va);
  const points = snapPoints(useEditor.getState().project!, new Set([a.clip.id, b.clip.id])), r3 = (v: number) => Math.round(v * 1000) / 1000;
  player.pause();
  dragTimeline(e, (dx, _y, m) => {
    const d = clamp(snapDelta(points, [b.start], dx / zoom), Math.min(0, lo), Math.max(0, hi));
    const out = d > 0 ? a.clip.out + d * va : toSourceTime(a, a.end + d), into = d < 0 ? b.clip.in + d * vb : toSourceTime(b, b.start + d);
    setDraft([
      { op: 'clip.update', id: a.clip.id, ripple: false, patch: { out: r3(out) } },
      { op: 'clip.update', id: b.clip.id, ripple: false, patch: still(mb) ? { out: r3(b.clip.out - d) } : { in: Math.max(0, r3(into)) } },
    ]);
    useDragHints.setState({ note: { x: m.clientX, y: m.clientY, text: `Sambungan digeser ${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1).replace('.', ',')} dtk` } });
    player.peek(b.start + d + b.transition + 0.001);
  }, (moved) => { clearHints(); player.peek(null); if (moved) commitDraft(); else click(); });
}
