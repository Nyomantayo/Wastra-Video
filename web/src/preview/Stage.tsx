import { Clapperboard, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cameraAt } from '../../../shared/camera.ts';
import { clamp } from '../../../shared/math.ts';
import type { Overlay } from '../../../shared/project.ts';
import { player, usePlayback } from '../engine/player.ts';
import { addClip, currentClip } from '../lib/actions.ts';
import { pipCamera, pipSource, setCameraOps } from '../lib/camera-edit.ts';
import { poseNow, poseOps } from '../lib/overlay-keys.ts';
import { censorHit, movePinned } from '../lib/places.ts';
import { getMedia, useApp } from '../state/app.ts';
import { frameOf, snapMove, snapTargets } from '../features/titles/snap.ts';
import { pickedOverlays, pickOverlay, shiftOps, wholeGroup, withGroup } from '../features/titles/groups.ts';
import { InlineText } from '../features/titles/InlineText.tsx';
import { shown } from '../../../shared/slot.ts';
import { SlotStage } from '../features/contoh/Slots.tsx';
import { SafeArea } from '../features/titles/SafeArea.tsx';
import { commitDraft, select, selectMany, setDraft, useEditor } from '../state/editor.ts';
import { setUi, toast, useUi } from '../state/ui.ts';
import { tellSound } from '../state/uploads.ts';
import { AddMedia } from '../ui/AddMedia.tsx';
import { track } from '../ui/drag.ts';
import { Button, Spinner } from '../ui/kit.tsx';
import { lookBy, lookNow, looksAround, lookZoom, stopLook } from './audience.ts';
import { LookBar } from './LookBar.tsx';
import { dragCamera, dragFlat, editNote, finishZoom, viewAt, wheelZoom } from './look.ts';
import { ColorStage } from '../features/color/Compare.tsx';
import { MaskBox } from '../features/color/MaskBox.tsx';
import { ZoomPicker } from '../features/rekam/ZoomTool.tsx';
import { StageTools } from '../features/smart/StageTools.tsx';
import { MissingStageNote } from '../features/media/StageNote.tsx';
import { MiniMap } from './MiniMap.tsx';
import { CensorBox } from './CensorBox.tsx';
import { SelectionBox } from './SelectionBox.tsx';
import { SharpFrame } from './SharpFrame.tsx';

/** Sisi terpanjang kanvas preview; di atas ini tidak terlihat bedanya tapi berat. */
const MAX_CANVAS = 1920;

