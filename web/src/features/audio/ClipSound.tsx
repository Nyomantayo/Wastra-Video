/** Bagian "Suara" untuk klip: volume, gaya suara, titik ganti suara (J/L cut), pisahkan suara, dan mikrofon terpisah. */
import { ChartNoAxesColumn, Link2, Mic, Unlink2 } from 'lucide-react';
import { useState } from 'react';
import { clipStarts, jointsOf } from '../../../../shared/sound.ts';
import { layoutClips, sourceAt, type PlacedClip } from '../../../../shared/timeline.ts';
import type { Media } from '../../../../shared/project.ts';
import { usePlayback } from '../../engine/player.ts';
import { changeClip } from '../../inspector/change.ts';
import { getMedia, useApp } from '../../state/app.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { Button, Section, Slider } from '../../ui/kit.tsx';
import { More } from '../common/bits.tsx';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { attachMic, attachSound, detachSound, matchLoudness } from './sound.ts';
import { SoundTools, TrackFields, VolumeFields, type Heard, type Put } from './SoundTools.tsx';

const seconds = (v: number) => Math.abs(v).toFixed(2).replace('.', ','), when = (v: number) => (Math.abs(v) < 0.004 ? '' : v < 0 ? ' lebih awal (detik)' : ' lebih lambat (detik)');

export function ClipSound({ p, media }: { p: PlacedClip; media: Media | undefined }) {
  const { clip } = p, project = useEditor((s) => s.project!), set = changeClip(clip.id), parted = project.audio.filter((a) => a.clipId === clip.id);
  const at = usePlayback((s) => (s.time >= p.start && s.time <= p.end ? Math.round(sourceAt(clip, s.time - p.start) * 1000) / 1000 : null));
  if (!media?.hasAudio && !clip.audioFrom) return null;
  if (parted.length) return (
    <Section title="Suara" aside="dipisah">
      <p className="hint">Suara klip ini ada di jalur Suara video, jadi bisa digeser dan dipotong sendiri.</p>
      <div className="row">
        <Button size="small" onClick={() => select({ kind: 'audio', id: parted[0]!.id })}>Buka suaranya</Button>
        <Button size="small" icon={Link2} onClick={() => attachSound(clip.id)}>Satukan lagi</Button>
      </div>
    </Section>
  );
  const h: Heard = { volume: clip.volume, volumeKeys: clip.volumeKeys, audioFx: clip.audioFx, enhance: clip.audioEnhance, audioMix: clip.audioMix };
  const put: Put = ({ enhance, ...patch }, f) => set({ ...patch, ...(enhance ? { audioEnhance: enhance } : {}) }, f);
  return (
    <Section title="Suara" aside={clip.volume <= 0 ? 'bisu' : undefined}>
      <VolumeFields h={h} put={put} at={at} />
      {clip.volume > 0 && <>
        <TrackFields h={h} put={put} media={media} />
        <SoundTools h={h} put={put} />
        <CutField p={p} />
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Button size="small" icon={Unlink2} disabled={!!clip.audioFrom} data-tip={clip.audioFrom ? 'Kembalikan ke suara kamera dulu' : 'Suara jadi balok sendiri di timeline'} onClick={() => detachSound(clip.id)}>Pisahkan suara</Button>
          <Even />
        </div>
      </>}
      {media && media.kind !== 'audio' && <MicField p={p} media={media} />}
    </Section>
  );
}

/** Titik ganti suara dari klip sebelumnya ke klip ini. */
function CutField({ p }: { p: PlacedClip }) {
  const clips = useEditor((s) => s.project!.clips), fps = useEditor((s) => s.project!.canvas.fps), set = changeClip(p.clip.id);
  if (!p.index) return null;
  const layout = layoutClips(clips), starts = clipStarts(layout, fps), joint = jointsOf(layout, starts, getMedia)[p.index], at = starts[p.index]!;
  const min = joint ? Math.max(-5, Math.ceil((joint.min - at) * 20) / 20) : 0, max = joint ? Math.min(5, Math.floor((joint.max - at) * 20) / 20) : 0;
  if (max - min < 0.1) return null;
  return <Slider label={`Suara mulai${when(p.clip.audioCut) || ' bersama gambar'}`} hint="Suara klip ini masuk sebelum gambarnya, atau suara klip sebelumnya diteruskan dulu" value={Math.min(max, Math.max(min, p.clip.audioCut))} min={min} max={max} step={0.05} origin={0} format={{ show: seconds, parse: (n) => n }} onChange={(audioCut, f) => set({ audioCut }, f)} />;
}

