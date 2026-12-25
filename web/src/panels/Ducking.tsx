import type { OpInput } from '../../../shared/ops.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { Slider, Switch } from '../ui/kit.tsx';

/** Musik dan suara klip mengecil otomatis selama voice over berbunyi. */
export function Ducking() {
  const d = useEditor((s) => s.project!.ducking);
  const op = (ducking: Partial<typeof d>): OpInput[] => [{ op: 'project.update', ducking }];
  return (
    <div className="stack ducking">
      <Switch checked={d.enabled} label="Kecilkan musik saat bicara" hint="Musik dan suara asli video mengecil sendiri selama voice over." onChange={(enabled) => commit(op({ enabled }))} />
      {d.enabled && <Slider label="Seberapa kecil" value={d.amount} min={0} max={1} mul={100} unit="%" origin={0} onChange={(amount, final) => (final ? commit(op({ amount })) : setDraft(op({ amount })))} />}
    </div>
  );
}
