import { Blend, Bookmark, Captions, Copy, Magnet, Mic, Music, PictureInPicture2, Plus, Scissors, Trash2, Type, Video, Volume2, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from 'react';
import { clamp } from '../../../shared/math.ts';
import type { AudioItem } from '../../../shared/project.ts';
import { layoutClips, projectDuration } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { addAudio, addClip, addMarker, duplicateSelection, removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { draggedMedia } from '../lib/drag-media.ts';
import { clock } from '../lib/format.ts';
import { isVoice } from '../panels/MusicPanel.tsx';
import { select, useEditor } from '../state/editor.ts';
import { setUi, useUi, type LeftTab } from '../state/ui.ts';
import { track } from '../ui/drag.ts';
import { cx, IconButton } from '../ui/kit.tsx';
import { CaptionBlock } from './CaptionBlock.tsx';
import { CLIP_HEIGHT, ClipBlock } from './ClipBlock.tsx';
import { ItemBlock } from './ItemBlock.tsx';
import { BeatLines, Markers } from './Markers.tsx';
import { clearHints, MAX_ZOOM, MIN_ZOOM, packLanes, PAD, rulerStep, useDragHints, type View } from './layout.ts';

export function Timeline() {
  const project = useEditor((s) => s.project!), selection = useEditor((s) => s.selection), zoom = useUi((s) => s.zoom), tall = useUi((s) => s.sizes.timeline), snap = useUi((s) => s.snap);
  const scroller = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), anchor = useRef<{ t: number; x: number } | null>(null);
  const [view, setView] = useState<View>({ from: 0, to: 2000 }), [room, setRoom] = useState(800);
  const layout = useMemo(() => layoutClips(project.clips), [project.clips]), duration = projectDuration(project);
  const texts = useMemo(() => packLanes(project.overlays.filter((o) => o.type !== 'video')), [project.overlays]), pips = useMemo(() => packLanes(project.overlays.filter((o) => o.type === 'video')), [project.overlays]);
  const [voices, music, sounds] = useMemo(() => (['voice', 'music', 'sfx'] as const).map((k) => packLanes(project.audio.filter((a) => a.kind === k))) as [AudioItem[][], AudioItem[][], AudioItem[][]], [project.audio]);
  const captions = project.captions.items, markers = project.markers;
  const last = Math.max(duration, ...project.overlays.map((o) => o.start + o.duration), ...project.audio.map((a) => a.start + a.duration), captions.at(-1)?.end ?? 0, markers.at(-1)?.t ?? 0);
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
  useEffect(() => { fit(); }, [fit]);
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
    if (reveal && (x > el.scrollLeft + el.clientWidth - HEAD - (player.playing ? 40 : 0) || x < el.scrollLeft)) el.scrollLeft = x - 60;
    line.style.transform = `translateX(${x}px)`;
    // Jangan menimpa kolom nama trek saat playhead tergulir ke kiri.
    line.style.visibility = x < el.scrollLeft - 1 ? 'hidden' : '';
  }, []);
  useEffect(() => player.onTime(() => placeHead(true)), [placeHead]);
  useLayoutEffect(() => placeHead(false), [zoom, placeHead]);

  const timeAt = (clientX: number) => Math.max(0, (clientX - scroller.current!.getBoundingClientRect().left - HEAD + scroller.current!.scrollLeft - PAD) / useUi.getState().zoom);
  const scrub = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    player.pause();
    player.seek(timeAt(e.clientX));
    track(e, (_x, _y, m) => player.seek(timeAt(m.clientX)), () => {});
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
    const index = layout.filter((p) => (p.start + p.end) / 2 < t).length;
    useDragHints.setState({ insert: layout[index]?.start ?? duration });
    if (done) { clearHints(); addClip(m, index); }
  };

  const rows = Math.max(1, texts.length) + pips.length + (captions.length ? 1 : 0) + Math.max(1, voices.length) + sounds.length + Math.max(1, music.length);
  // Bila semua trek tidak muat, barisnya dirapatkan supaya suara dan musik tetap terlihat.
  const tight = rows * 35 + CLIP_HEIGHT + 11 + 24 + (markers.length ? 21 : 0) > tall - 38;
  useEffect(measure, [rows, markers.length > 0, tight, measure]);
  // Item yang baru ditambah atau dipilih bisa berada di trek yang sedang tergulir ke bawah.
  useEffect(() => {
    const el = scroller.current!, item = selection && el.querySelector<HTMLElement>('.item.on, .clip.on');
    if (!item) return;
    const r = item.getBoundingClientRect(), box = el.getBoundingClientRect(), top = box.top + 24 + (useEditor.getState().project!.markers.length ? 20 : 0);
    if (r.bottom > box.bottom - 8) el.scrollTop += r.bottom - box.bottom + 14;
    else if (r.top < top) el.scrollTop -= top - r.top + 4;
  }, [selection?.kind, selection?.id, rows]);

  const step = rulerStep(zoom), ticks: number[] = [];
  for (let i = Math.max(0, Math.floor(view.from / zoom / step)); i * step * zoom < Math.min(view.to, width); i++) ticks.push(i);
  const props = { zoom, view };
  return (
    <section className="timeline" aria-label="Timeline">
      <div className="tl-tools">
        <IconButton icon={Scissors} tip="Potong di playhead" keys="S" disabled={!project.clips.length} onClick={splitAtPlayhead} />
        <IconButton icon={Copy} tip="Duplikat" keys="Ctrl D" disabled={!selection || selection.kind === 'caption' || selection.kind === 'marker'} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys="Delete" disabled={!selection} onClick={removeSelection} />
        <span className="sep" />
        <IconButton icon={Bookmark} tip="Beri penanda di playhead" keys="M" disabled={!project.clips.length} onClick={addMarker} />
        <IconButton icon={Magnet} tip={snap ? 'Magnet nyala: tepi menempel otomatis' : 'Magnet mati'} keys="N" on={snap} onClick={() => setUi({ snap: !snap })} />
        <span className="grow" />
        <button type="button" className="btn ghost small" data-tip="Tampilkan seluruh video" onClick={fit}>Pas layar</button>
        <IconButton icon={ZoomOut} tip="Perkecil timeline" onClick={() => setZoom(zoom / 1.4)} />
        <input className="zoom" type="range" aria-label="Zoom timeline" min={0} max={1} step={0.001} value={Math.log(zoom / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM)} style={{ '--lo': '0%', '--hi': `${(Math.log(zoom / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM)) * 100}%` } as React.CSSProperties} onChange={(e) => setZoom(MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** Number(e.target.value))} />
        <IconButton icon={ZoomIn} tip="Perbesar timeline" onClick={() => setZoom(zoom * 1.4)} />
      </div>
      <div className={cx('tl-scroll', tight && 'dense')} ref={scroller} onScroll={() => { measure(); placeHead(false); }} onDragOver={(e) => drop(e, false)} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearHints(); }} onDrop={(e) => drop(e, true)}>
        <div className="tl-body" style={{ width: width + HEAD }}>
          <div className="ruler" onPointerDown={scrub}>
            <span className="tl-head" />
            <div className="ticks" style={{ backgroundSize: `${(step * zoom) / 5}px 5px`, backgroundPosition: `${PAD}px 100%` }}>
              {ticks.map((i) => <span key={i} className="num" style={{ left: i * step * zoom + PAD }}>{clock(i * step, step < 1 ? 1 : 0)}</span>)}
            </div>
          </div>
          {markers.length > 0 && <Markers markers={markers} onEmpty={scrub} {...props} />}
          <Track icon={Type} label="Teks" lanes={texts} tab="text" add="Tambah teks" onEmpty={scrub}>{(o) => <ItemBlock key={o.id} kind="overlay" item={o} {...props} />}</Track>
          {pips.length > 0 && <Track icon={PictureInPicture2} label="Video kecil" lanes={pips} tab="media" add="" onEmpty={scrub}>{(o) => <ItemBlock key={o.id} kind="overlay" item={o} {...props} />}</Track>}
          {captions.length > 0 && <div className="track">
            <button type="button" className="tl-head" data-tip="Buka panel Teks otomatis" onClick={() => setUi({ tab: 'captions' })}><Captions size={14} />Teks otomatis</button>
            <div className="lanes"><div className={cx('lane', !project.captions.visible && 'off')} onPointerDown={(e) => { if (e.target === e.currentTarget) { select(null); scrub(e); } }}>
              {captions.map((c, i) => c.end * zoom + PAD > view.from && c.start * zoom + PAD < view.to && <CaptionBlock key={c.id} c={c} zoom={zoom} min={captions[i - 1]?.end ?? 0} max={captions[i + 1]?.start ?? Infinity} />)}
            </div></div>
          </div>}
          <div className="track main" style={{ height: CLIP_HEIGHT + 10 }}>
            <span className="tl-head"><Video size={14} />Video</span>
            <div className="lane" onPointerDown={(e) => { if (e.target === e.currentTarget) { select(null); scrub(e); } }}>
              {layout.map((p) => <ClipBlock key={p.clip.id} p={p} {...props} />)}
              {layout.slice(1).map((p) => <Joint key={p.clip.id} id={p.clip.id} x={(p.start + p.transition / 2) * zoom + PAD} span={p.transition * zoom} tiny={Math.min(p.duration, layout[p.index - 1]!.duration) * zoom < 56} on={selection?.kind === 'transition' && selection.id === p.clip.id} />)}
              {!layout.length && <button type="button" className="lane-add" onClick={() => setUi({ tab: 'media' })}><Plus size={14} />Tarik rekaman ke sini</button>}
            </div>
          </div>
          <Track icon={Mic} label="Voice over" lanes={voices} tab="voice" add="Tambah voice over" onEmpty={scrub}>{(a) => <ItemBlock key={a.id} kind="audio" item={a} {...props} />}</Track>
          {sounds.length > 0 && <Track icon={Volume2} label="Efek suara" lanes={sounds} tab="sound" add="" onEmpty={scrub}>{(a) => <ItemBlock key={a.id} kind="audio" item={a} {...props} />}</Track>}
          <Track icon={Music} label="Musik" lanes={music} tab="music" add="Tambah musik" onEmpty={scrub}>{(a) => <ItemBlock key={a.id} kind="audio" item={a} {...props} />}</Track>
          <div className="tl-lines"><BeatLines markers={markers} {...props} /><Hints zoom={zoom} /><div className="playhead" ref={head} onPointerDown={scrub}><i /></div></div>
        </div>
      </div>
    </section>
  );
}
/** Lebar kolom nama trek; sama dengan --head di timeline.css. */
const HEAD = 118;

