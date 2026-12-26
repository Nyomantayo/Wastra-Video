import { ArrowLeftToLine, ArrowRightToLine, AudioWaveform, Blend, Bookmark, Captions, Copy, Layers, Link2, Link2Off, Magnet, Mic, Music, Plus, Scissors, Trash2, Video, Volume2, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent, type ReactNode } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { AudioItem, TrackId } from '../../../shared/project.ts';
import { clipStarts, jointsOf } from '../../../shared/sound.ts';
import { layoutClips, projectDuration, type PlacedClip } from '../../../shared/timeline.ts';
import { layersOf, overlayLanes, trackGain, trackOf } from '../../../shared/tracks.ts';
import { player } from '../engine/player.ts';
import { isEmptySlot } from '../../../shared/slot.ts';
import { fillFrom } from '../features/contoh/slots.ts';
import { SoundJoint } from '../features/audio/SoundJoint.tsx';
import { addAudio, addClip, addMarker, duplicateSelection, removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { draggedMedia } from '../lib/drag-media.ts';
import { clock } from '../lib/format.ts';
import { useKeyText } from '../lib/keymap.ts';
import { toggleRipple, toggleSnap, trimToPlayhead } from '../lib/timeline-edit.ts';
import { isVoice } from '../panels/MusicPanel.tsx';
import { useApp } from '../state/app.ts';
import { select, selectMany, togglePick, useEditor, type Picked } from '../state/editor.ts';
import { setUi, useUi, type LeftTab } from '../state/ui.ts';
import { cx, IconButton } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { CaptionBlock } from './CaptionBlock.tsx';
import { ClipBlock, rollJoint } from './ClipBlock.tsx';
import { dragTimeline } from './drag.ts';
import { ItemBlock } from './ItemBlock.tsx';
import { BeatLines, Markers } from './Markers.tsx';
import { clearHints, DENSE_LANE, HEAD, MAX_ZOOM, MIN_ZOOM, packLanes, PAD, ROWS, rulerStep, snapDelta, snapPoints, stableLayout, useDragHints, type View } from './layout.ts';
import { emptyMenu, rangeMenu } from './menus.tsx';
import { GroupBlock } from '../features/titles/GroupBlock.tsx';
import { RangeBand } from './RangeBand.tsx';
import { TrackHead } from './TrackHead.tsx';
import { timelineView } from './view.ts';

const SOUNDS = ['clip', 'voice', 'sfx', 'music'] as const;
/** Lajur tiap suara: yang bertumpuk waktunya turun ke lajur berikutnya. */
const soundRows = (items: AudioItem[]) => { const lanes = packLanes(items); return { items, count: lanes.length, row: new Map(lanes.flatMap((l, i) => l.map((x) => [x.id, i] as const))) }; };

export function Timeline() {
  const project = useEditor((s) => s.project!), selection = useEditor((s) => s.selection), chosen = useEditor((s) => s.chosen), zoom = useUi((s) => s.zoom), tall = useUi((s) => s.sizes.timeline), size = useUi((s) => s.rows);
  const scroller = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), anchor = useRef<{ t: number; x: number } | null>(null), kept = useRef<PlacedClip[]>([]);
  const [view, setView] = useState<View>({ from: 0, to: 2000 }), [room, setRoom] = useState(800);
  const layout = useMemo(() => (kept.current = stableLayout(kept.current, layoutClips(project.clips))), [project.clips]), duration = projectDuration(project);
  const layers = useMemo(() => { const lane = overlayLanes(project.overlays); return { lane, list: layersOf(project.overlays), count: Math.max(0, ...lane.values()) + (lane.size ? 1 : 0) }; }, [project.overlays]);
  const sounds = useMemo(() => Object.fromEntries(SOUNDS.map((k) => [k, soundRows(project.audio.filter((a) => a.kind === k))])) as Record<(typeof SOUNDS)[number], ReturnType<typeof soundRows>>, [project.audio]);
  const media = useApp((s) => s.media), joints = useMemo(() => jointsOf(layout, clipStarts(layout, project.canvas.fps), (id) => media.find((m) => m.id === id)), [layout, project.canvas.fps, media]);
  const captions = project.captions.items, markers = project.markers;
  const last = Math.max(duration, project.overlays.reduce((m, o) => Math.max(m, o.start + o.duration), 0), project.audio.reduce((m, a) => Math.max(m, a.start + a.duration), 0), captions.at(-1)?.end ?? 0, markers.at(-1)?.t ?? 0);
  const width = Math.max(room, last * zoom + PAD + Math.min(400, room * 0.4));

  // Bagian yang terlihat dibulatkan supaya menggulir tidak merender ulang tiap piksel.
  const measure = useCallback(() => {
    const el = scroller.current!, step = 300, from = Math.floor(el.scrollLeft / step) * step - step, to = from + Math.ceil(el.clientWidth / step + 3) * step;
    setRoom(el.clientWidth - HEAD);
    el.dataset.more = el.scrollHeight - el.scrollTop - el.clientHeight > 6 ? '1' : '';
    setView((v) => (v.from === from && v.to === to ? v : { from, to }));
  }, []);
  useLayoutEffect(() => {
    measure();
    const o = new ResizeObserver(measure);
    o.observe(scroller.current!);
    return () => o.disconnect();
  }, [measure]);

  const setZoom = useCallback((next: number, at?: number) => {
    const el = scroller.current!, old = useUi.getState().zoom, z = clamp(next, MIN_ZOOM, MAX_ZOOM);
    const x = at ?? clamp(player.time * old + PAD - el.scrollLeft, 0, el.clientWidth - HEAD);
    anchor.current = { t: (el.scrollLeft + x - PAD) / old, x };
    setUi({ zoom: z });
  }, []);
  // Titik di bawah kursor tetap di tempat saat zoom berubah.
  useLayoutEffect(() => {
    const a = anchor.current;
    if (a) { scroller.current!.scrollLeft = a.t * zoom + PAD - a.x; anchor.current = null; measure(); }
  }, [zoom, measure]);
  const fit = useCallback(() => {
    const p = useEditor.getState().project, d = p ? projectDuration(p) : 0, w = scroller.current!.clientWidth - HEAD;
    if (d > 0) setUi({ zoom: clamp((w - PAD * 2 - 30) / d, MIN_ZOOM, 120) });
    scroller.current!.scrollLeft = 0;
  }, []);
  useEffect(() => { fit(); Object.assign(timelineView, { fit, zoom: (k: number) => setZoom(useUi.getState().zoom * k) }); }, [fit, setZoom]);
  // Klip baru: bila tadinya seluruh video terlihat, tetap perlihatkan seluruhnya. Zoom yang dipilih sendiri tidak diganggu.
  const before = useRef({ clips: project.clips.length, duration });
  useEffect(() => {
    const old = before.current, el = scroller.current!;
    if (project.clips.length > old.clips && el.scrollLeft < 1 && old.duration * useUi.getState().zoom + PAD <= el.clientWidth - HEAD && duration * useUi.getState().zoom + PAD > el.clientWidth - HEAD || (!old.clips && project.clips.length)) fit();
    before.current = { clips: project.clips.length, duration };
  }, [project.clips.length, duration, fit]);
  // Seluruh isi diganti sekaligus (edit otomatis, atau dikembalikan): tampilkan utuh lagi.
  const ids = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(project.clips.map((c) => c.id)), replaced = ids.current.size > 0 && now.size > 0 && ![...now].some((id) => ids.current.has(id));
    ids.current = now;
    if (replaced) fit();
  }, [project.clips, fit]);

  useEffect(() => {
    const el = scroller.current!, wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom(useUi.getState().zoom * Math.exp(-clamp(e.deltaY, -120, 120) * 0.0022), e.clientX - el.getBoundingClientRect().left - HEAD);
      } else if (!e.shiftKey && !e.deltaX && el.scrollHeight <= el.clientHeight + 1) { e.preventDefault(); el.scrollLeft += e.deltaY; }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [setZoom]);

  /** reveal: gulirkan timeline bila playhead berpindah ke luar layar (bukan saat pengguna sendiri yang menggulir). */
  const placeHead = useCallback((reveal: boolean) => {
    const el = scroller.current, line = head.current, x = player.time * useUi.getState().zoom + PAD;
    if (!el || !line) return;
    if (reveal && (x > el.scrollLeft + el.clientWidth - HEAD - (player.playing ? 40 : 0) || x < el.scrollLeft)) el.scrollLeft = x - (player.playing && player.rate < 0 ? el.clientWidth - HEAD - 60 : 60);
    line.style.transform = `translateX(${x}px)`;
    // Jangan menimpa kolom nama trek saat playhead tergulir ke kiri.
    line.style.visibility = x < el.scrollLeft - 1 ? 'hidden' : '';
  }, []);
  useEffect(() => player.onTime(() => placeHead(true)), [placeHead]);
  useLayoutEffect(() => placeHead(false), [zoom, placeHead]);

  const timeAt = (clientX: number) => Math.max(0, (clientX - scroller.current!.getBoundingClientRect().left - HEAD + scroller.current!.scrollLeft - PAD) / useUi.getState().zoom);
  /** Penggaris: seret untuk menggeser playhead. Dengan Shift, playhead menempel ke tepi klip, item, dan penanda. */
  const scrub = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    player.pause();
    const points = snapPoints(useEditor.getState().project!, '').filter((_, i) => i !== 1), go = (m: { clientX: number; shiftKey: boolean }) => { const t = timeAt(m.clientX); player.seek(t + snapDelta(points, [t], 0, m.shiftKey)); };
    go(e);
    dragTimeline(e, (_x, _y, m) => go(m), clearHints);
  };

  const lane = size === 'm' && (Math.max(1, layers.count) + (captions.length ? 1 : 0) + SOUNDS.reduce((n, k) => n + Math.max(k === 'sfx' ? 0 : 1, sounds[k].count), 0)) * 35 + ROWS.m.clip + 11 + 24 + (markers.length ? 21 : 0) > tall - 38 ? DENSE_LANE : ROWS[size].lane, clipH = ROWS[size].clip;
  const locked = (t: TrackId) => trackOf(project, t).locked;

  /** Semua blok beserta letaknya, untuk kotak pilih. Dihitung dari data karena blok di luar layar tidak digambar. */
  const blocks = () => {
    const p = useEditor.getState().project!, out: { x: Picked; from: number; to: number; y0: number; y1: number }[] = [], base = body.current!.getBoundingClientRect().top;
    const topOf = (t: TrackId) => { const r = body.current!.querySelector(`[data-track="${t}"] .lanes`)?.getBoundingClientRect(); return r ? r.top - base : 0; };
    const put = (t: TrackId, list: { x: Picked; from: number; to: number; row: number }[], h: number) => { if (trackOf(p, t).locked || !list.length) return; const y = topOf(t); for (const b of list) out.push({ x: b.x, from: b.from, to: b.to, y0: y + b.row * h, y1: y + (b.row + 1) * h }); };
    put('overlay', p.overlays.map((o) => ({ x: { kind: 'overlay', id: o.id }, from: o.start, to: o.start + o.duration, row: layers.count - 1 - layers.lane.get(o.id)! })), lane);
    put('caption', p.captions.items.map((c) => ({ x: { kind: 'caption', id: c.id }, from: c.start, to: c.end, row: 0 })), lane);
    put('video', layoutClips(p.clips).map((c) => ({ x: { kind: 'clip', id: c.clip.id }, from: c.start, to: c.end, row: 0 })), clipH + 10);
    for (const k of SOUNDS) put(k, sounds[k].items.map((a) => ({ x: { kind: 'audio', id: a.id }, from: a.start, to: a.start + a.duration, row: sounds[k].row.get(a.id)! })), lane);
    return out;
  };
  /** Area kosong: klik memindahkan playhead dan melepas pilihan, seret membuat kotak pilih. */
  const empty = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive || e.target !== e.currentTarget) return;
    e.stopPropagation();
    const r = body.current!.getBoundingClientRect(), x0 = e.clientX - r.left - HEAD, y0 = e.clientY - r.top, old = e.ctrlKey || e.metaKey || e.shiftKey ? useEditor.getState().picked : [], list = blocks(), z = useUi.getState().zoom;
    let key = '';
    dragTimeline(e, (dx, dy) => {
      const x1 = x0 + dx, y1 = y0 + dy, box = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(dx), h: Math.abs(dy) }, a = (box.x - PAD) / z, b = (box.x + box.w - PAD) / z;
      useDragHints.setState({ box });
      const hit = list.filter((i) => i.to > a && i.from < b && i.y1 > box.y && i.y0 < box.y + box.h).map((i) => i.x), now = hit.map((i) => i.id).join();
      if (now !== key) { key = now; if (hit.length + old.length) selectMany([...old, ...hit]); else select(null); }
    }, (moved) => { clearHints(); if (!moved) { if (!old.length) select(null); player.pause(); player.seek(timeAt(e.clientX)); } });
  };

  // ---- menaruh media dari panel ----
  const drop = (e: DragEvent, done: boolean) => {
    const m = draggedMedia();
    if (!m) return;
    e.preventDefault();
    e.stopPropagation();
    const t = timeAt(e.clientX);
    if (m.kind === 'audio') {
      useDragHints.setState({ insert: t });
      if (done) { clearHints(); addAudio(m, isVoice(m) ? 'voice' : 'music', t); }
      return;
    }
    // Di atas bagian kosong, rekamannya mengisi bagian itu, bukan disisipkan di sebelahnya.
    const vacant = layout.find((p) => isEmptySlot(p.clip) && t >= p.start && t < p.end);
    useDragHints.setState({ over: vacant?.clip.id ?? null });
    if (vacant) { useDragHints.setState({ insert: null }); if (done) { clearHints(); void fillFrom([m], vacant.clip); } return; }
    const index = layout.filter((p) => (p.start + p.end) / 2 < t).length;
    useDragHints.setState({ insert: layout[index]?.start ?? duration });
    if (done) { clearHints(); addClip(m, index); }
  };

  const rows = layers.count + SOUNDS.reduce((n, k) => n + sounds[k].count, 0) + (captions.length ? 1 : 0);
  useEffect(measure, [rows, markers.length > 0, lane, clipH, measure]);
  // Item yang baru ditambah atau dipilih bisa berada di trek yang sedang tergulir ke bawah.
  useEffect(() => {
    const el = scroller.current!, item = selection && el.querySelector<HTMLElement>(`[data-id="${CSS.escape(selection.id)}"]`);
    if (!item) return;
    const r = item.getBoundingClientRect(), box = el.getBoundingClientRect(), top = box.top + 24 + (useEditor.getState().project!.markers.length ? 20 : 0);
    if (r.bottom > box.bottom - 8) el.scrollTop += r.bottom - box.bottom + 14;
    else if (r.top < top) el.scrollTop -= top - r.top + 4;
  }, [selection?.kind, selection?.id, rows]);

  const step = rulerStep(zoom), ticks: number[] = [];
  for (let i = Math.max(0, Math.floor(view.from / zoom / step)); i * step * zoom < Math.min(view.to, width); i++) ticks.push(i);
  const props = { zoom, view }, lo = (view.from - PAD) / zoom, hi = (view.to - PAD) / zoom;
  /** Yang di luar layar tidak digambar, kecuali yang terpilih: bisa jadi sedang digeser. */
  const seen = (id: string, from: number, to: number) => (to > lo && from < hi) || chosen.has(id);
  const track = { onEmpty: empty, lane };
  return (
    <section className="timeline" aria-label="Timeline">
      <Tools zoom={zoom} setZoom={setZoom} fit={fit} />
      <div className={cx('tl-scroll', lane < 30 && 'dense')} ref={scroller} style={{ '--lane': `${lane}px` } as CSSProperties} onScroll={() => { measure(); placeHead(false); }} onDragOver={(e) => drop(e, false)} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearHints(); }} onDrop={(e) => drop(e, true)}>
        <div className="tl-body" ref={body} style={{ width: width + HEAD }} onPointerDown={empty} onContextMenu={(e) => openMenu(e, emptyMenu(timeAt(e.clientX)))}>
          <div className="ruler" onPointerDown={scrub} onContextMenu={(e) => openMenu(e, rangeMenu(timeAt(e.clientX)))}>
            <span className="tl-head" />
            <div className="ticks" style={{ backgroundSize: `${(step * zoom) / 5}px 5px`, backgroundPosition: `${PAD}px 100%` }}>
              {ticks.map((i) => <span key={i} className="num" style={{ left: i * step * zoom + PAD }}>{clock(i * step, step < 1 ? 1 : 0)}</span>)}
              {project.range && <RangeBand range={project.range} zoom={zoom} />}
            </div>
          </div>
          {markers.length > 0 && <Markers markers={markers} onEmpty={scrub} {...props} />}
          <Track id="overlay" icon={Layers} tab="text" add="Tambah teks" count={layers.count} off={trackOf(project, 'overlay').hidden} {...track}>
            {layers.list.map((l) => { const o = l.items[0]!, n = layers.lane.get(o.id)!; return seen(o.id, l.start, l.start + l.duration) && (l.items.length > 1 ? <GroupBlock key={o.group} layer={l} index={n} layers={layers.count} zoom={zoom} top={(layers.count - 1 - n) * lane + (lane < 30 ? 2 : 3)} lane={lane} locked={locked('overlay')} /> : <ItemBlock key={o.id} kind="overlay" item={o} layer={n} layers={layers.count} top={(layers.count - 1 - n) * lane + (lane < 30 ? 2 : 3)} lane={lane} locked={locked('overlay')} {...props} />); })}
          </Track>
          {captions.length > 0 && <Track id="caption" icon={Captions} tab="captions" count={1} off={!project.captions.visible} {...track}>
            {captions.map((c, i) => seen(c.id, c.start, c.end) && <CaptionBlock key={c.id} c={c} zoom={zoom} min={captions[i - 1]?.end ?? 0} max={captions[i + 1]?.start ?? Infinity} lane={lane} locked={locked('caption')} />)}
          </Track>}
          <div className="track main" data-track="video" style={{ height: clipH + 10 }}>
            <TrackHead track="video" icon={Video} tab="media" />
            <div className={cx('lanes lane', trackOf(project, 'video').hidden && 'off')} onPointerDown={empty}>
              {layout.map((p) => seen(p.clip.id, p.start, p.end) && <ClipBlock key={p.clip.id} p={p} height={clipH} locked={locked('video')} {...props} />)}
              {layout.slice(1).map((p) => p.end > lo && p.start < hi && <Joint key={p.clip.id} a={layout[p.index - 1]!} b={p} zoom={zoom} locked={locked('video')} />)}
              {!locked('video') && layout.slice(1).map((p) => p.end > lo && p.start < hi && joints[p.index] && <SoundJoint key={p.clip.id} a={layout[p.index - 1]!} b={p} joint={joints[p.index]!} zoom={zoom} height={clipH} />)}
              {!layout.length && <button type="button" className="lane-add" onClick={() => setUi({ tab: 'media' })}><Plus size={14} />Tarik rekaman ke sini</button>}
            </div>
          </div>
          {SOUNDS.map((k) => ((k !== 'sfx' && k !== 'clip') || sounds[k].count > 0) && (
            <Track key={k} id={k} icon={{ clip: AudioWaveform, voice: Mic, sfx: Volume2, music: Music }[k]} tab={({ clip: 'media', voice: 'voice', sfx: 'sound', music: 'music' } as const)[k]} add={{ clip: '', voice: 'Tambah voice over', sfx: '', music: 'Tambah musik' }[k]} count={sounds[k].count} off={!trackGain(project, k)} {...track}>
              {sounds[k].items.map((a) => seen(a.id, a.start, a.start + a.duration) && <ItemBlock key={a.id} kind="audio" item={a} top={sounds[k].row.get(a.id)! * lane + (lane < 30 ? 2 : 3)} lane={lane} locked={locked(k)} {...props} />)}
            </Track>
          ))}
          <div className="tl-fill" onPointerDown={empty}><span className="tl-head" /></div>
          <div className="tl-lines">
            {project.range && <><i className="range-edge" style={{ left: project.range.from * zoom + PAD }} /><i className="range-edge" style={{ left: project.range.to * zoom + PAD }} /></>}
            <BeatLines markers={markers} {...props} /><Hints zoom={zoom} /><div className="playhead" ref={head} onPointerDown={scrub}><i /></div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Tools({ zoom, setZoom, fit }: { zoom: number; setZoom: (z: number) => void; fit: () => void }) {
  const empty = useEditor((s) => !s.project!.clips.length), count = useEditor((s) => s.picked.length), kind = useEditor((s) => s.selection?.kind), snap = useUi((s) => s.snap), ripple = useUi((s) => s.ripple), keys = useKeyText();
  const at = Math.log(zoom / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM);
  return (
    <div className="tl-tools">
      <IconButton icon={Scissors} tip="Potong di playhead" keys={keys('split')} disabled={empty} onClick={splitAtPlayhead} />
      <IconButton icon={ArrowRightToLine} tip="Buang bagian klip sebelum playhead" keys={keys('trimStart')} disabled={empty} onClick={() => trimToPlayhead('start')} />
      <IconButton icon={ArrowLeftToLine} tip="Buang bagian klip setelah playhead" keys={keys('trimEnd')} disabled={empty} onClick={() => trimToPlayhead('end')} />
      <IconButton icon={Copy} tip="Duplikat" keys={keys('duplicate')} disabled={!count || (count === 1 && (kind === 'caption' || kind === 'marker'))} onClick={duplicateSelection} />
      <IconButton icon={Trash2} tip="Hapus" keys={keys('remove')} disabled={!count} onClick={removeSelection} />
      <span className="sep" />
      <IconButton icon={Bookmark} tip="Beri penanda di playhead" keys={keys('marker')} disabled={empty} onClick={addMarker} />
      <IconButton icon={Magnet} tip={snap ? 'Magnet nyala: tepi menempel otomatis' : 'Magnet mati'} keys={keys('snap')} on={snap} onClick={toggleSnap} />
      <IconButton icon={ripple ? Link2 : Link2Off} tip={ripple ? 'Ikut bergeser nyala: teks dan suara mengikuti klipnya' : 'Ikut bergeser mati: teks dan suara tetap di waktunya'} keys={keys('ripple')} on={ripple} onClick={toggleRipple} />
      {count > 1 && <button type="button" className="btn ghost small" data-tip="Lepas pilihan" data-keys={keys('deselect')} onClick={() => select(null)}><span className="num">{count} dipilih</span></button>}
      <span className="grow" />
      <button type="button" className="btn ghost small" data-tip="Tampilkan seluruh video" data-keys={keys('fit')} onClick={fit}>Pas layar</button>
      <IconButton icon={ZoomOut} tip="Perkecil timeline" keys={keys('zoomOut')} onClick={() => setZoom(zoom / 1.4)} />
      <input className="zoom" type="range" aria-label="Zoom timeline" min={0} max={1} step={0.001} value={at} style={{ '--lo': '0%', '--hi': `${at * 100}%` } as CSSProperties} onChange={(e) => setZoom(MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** Number(e.target.value))} />
      <IconButton icon={ZoomIn} tip="Perbesar timeline" keys={keys('zoomIn')} onClick={() => setZoom(zoom * 1.4)} />
    </div>
  );
}

