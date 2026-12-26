import { ChartNoAxesColumn, Frame, ChevronLeft, ChevronRight, Diamond, Map as MapIcon, Maximize, Pause, Play, Settings2, SkipBack, Sparkle, StepBack, StepForward, TriangleAlert, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { projectDuration } from '../../../shared/timeline.ts';
import { player, usePlayback } from '../engine/player.ts';
import { CompareButtons } from '../features/color/Compare.tsx';
import { useColor } from '../features/color/state.ts';
import { PhotoButton } from '../features/photo/PhotoButton.tsx';
import { jumpKey, toggleKey, useCurrentClip } from '../lib/actions.ts';
import { cameraMode, keyNear } from '../lib/camera-edit.ts';
import { useKeyText } from '../lib/keymap.ts';
import { timecode } from '../lib/format.ts';
import { useApp } from '../state/app.ts';
import { useEditor } from '../state/editor.ts';
import { setPreview, useUi } from '../state/ui.ts';
import { cx, IconButton } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';

export function Transport() {
  const playing = usePlayback((s) => s.playing), rate = usePlayback((s) => s.rate), minimap = useUi((s) => s.minimap), sharp = useUi((s) => s.sharp), safe = useUi((s) => s.safe), meter = useUi((s) => s.meter), [level, setLevel] = useState(1), code = useRef<HTMLSpanElement>(null);
  const project = useEditor((s) => s.project!), has360 = useApp((s) => project.clips.some((c) => s.media.find((m) => m.id === c.mediaId)?.is360));
  useEffect(() => player.onTime((t) => { if (code.current) code.current.textContent = timecode(t, player.project?.canvas.fps ?? 30); }), []);
  const volume = (v: number) => { setLevel(v); player.mixer.level = v; player.mixer.applyLevel(); };
  const full = () => void (document.fullscreenElement ? document.exitFullscreen() : document.querySelector('.center')?.requestFullscreen());
  return (
    <div className="transport">
      <CameraKeys />
      <div className="play-group">
        <IconButton icon={SkipBack} tip="Ke awal" keys="Home" onClick={() => { player.pause(); player.seek(0); }} />
        <IconButton icon={StepBack} tip="Mundur 1 frame" keys="←" onClick={() => player.step(-1)} />
        <button type="button" className="play" aria-label={playing ? 'Jeda' : 'Putar'} data-tip={playing ? 'Jeda' : 'Putar'} data-keys="Spasi" onClick={() => player.toggle()}>{playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}</button>
        <IconButton icon={StepForward} tip="Maju 1 frame" keys="→" onClick={() => player.step(1)} />
      </div>
      <div className="transport-end">
        {playing && rate !== 1 && <span className="rate num" role="status">{rate < 0 ? 'Mundur ' : ''}{Math.abs(rate)}×</span>}
        <span className="time num"><span ref={code} /> <span className="faint">/ {timecode(projectDuration(project), project.canvas.fps)}</span></span>
        <IconButton icon={level ? Volume2 : VolumeX} tip={level ? 'Bisukan preview' : 'Bunyikan preview'} onClick={() => volume(level ? 0 : 1)} />
        <CompareButtons />
        <IconButton icon={Settings2} tip="Pilihan preview" onClick={(e) => openMenu(e, [
          ...(has360 ? [{ label: 'Peta panorama', icon: MapIcon, on: minimap, run: () => setPreview({ minimap: !minimap }) }] : []),
          { label: 'Tajam saat jeda', icon: Sparkle, on: sharp, run: () => setPreview({ sharp: !sharp }) },
          { label: 'Garis area aman', icon: Frame, on: safe, run: () => setPreview({ safe: !safe }) },
          { label: 'Tandai bagian tanpa detail', icon: TriangleAlert, on: useColor.getState().zebra, run: () => useColor.setState((s) => ({ zebra: !s.zebra })) },
          { label: 'Pengukur suara', icon: ChartNoAxesColumn, on: meter, run: () => setPreview({ meter: !meter }) },
        ])} />
        <PhotoButton />
        <IconButton icon={Maximize} tip="Layar penuh" onClick={full} />
      </div>
    </div>
  );
}

/** Keyframe kamera (360) atau zoom dan geser (video biasa) untuk klip yang sedang tampil. */
function CameraKeys() {
  const armed = useUi((s) => s.armed), c = useCurrentClip(), keys = useKeyText();
  if (!c?.media) return <div className="keys" />;
  const mode = cameraMode(c.clip, armed), on = mode !== 'static' && !!keyNear(c.clip, c.source);
  return (
    <div className="keys">
      <button type="button" className={cx('key-btn', on && 'on')} data-keys={keys('key')} data-tip={on ? 'Hapus keyframe di posisi ini' : mode === 'static' ? (c.is360 ? 'Mulai animasi kamera dari pandangan ini' : 'Mulai animasi zoom dan geser dari sini') : 'Kunci pandangan di waktu ini'} onClick={toggleKey}>
        <Diamond size={14} fill={on ? 'currentColor' : 'none'} />{on ? 'Hapus keyframe' : 'Tambah keyframe'}
      </button>
      {mode === 'static' ? <span className="hint ellipsis">{c.is360 ? 'Pandangan tetap' : 'Zoom tetap'}</span> : <>
        <IconButton icon={ChevronLeft} tip="Keyframe sebelumnya" keys={keys('prevKey')} onClick={() => jumpKey(-1)} />
        <span className="hint num" style={{ whiteSpace: 'nowrap' }}>{c.clip.camera.length} keyframe</span>
        <IconButton icon={ChevronRight} tip="Keyframe berikutnya" keys={keys('nextKey')} onClick={() => jumpKey(1)} />
      </>}
    </div>
  );
}