function Track<T extends { id: string }>({ icon: Icon, label, lanes, tab, add, children, onEmpty }: { icon: LucideIcon; label: string; lanes: T[][]; tab: LeftTab; add: string; children: (item: T) => ReactNode; onEmpty: (e: PointerEvent<HTMLElement>) => void }) {
  return (
    <div className="track">
      <button type="button" className="tl-head" data-tip={`Buka panel ${label}`} onClick={() => setUi({ tab })}><Icon size={14} />{label}</button>
      <div className="lanes">
        {lanes.map((lane, i) => <div key={i} className="lane" onPointerDown={(e) => { if (e.target === e.currentTarget) { select(null); onEmpty(e); } }}>{lane.map(children)}</div>)}
        {!lanes.length && <div className="lane"><button type="button" className="lane-add" onClick={() => setUi({ tab })}><Plus size={13} />{add}</button></div>}
      </div>
    </div>
  );
}

/** Titik sambung dua klip: klik untuk memilih transisi. */
function Joint({ id, x, span, tiny, on }: { id: string; x: number; span: number; tiny: boolean; on: boolean }) {
  const shift = useDragHints((s) => s.shift !== null);
  if (shift) return null;
  return (
    <>
      {span > 0 && <i className="overlap" style={{ left: x - span / 2, width: span }} />}
      <button type="button" className={cx('joint', tiny && 'tiny', span > 0 && 'has', on && 'on')} style={{ left: x }} aria-label="Transisi antar klip" data-tip={span > 0 ? 'Ubah transisi' : 'Tambah transisi'} onPointerDown={(e) => e.stopPropagation()} onClick={() => select({ kind: 'transition', id })}>{!tiny && <Blend size={11} />}</button>
    </>
  );
}
function Hints({ zoom }: { zoom: number }) {
  const { snap, insert } = useDragHints();
  return <>{snap !== null && <i className="snap-line" style={{ left: snap * zoom + PAD }} />}{insert !== null && <i className="insert-line" style={{ left: insert * zoom + PAD }} />}</>;
}
