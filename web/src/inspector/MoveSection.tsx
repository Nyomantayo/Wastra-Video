import { Aperture, ArrowLeft, ArrowRight, ArrowUp, CircleDot, Globe, MoveHorizontal, Orbit, RefreshCw, RotateCw, Undo2, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import type { CameraState } from '../../../shared/camera.ts';
import { cameraMove, FLAT_MOVES, MOVES } from '../../../shared/moves.ts';
import type { CameraKeyframe, Clip } from '../../../shared/project.ts';
import { layoutClips, toTimelineTime } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { stopAnimation } from '../lib/actions.ts';
import { cameraMode, cleanCamera, keyNear } from '../lib/camera-edit.ts';
import { commit, useEditor } from '../state/editor.ts';
import { useUi } from '../state/ui.ts';
import { Section, Segmented, Switch } from '../ui/kit.tsx';

const ICONS: Record<string, LucideIcon> = { diam: CircleDot, 'planet-masuk': Globe, 'planet-keluar': Orbit, 'geser-pelan': MoveHorizontal, 'putar-penuh': RotateCw, mendekat: ZoomIn, menjauh: ZoomOut, menoleh: Undo2, jungkir: RefreshCw, 'geser-kiri': ArrowLeft, 'geser-kanan': ArrowRight, 'geser-atas': ArrowUp };

/**
 * Gerakan terakhir per klip beserta pandangan acuannya. Selama keyframe-nya belum diubah, gerakan berikutnya berangkat
 * dari pandangan yang sama; tanpa ini, mencoba "Mendekat" sesudah "Planet masuk" akan mendekat ke planetnya.
 */
const applied = new Map<string, { name: string; view: CameraState; camera: string }>();
const lastMove = (clip: Clip) => { const a = applied.get(clip.id); return a?.camera === JSON.stringify(clip.camera) ? a : undefined; };
const clipNow = (id: string) => useEditor.getState().project?.clips.find((c) => c.id === id);

function apply(name: string, clip: Clip, shown: CameraState, flat: boolean) {
  const view = cleanCamera(lastMove(clip)?.view ?? shown);
  if (name === 'diam') stopAnimation(clip, view);
  else if (!commit([{ op: 'clip.update', id: clip.id, patch: { camera: cameraMove(name, clip, view, flat ? FLAT_MOVES : MOVES) } }])) return;
  const now = clipNow(clip.id);
  if (!now) return;
  applied.set(clip.id, { name, view, camera: JSON.stringify(now.camera) });
  if (name !== 'diam') play(now);
}
/** Putar bagian yang bergerak supaya hasilnya langsung terlihat. */
function play(clip: Clip) {
  const p = layoutClips(useEditor.getState().project!.clips).find((x) => x.clip.id === clip.id), first = clip.camera.find((k) => k.ease !== 'hold') ?? clip.camera[0], last = clip.camera.at(-1);
  if (!p || !first || !last) return;
  player.pause();
  player.seek(Math.max(p.start + p.transition, toTimelineTime(p, first.t) - 0.4));
  player.play(Math.min(p.end - 0.02, toTimelineTime(p, last.t) + 0.6));
}

export function MoveSection({ clip, view, source, flat = false }: { clip: Clip; view: CameraState; source: number; flat?: boolean }) {
  const whole = useEditor((s) => s.project!.output === '360'), armed = useUi((s) => s.armed), mode = cameraMode(clip, armed), key = mode === 'static' ? undefined : keyNear(clip, source), now = lastMove(clip)?.name ?? (clip.camera.length < 2 ? 'diam' : '');
  const setEase = (ease: CameraKeyframe['ease']) => { if (key) commit([{ op: 'camera.set', id: clip.id, key: { ...key, ease } }]); };
  return (
    <Section title="Gerakan kamera" aside={mode === 'static' ? undefined : `${clip.camera.length} keyframe`} open={!flat || mode !== 'static'}>
      <p className="hint">{flat ? 'Zoom atau geser pelan supaya foto dan video diam terasa hidup.' : whole ? (clip.turnFront ? 'Tujuan proyek ini video 360: arah depan penonton ikut menoleh ke kiri/kanan sesuai keyframe, dan mereka tetap bebas melihat sekeliling.' : 'Tujuan proyek ini video 360: hanya arah di awal klip yang dipakai. Gerakan berlaku kalau diekspor jadi video biasa.') : 'Arahkan video ke hal yang menarik, lalu pilih satu gerakan.'}</p>
      {whole && !flat && <Switch label="Arah depan ikut menoleh" hint="Untuk rekaman berjalan: depan penonton mengikuti belokan jalan. Buat gerakannya pelan supaya tidak pusing." checked={clip.turnFront} onChange={(turnFront) => commit([{ op: 'clip.update', id: clip.id, patch: { turnFront } }])} />}
      <div className="view-grid">
        {Object.entries(flat ? FLAT_MOVES : MOVES).map(([name, m]) => { const Icon = ICONS[name] ?? Aperture; return <button key={name} type="button" aria-pressed={now === name} data-tip={m.hint} onClick={() => apply(name, clip, view, flat)}><Icon size={18} strokeWidth={1.8} />{m.label}</button>; })}
      </div>
      {key && clip.camera.indexOf(key) < clip.camera.length - 1 && <div className="stack" style={{ gap: 6 }}>
        <span className="label">Gerakan ke keyframe berikutnya</span>
        <Segmented label="Gerakan ke keyframe berikutnya" value={key.ease} onChange={setEase} options={[{ value: 'smooth', label: 'Halus', tip: 'Mengalir tanpa berhenti di keyframe' }, { value: 'ease', label: 'Pelan', tip: 'Mulai dan berhenti pelan' }, { value: 'linear', label: 'Rata', tip: 'Kecepatan tetap' }, { value: 'hold', label: 'Lompat', tip: 'Diam, lalu langsung pindah' }]} />
      </div>}
    </Section>
  );
}
