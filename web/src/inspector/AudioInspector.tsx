import { Copy, Scissors, Trash2 } from 'lucide-react';
import type { OpInput } from '../../../shared/ops.ts';
import type { AudioItem } from '../../../shared/project.ts';
import { projectDuration } from '../../../shared/timeline.ts';
import { duplicateSelection, removeSelection, splitAtPlayhead } from '../lib/actions.ts';
import { keyText } from '../lib/keymap.ts';
import { clock } from '../lib/format.ts';
import { Ducking } from '../panels/Ducking.tsx';
import { useMedia } from '../state/app.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { Button, IconButton, Section, Segmented, Slider, Switch, TextField } from '../ui/kit.tsx';
import { Enhance } from './SpeedSection.tsx';

export function AudioInspector({ a }: { a: AudioItem }) {
  const media = useMedia(a.mediaId), total = useEditor((s) => projectDuration(s.project!));
  const set = (patch: Partial<Omit<AudioItem, 'id' | 'mediaId'>>, final = true) => {
    const ops: OpInput[] = [{ op: 'audio.update', id: a.id, patch }];
    if (final) commit(ops); else setDraft(ops);
  };
  const fades = Math.min(10, a.duration / 2), source = media?.duration ?? 0;
  return (
    <>
      <div className="inspector-head">
        <b className="grow">{a.kind === 'voice' ? 'Voice over' : a.kind === 'music' ? 'Musik' : 'Efek suara'}</b>
        <IconButton icon={Scissors} tip="Potong di playhead" keys={keyText('split')} onClick={splitAtPlayhead} />
        <IconButton icon={Copy} tip="Duplikat" keys={keyText('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} />
      </div>
      <div className="stack" style={{ padding: '0 12px 14px' }}>
        <TextField label="Nama" value={a.name} placeholder={media?.name} max={200} onCommit={(name) => set({ name })} />
        {media?.transcript && <div className="transcript"><p>{media.transcript}</p><Button size="small" onClick={() => setUi({ tab: 'voice', voiceMode: 'type', script: media.transcript! })}>Pakai naskah ini lagi</Button></div>}
      </div>
      <Section title="Volume">
        <Slider label="Volume" value={a.volume} min={0} max={2} mul={100} unit="%" origin={1} onChange={(volume, f) => set({ volume }, f)} />
        <Slider label="Muncul perlahan" value={Math.min(a.fadeIn, fades)} min={0} max={fades} step={0.1} digits={1} unit=" dtk" onChange={(fadeIn, f) => set({ fadeIn }, f)} />
        <Slider label="Hilang perlahan" value={Math.min(a.fadeOut, fades)} min={0} max={fades} step={0.1} digits={1} unit=" dtk" onChange={(fadeOut, f) => set({ fadeOut }, f)} />
        {a.kind === 'voice' && <Enhance value={a.enhance} onChange={(enhance) => set({ enhance })} />}
      </Section>
      <Section title="Waktu" aside={`${clock(a.start)} sampai ${clock(a.start + a.duration)}`}>
        <Switch label="Ulangi terus" hint="Audio diputar lagi dari awal bila lebih pendek dari durasinya." checked={a.loop} onChange={(loop) => set(loop ? { loop, duration: Math.max(a.duration, total - a.start) } : { loop, duration: Math.min(a.duration, Math.max(0.1, source - a.in)) })} />
        {source > 0 && <Slider label="Mulai dari detik ke" value={a.in} min={0} max={Math.max(0.1, source - 0.1)} step={0.1} digits={1} unit=" dtk" onChange={(v, f) => set({ in: v, ...(a.loop ? {} : { duration: Math.min(a.duration, source - v) }) }, f)} />}
      </Section>
      <Section title="Jenis" open={false}>
        <Segmented label="Jenis audio" value={a.kind} onChange={(kind) => set({ kind })} options={[{ value: 'music', label: 'Musik' }, { value: 'voice', label: 'Suara' }, { value: 'sfx', label: 'Efek' }]} />
        <p className="hint">Saat jenisnya Suara, musik dan suara video ikut mengecil.</p>
      </Section>
      <Section title="Peredam otomatis"><Ducking /></Section>
    </>
  );
}
