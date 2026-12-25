import { AudioWaveform, Copy, Link2, Scissors, Trash2 } from 'lucide-react';
import type { OpInput } from '../../../shared/ops.ts';
import type { AudioItem } from '../../../shared/project.ts';
import { projectDuration, sourceAt } from '../../../shared/timeline.ts';
import { usePlayback } from '../engine/player.ts';
import { Even } from '../features/audio/ClipSound.tsx';
import { alignToVideo, attachSound } from '../features/audio/sound.ts';
import { SoundTools, TrackFields, VolumeFields, type Heard } from '../features/audio/SoundTools.tsx';
import { TaskStatus } from '../features/common/tasks.tsx';
import { duplicateSelection, removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { keyText } from '../lib/keymap.ts';
import { clock } from '../lib/format.ts';
import { Ducking } from '../panels/Ducking.tsx';
import { useMedia } from '../state/app.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { Button, IconButton, Section, Segmented, Slider, Switch, TextField } from '../ui/kit.tsx';

export function AudioInspector({ a }: { a: AudioItem }) {
  const media = useMedia(a.mediaId), total = useEditor((s) => projectDuration(s.project!));
  const at = usePlayback((s) => (s.time >= a.start && s.time <= a.start + a.duration ? Math.round(sourceAt(a, s.time - a.start) * 1000) / 1000 : null));
  const h: Heard = { volume: a.volume, volumeKeys: a.volumeKeys, audioFx: a.audioFx, enhance: a.enhance, audioMix: a.audioMix };
  const set = (patch: Partial<Omit<AudioItem, 'id' | 'mediaId' | 'audioFx'>> & { audioFx?: Partial<AudioItem['audioFx']> }, final = true) => {
    const ops: OpInput[] = [{ op: 'audio.update', id: a.id, patch }];
    if (final) commit(ops); else setDraft(ops);
  };
  const fades = Math.min(10, a.duration / 2), source = media?.duration ?? 0;
  return (
    <>
      <div className="inspector-head">
        <b className="grow">{a.kind === 'voice' ? 'Voice over' : a.kind === 'music' ? 'Musik' : a.kind === 'clip' ? 'Suara video' : 'Efek suara'}</b>
        <IconButton icon={Scissors} tip="Potong di playhead" keys={keyText('split')} onClick={splitAtPlayhead} />
        <IconButton icon={Copy} tip="Duplikat" keys={keyText('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} />
      </div>
      <div className="stack" style={{ padding: '0 12px 14px' }}>
        <TextField label="Nama" value={a.name} placeholder={media?.name} max={200} onCommit={(name) => set({ name })} />
        {media?.transcript && <div className="transcript"><p>{media.transcript}</p><Button size="small" onClick={() => setUi({ tab: 'voice', voiceMode: 'type', script: media.transcript! })}>Pakai naskah ini lagi</Button></div>}
      </div>
      <Section title="Volume">
        <VolumeFields h={h} put={set} at={at} />
        <Slider label="Muncul perlahan" value={Math.min(a.fadeIn, fades)} min={0} max={fades} step={0.1} digits={1} unit=" dtk" onChange={(fadeIn, f) => set({ fadeIn }, f)} />
        <Slider label="Hilang perlahan" value={Math.min(a.fadeOut, fades)} min={0} max={fades} step={0.1} digits={1} unit=" dtk" onChange={(fadeOut, f) => set({ fadeOut }, f)} />
        {a.kind === 'music' && <Switch label="Sambung halus ke musik lain" hint="Bila dua musik bertumpuk, yang lama menghilang selagi yang baru muncul." checked={a.crossfade} onChange={(crossfade) => set({ crossfade })} />}
        {a.kind !== 'music' && a.kind !== 'sfx' && <div className="row" style={{ flexWrap: 'wrap' }}><Even /></div>}
      </Section>
      {a.kind === 'clip' && <Section title="Suara video">
        <TrackFields h={h} put={set} media={media} />
        {a.clipId ? <><p className="hint">Suara ini ikut klipnya bila klipnya digeser. Tarik ujungnya supaya terdengar lebih awal atau lebih lama dari gambarnya.</p><Button size="small" icon={Link2} onClick={() => attachSound(a.clipId!)}>Satukan lagi dengan klipnya</Button></> : <p className="hint">Klip asalnya sudah dihapus, suaranya tetap ada.</p>}
      </Section>}
      <Section title="Gaya suara" open={a.kind !== 'music'}><SoundTools h={h} put={set} /></Section>
      <Section title="Waktu" aside={`${clock(a.start)} sampai ${clock(a.start + a.duration)}`}>
        {a.kind !== 'clip' && <Switch label="Ulangi terus" hint="Audio diputar lagi dari awal bila lebih pendek dari durasinya." checked={a.loop} onChange={(loop) => set(loop ? { loop, duration: Math.max(a.duration, total - a.start) } : { loop, duration: Math.min(a.duration, Math.max(0.1, source - a.in)) })} />}
        {source > 0 && a.kind !== 'clip' && <Slider label="Mulai dari detik ke" value={a.in} min={0} max={Math.max(0.1, source - 0.1)} step={0.1} digits={1} unit=" dtk" onChange={(v, f) => set({ in: v, ...(a.loop ? {} : { duration: Math.min(a.duration, source - v) }) }, f)} />}
        {a.kind !== 'clip' && a.kind !== 'sfx' && !a.loop && <><Button size="small" icon={AudioWaveform} data-tip="Untuk rekaman mikrofon atau alat lain yang merekam kejadian yang sama" onClick={() => void alignToVideo(a)}>Cocokkan dengan suara video</Button><TaskStatus of="sync" /></>}
      </Section>
      {a.kind !== 'clip' && <Section title="Jenis" open={false}>
        <Segmented label="Jenis audio" value={a.kind} onChange={(kind) => set({ kind })} options={[{ value: 'music', label: 'Musik' }, { value: 'voice', label: 'Suara' }, { value: 'sfx', label: 'Efek' }]} />
        <p className="hint">Saat jenisnya Suara, musik dan suara video ikut mengecil.</p>
      </Section>}
      <Section title="Peredam otomatis"><Ducking /></Section>
    </>
  );
}