/** Tombol samakan kenyaringan untuk seluruh proyek; hanya berguna bila ada lebih dari satu suara. */
export function Even() {
  const busy = useTask('loudness').running, many = useEditor((s) => s.project!.clips.length + s.project!.audio.filter((a) => a.kind === 'voice' || a.kind === 'clip').length > 1);
  if (!many) return null;
  return <>
    <Button size="small" icon={ChartNoAxesColumn} disabled={busy} data-tip="Semua klip dan voice over dibuat sama kerasnya. Musik tidak diubah." onClick={() => void matchLoudness()}>Samakan kenyaringan</Button>
    <TaskStatus of="loudness" onRetry={() => void matchLoudness()} />
  </>;
}

function MicField({ p, media }: { p: PlacedClip; media: Media }) {
  const { clip } = p, library = useApp((s) => s.media), from = clip.audioFrom, set = changeClip(clip.id), [picked, setPicked] = useState('');
  const mics = library.filter((m) => m.id !== media.id && m.hasAudio && m.status === 'ready' && m.kind !== 'image'), busy = useTask('sync').running;
  const drop = () => commit(useEditor.getState().project!.clips.filter((c) => c.mediaId === clip.mediaId && c.audioFrom).map((c) => ({ op: 'clip.update' as const, id: c.id, patch: { audioFrom: null } })));
  if (from) return (
    <More label={`Mikrofon: ${getMedia(from.mediaId)?.name ?? 'rekaman lain'}`}>
      <Slider label="Suara kamera ikut terdengar" value={from.keep} min={0} max={1} mul={100} unit="%" origin={0} onChange={(keep, f) => set({ audioFrom: { ...from, keep } }, f)} />
      <Fine key={from.mediaId} offset={from.offset} put={(offset, f) => set({ audioFrom: { ...from, offset } }, f)} />
      <Button size="small" onClick={drop}>Kembali ke suara kamera</Button>
    </More>
  );
  return (
    <More label="Mikrofon terpisah">
      <p className="hint">Merekam suara dengan alat lain? Pilih rekamannya, lalu dicocokkan otomatis dengan suara kamera.</p>
      {mics.length ? <>
        <select className="field" aria-label="Rekaman mikrofon" value={picked} onChange={(e) => setPicked(e.target.value)}><option value="">Pilih rekaman…</option>{mics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <Button size="small" icon={Mic} disabled={!picked || busy} onClick={() => { const mic = getMedia(picked); if (mic) void attachMic(clip, mic); }}>Cocokkan</Button>
      </> : <p className="hint">Belum ada rekaman lain yang bersuara. Impor dulu lewat Media.</p>}
      <TaskStatus of="sync" />
    </More>
  );
}
/** Pergeseran kecil dari hasil pencocokan. Titik nolnya tetap selama pengatur ini terbuka, supaya tidak ikut lari saat digeser. */
function Fine({ offset, put }: { offset: number; put: (v: number, final: boolean) => void }) {
  const [base] = useState(offset), moved = base - offset;
  return <Slider label={`Geser halus${when(moved) && `:${when(moved)}`}`} hint="Bila gerak bibir dan suara masih terasa meleset" value={moved} min={Math.min(-0.2, moved)} max={Math.max(0.2, moved)} step={0.005} origin={0} format={{ show: seconds, parse: (n) => n }} onChange={(v, f) => put(Math.round((base - v) * 1e5) / 1e5, f)} />;
}