function Track({ id, icon, tab, add, count, lane, off, children, onEmpty }: { id: TrackId; icon: typeof Mic; tab: LeftTab; add?: string; count: number; lane: number; off?: boolean; children: ReactNode; onEmpty: (e: PointerEvent<HTMLElement>) => void }) {
  return (
    <div className="track" data-track={id}>
      <TrackHead track={id} icon={icon} tab={tab} />
      <div className={cx('lanes', off && 'off')} style={{ height: Math.max(1, count) * lane }} onPointerDown={onEmpty}>
        {children}
        {!count && add && <button type="button" className="lane-add" onClick={() => setUi({ tab })}><Plus size={13} />{add}</button>}
      </div>
    </div>
  );
}

/** Titik sambung dua klip: klik untuk memilih transisi, seret untuk menggeser sambungannya. */
function Joint({ a, b, zoom, locked }: { a: PlacedClip; b: PlacedClip; zoom: number; locked: boolean }) {
  const shift = useDragHints((s) => s.shift !== null || s.insert !== null), on = useEditor((s) => s.chosen.has(`transition:${b.clip.id}`)), id = b.clip.id;
  const x = (b.start + b.transition / 2) * zoom + PAD, span = b.transition * zoom, small = Math.min(a.duration, b.duration) * zoom;
  // Klip yang sangat sempit tidak menyisakan tempat untuk tombol; klipnya sendiri harus tetap bisa diklik.
  if (shift || (small < 18 && !on)) return null;
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.shiftKey) { togglePick({ kind: 'transition', id }); return; }
    const pick = () => select({ kind: 'transition', id });
    if (locked) pick(); else rollJoint(e, a, b, zoom, pick);
  };
  return (
    <>
      {span > 0 && <i className="overlap" style={{ left: x - span / 2, width: span }} />}
      <button type="button" className={cx('joint', small < 56 && 'tiny', span > 0 && 'has', on && 'on')} style={{ left: x }} aria-label="Transisi antar klip" data-menu data-tip={`${span > 0 ? 'Ubah transisi' : 'Tambah transisi'}. Seret untuk menggeser sambungannya`} onPointerDown={down} onClick={(e) => { if (!e.detail) select({ kind: 'transition', id }); }}
        onContextMenu={(e) => { select({ kind: 'transition', id }); openMenu(e, [{ label: 'Hapus transisi', icon: Trash2, disabled: !span, danger: true, run: removeSelection }]); }}>{small >= 56 && <Blend size={11} />}</button>
    </>
  );
}
function Hints({ zoom }: { zoom: number }) {
  const { snap, insert, box, note } = useDragHints();
  return <>
    {snap !== null && <i className="snap-line" style={{ left: snap * zoom + PAD }} />}{insert !== null && <i className="insert-line" style={{ left: insert * zoom + PAD }} />}
    {box && <i className="pick-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
    {note && <span className="drag-note num" style={{ left: note.x + 14, top: note.y - 30 }}>{note.text}</span>}
  </>;
}
