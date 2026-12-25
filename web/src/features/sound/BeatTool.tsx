import { AudioWaveform, Drum, Scissors } from 'lucide-react';
import { useState } from 'react';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { getMedia } from '../../state/app.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { done } from '../common/done.ts';
import { setUi, toast } from '../../state/ui.ts';
import { Button, Segmented } from '../../ui/kit.tsx';
import { v2, type Beats } from '../common/api.ts';
import { Tool } from '../common/bits.tsx';
import { runTask, TaskStatus, useTask } from '../common/tasks.tsx';
import { beatsOnTimeline, musicItems, snapCuts } from './beats.ts';

type Which = 'strong' | 'beats';
const known = new Map<string, Beats>();

async function load(which: Which): Promise<{ times: number[]; bpm: number } | null> {
  const p = useEditor.getState().project!;
  return runTask('beats', 'Mendengarkan lagu', async (x) => {
    const times: number[] = [];
    let bpm = 0;
    for (const a of musicItems(p)) {
      let b = known.get(a.mediaId);
      if (!b) { b = await v2.beats(a.mediaId); known.set(a.mediaId, b); }
      bpm ||= b.bpm;
      times.push(...beatsOnTimeline(a, getMedia(a.mediaId)?.duration ?? 0, b[which].length ? b[which] : b.beats, projectDuration(p)));
    }
    x.guard();
    return { times: [...new Set(times)].sort((a, b) => a - b), bpm };
  });
}
async function mark(which: Which) {
  const r = await load(which);
  if (!r) return;
  if (!r.times.length) { toast('Lagu ini tidak punya ketukan yang jelas.'); return; }
  if (commit([{ op: 'markers.set', kind: 'beat', items: r.times.slice(0, 5000).map((t) => ({ t })) }])) done(`${r.times.length} ketukan ditandai di timeline (${Math.round(r.bpm)} ketukan per menit). Klip yang digeser akan menempel ke sana.`, 8000);
}
async function cut(which: Which) {
  const r = await load(which), p = useEditor.getState().project;
  if (!r || !p) return;
  player.pause();
  const plan = snapCuts(p.clips, r.times, (id) => { const m = getMedia(id); return m && m.kind !== 'image' ? m.duration : Infinity; });
  if (!plan.moved) { toast(r.times.length ? 'Semua pergantian klip sudah pas di ketukan.' : 'Lagu ini tidak punya ketukan yang jelas.'); return; }
  const ok = commit([...plan.ops, { op: 'markers.set', kind: 'beat', items: r.times.slice(0, 5000).map((t) => ({ t })) }]);
  if (ok) done(`${plan.moved} pergantian klip digeser ke ketukan, paling jauh ${plan.biggest.toFixed(1).replace('.', ',')} detik.`, 8000);
}

export function BeatTool() {
  const music = useEditor((s) => musicItems(s.project!).length), clips = useEditor((s) => s.project!.clips.length), marks = useEditor((s) => (s.project!.markers ?? []).filter((m) => m.kind === 'beat').length);
  const [which, setWhich] = useState<Which>('strong'), { task } = useTask('beats');
  return (
    <Tool icon={Drum} title="Ikuti ketukan musik" text="Pergantian gambar terasa lebih hidup bila jatuh tepat di ketukan.">
      {!music ? <><p className="hint">Belum ada lagu di timeline.</p><Button block onClick={() => setUi({ tab: 'music' })}>Pilih lagu dulu</Button></>
        : task ? <TaskStatus of="beats" onRetry={() => void mark(which)} />
        : <>
          <Segmented<Which> label="Ketukan" value={which} onChange={(v) => { setWhich(v); if (marks) void mark(v); }} options={[{ value: 'strong', label: 'Ketukan utama' }, { value: 'beats', label: 'Semua ketukan' }]} />
          <Button block icon={AudioWaveform} onClick={() => void mark(which)}>{marks ? 'Perbarui tanda ketukan' : 'Tandai ketukan di timeline'}</Button>
          <Button block icon={Scissors} disabled={clips < 2} onClick={() => void cut(which)}>Paskan potongan ke ketukan</Button>
          {clips < 2 && <p className="hint">Untuk memaskan potongan, perlu minimal dua klip.</p>}
          {marks > 0 && <Button block tone="ghost" onClick={() => commit([{ op: 'markers.set', kind: 'beat', items: [] }])}>Hapus tanda ketukan</Button>}
        </>}
    </Tool>
  );
}