export function Stage() {
  const width = useEditor((s) => s.project!.canvas.width), height = useEditor((s) => s.project!.canvas.height), empty = useEditor((s) => !s.project!.clips.length);
  const resume = useRef(0), room = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), hud = useRef<HTMLDivElement>(null), hudTimer = useRef(0);
  const [size, setSize] = useState({ w: 0, h: 0, side: 0, below: 0 }), [error, setError] = useState(''), [grab, setGrab] = useState<'look' | 'move' | null>(null), [gpu, setGpu] = useState(0);
  const buffering = usePlayback((s) => s.buffering), online = useApp((s) => s.online), failed = usePlayback((s) => s.failed) && online, minimap = useUi((s) => s.minimap), guides = useUi((s) => s.guides), looking = useUi((s) => s.looking), pano = useEditor((s) => s.project!.output === '360');
  const picked = useEditor((s) => s.picked), overlays = useEditor((s) => s.project!.overlays);
  // Yang sedang diedit tampil tanpa animasi. Pilihan besar yang campur aduk tetap tampil seperti biasa.
  const editing = useMemo(() => new Set(picked.length === 1 && picked[0]!.kind === 'overlay' ? [picked[0]!.id] : (wholeGroup(overlays, picked) ?? []).map((o) => o.id)), [picked, overlays]);

  useEffect(() => {
    const view = document.createElement('canvas'), text = document.createElement('canvas'), videos = document.createElement('div');
    videos.className = 'video-host';
    host.current!.prepend(view, text, videos);
    try { player.attach(view, text, videos); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    // Kartu grafis bisa direset sistem (laptop bangun dari tidur, driver diperbarui). Kanvasnya dipasang ulang, isi dan playhead tetap.
    let at = 0;
    if (gpu) { player.setProject(useEditor.getState().project); player.seek(resume.current); }
    const lost = () => { at = window.setTimeout(() => { resume.current = player.time; setGpu(gpu + 1); }, 300); };
    if (gpu < 5) view.addEventListener('webglcontextlost', lost);
    return () => { clearTimeout(at); view.removeEventListener('webglcontextlost', lost); player.detach(); view.remove(); text.remove(); videos.remove(); };
  }, [gpu]);

  useLayoutEffect(() => {
    const fit = () => {
      const r = room.current!.getBoundingClientRect(), pad = 24, k = Math.min((r.width - pad) / width, (r.height - pad) / height);
      const w = Math.max(40, Math.floor(width * k)), h = Math.max(40, Math.floor(height * k));
      setSize({ w, h, side: (r.width - w) / 2, below: (r.height - h) / 2 });
    };
    fit();
    const o = new ResizeObserver(fit);
    o.observe(room.current!);
    return () => o.disconnect();
  }, [width, height]);
  useEffect(() => {
    if (!size.w) return;
    const dpr = Math.min(2, devicePixelRatio || 1), k = Math.min(dpr, MAX_CANVAS / Math.max(size.w, size.h), Math.max(width, height) / Math.max(size.w, size.h));
    player.resize(Math.round(size.w * k), Math.round(size.h * k));
  }, [size, width, height, gpu]);
  useEffect(() => { player.editing = editing; player.invalidate(); }, [editing]);
  useEffect(() => { if (looking && (!pano || empty)) stopLook(); }, [looking, pano, empty]);
  useEffect(() => stopLook, []);

  const say = (text: string) => {
    const el = hud.current!;
    el.textContent = text;
    el.dataset.on = '1';
    clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => { el.dataset.on = ''; }, 1400);
  };

  // React memasang wheel sebagai passive, padahal halaman tidak boleh ikut bergulir.
  useEffect(() => {
    const el = host.current!, wheel = (e: WheelEvent) => {
      const c = currentClip();
      if (!c?.media || player.keepAlive) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (looksAround()) { lookZoom(delta); return; }
      player.pause();
      const z = wheelZoom(c, delta);
      say(`${z.note} · zoom ${c.is360 ? `${Math.round(z.fov)}°` : `${(100 / z.fov).toFixed(1).replace('.', ',')}×`}`);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('wheel', wheel); finishZoom(); };
  }, []);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || player.keepAlive) return;
    finishZoom();
    const r = host.current!.getBoundingClientRect(), canvas = host.current!.querySelectorAll('canvas')[1]!, k = canvas.width / r.width;
    const id = player.hit((e.clientX - r.left) * k, (e.clientY - r.top) * k), project = useEditor.getState().project!;
    const overlay = id ? project.overlays.find((o) => o.id === id) : undefined;
    if (looksAround()) {
      const from = lookNow();
      setGrab('look');
      track(e, (dx, dy) => lookBy(from, dx, dy, Math.max(r.width, r.height)), (moved) => {
        setGrab(null);
        // Hanya diklik: memilih seperti biasa.
        if (moved || player.look) return;
        if (overlay) { player.pause(); select({ kind: 'overlay', id: overlay.id }); } else { const on = currentClip(); if (on) select({ kind: 'clip', id: on.clip.id }); }
      });
      return;
    }
    if (overlay) {
      player.pause();
      if (e.ctrlKey || e.metaKey || e.shiftKey) { const { chosen, picked: now } = useEditor.getState(), add = withGroup(overlay); selectMany(chosen.has(overlay.id) ? now.filter((x) => !add.some((y) => y.id === x.id)) : [...now, ...add]); return; }
      pickOverlay(overlay); dragOverlay(e, overlay, r); return;
    }
    const c = currentClip();
    if (!c) { select(null); return; }
    const chosen = useEditor.getState().selection;
    const pick = (moved = true) => {
      const censor = moved ? undefined : censorHit(c, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
      if (censor) select({ kind: 'censor', id: c.clip.id, censor: censor.id });
      else if (chosen?.id !== c.clip.id || (chosen.kind === 'censor' && !moved)) select({ kind: 'clip', id: c.clip.id });
    };
    if (c.is360) {
      const cam = viewAt(c), longSide = Math.max(r.width, r.height) * c.clip.scale;
      const wasPlaying = player.playing;
      setGrab('look');
      track(e, (dx, dy) => {
        if (player.playing) { player.pause(); }
        // Bila tadinya sedang diputar, titik yang diedit adalah posisi saat berhenti.
        const now = wasPlaying ? currentClip() ?? c : c, next = dragCamera(cam, dx, dy, longSide);
        setDraft(setCameraOps(c.clip, now.source, next));
        say(`${editNote(c)} · arah ${Math.round(((next.yaw % 360) + 540) % 360 - 180)}° · tegak ${Math.round(next.pitch)}°`);
      }, (moved) => { setGrab(null); if (moved) commitDraft(); pick(moved); });
      return;
    }
    pick(false);
    const { media } = c;
    if (c.clip.scale > 0.995 && media && (c.clip.fit === 'cover' || viewAt(c).fov < 99.5)) {
      // Bingkai penuh: yang digeser isi gambarnya.
      const cam = viewAt(c);
      setGrab('move');
      track(e, (dx, dy) => {
        player.pause();
        const next = dragFlat({ ...c, media }, cam, dx, dy, r.width, r.height);
        if (Math.abs(next.yaw - cam.yaw) + Math.abs(next.pitch - cam.pitch) < 0.05) { say('Zoom dulu dengan roda mouse, baru gambarnya bisa digeser'); return; }
        setDraft(setCameraOps(c.clip, c.source, next));
        say(`${editNote(c)} · digeser`);
      }, (moved) => { setGrab(null); if (moved) commitDraft(); });
      return;
    }
    setGrab('move');
    track(e, (dx, dy) => {
      const x = snap(c.clip.x + dx / r.width, 0, r.width), y = snap(c.clip.y + dy / r.height, 0, r.height);
      setUi({ guides: { v: x === 0 ? 0.5 : null, h: y === 0 ? 0.5 : null } });
      setDraft([{ op: 'clip.update', id: c.clip.id, patch: { x: clamp(x, -1, 1), y: clamp(y, -1, 1) } }]);
    }, (moved) => { setGrab(null); setUi({ guides: { v: null, h: null } }); if (moved) commitDraft(); });
  };
  const dragOverlay = (e: ReactPointerEvent, o: Overlay, r: DOMRect) => {
    if (o.type === 'video' && useUi.getState().aim === o.id && getMedia(o.mediaId)?.is360) {
      const at = pipSource(o, player.time), cam = cameraAt(o.camera, at), longSide = o.width * r.width * Math.max(1, 1 / o.aspect);
      setGrab('look');
      track(e, (dx, dy) => setDraft([{ op: 'overlay.update', id: o.id, patch: { camera: pipCamera(o, at, dragCamera(cam, dx, dy, longSide)) } }]), (moved) => { setGrab(null); if (moved) commitDraft(); });
      return;
    }
    setGrab('move');
    const list = pickedOverlays().some((x) => x.id === o.id) ? pickedOverlays() : [o];
    if (o.anchor && list.length === 1) { track(e, (dx, dy) => setDraft(movePinned(o, dx / r.width, dy / r.height)), (moved) => { setGrab(null); if (moved) commitDraft(); }); return; }
    const from = poseNow(o), ids = new Set(list.map((x) => x.id)), frame = frameOf(ids), targets = snapTargets(ids), reach = { x: 7 / r.width, y: 7 / r.height };
    track(e, (dx, dy, m) => {
      // Alt: geser bebas tanpa menempel.
      const s = frame && !m.altKey ? snapMove(frame, dx / r.width, dy / r.height, targets, reach) : { dx: dx / r.width, dy: dy / r.height, v: null, h: null };
      setUi({ guides: { v: s.v, h: s.h } });
      setDraft(list.length === 1 ? poseOps(o, { x: from.x + s.dx, y: from.y + s.dy }) : shiftOps(list, s.dx, s.dy));
    }, (moved) => { setGrab(null); setUi({ guides: { v: null, h: null } }); if (moved) commitDraft(); });
  };
  const dbl = () => {
    if (looking) return;
    const s = useEditor.getState(), o = s.selection?.kind === 'overlay' ? s.project!.overlays.find((x) => x.id === s.selection!.id) : undefined;
    if (!o) return;
    // Klik dua kali masuk ke satu bagian grup; pada teks langsung bisa diketik.
    select({ kind: 'overlay', id: o.id });
    if (o.type === 'text') setUi({ typing: o.id });
  };

  return (
    <div className="stage" ref={room} onPointerDown={(e) => { if (e.target === e.currentTarget) select(null); }}>
      <div className="screen" ref={host} data-grab={grab ?? ''} style={{ width: size.w, height: size.h }} onPointerDown={down} onDoubleClick={dbl}>
        {!looking && <SharpFrame />}
        {guides.v !== null && <i className="guide v" style={{ left: `${guides.v * 100}%` }} />}
        {guides.h !== null && <i className="guide h" style={{ top: `${guides.h * 100}%` }} />}
        {looking ? <LookBar /> : <>
          <SafeArea />
          <SelectionBox />
          <InlineText />
          <SlotStage />
          <StageTools />
          <ZoomPicker />
          <CensorBox />
          <MaskBox />
          <ColorStage />
        </>}
        <div className="hud num" ref={hud} role="status" />
        {buffering && <div className="buffering"><Spinner size={22} /></div>}
      </div>
      <MissingStageNote />
      {empty && !error && <EmptyStage />}
      {(error || failed) && <div className="stage-error">{error || 'Video ini tidak bisa diputar di browser. Coba “Siapkan ulang preview” dari menu media.'}</div>}
      {!empty && minimap && !looking && <MiniMap key={gpu} size={size} />}
    </div>
  );
}

const snap = (v: number, target: number, pixels: number) => (Math.abs(v - target) * pixels < 7 ? target : Math.round(v * 1e4) / 1e4);

function EmptyStage() {
  const media = useApp((s) => s.media), ready = shown(media).filter((m) => m.status === 'ready' && m.kind !== 'audio'), first = ready.find((m) => m.is360 && m.kind !== 'image') ?? ready.find((m) => m.is360) ?? ready[0];
  return (
    <div className="stage-empty">
      <Clapperboard size={30} strokeWidth={1.4} />
      <b>Mulai dari rekamanmu</b>
      <p className="muted">{first ? 'Tekan + pada rekaman di panel Media, atau tarik ke timeline.' : 'Masukkan file .insv dari kamera 360, video, atau foto.'}</p>
      {first
        ? <Button tone="primary" icon={Plus} onClick={() => addClip(first)}>Pakai {first.name.length > 26 ? `${first.name.slice(0, 24)}…` : first.name}</Button>
        : <AddMedia tone="primary" onAdded={(l) => { tellSound(l); if (l.some((m) => m.kind !== 'audio')) toast('File masuk. Setelah siap, tekan + untuk menaruhnya di timeline.'); }} />}
    </div>
  );
}
