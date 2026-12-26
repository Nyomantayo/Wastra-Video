import type { OpInput } from '../../../shared/ops.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { More } from '../features/common/bits.tsx';
import { Segmented, Slider, Switch } from '../ui/kit.tsx';

/** Musik dan suara klip mengecil otomatis selama ada yang berbicara. */
export function Ducking() {
  const d = useEditor((s) => s.project!.ducking);
  const op = (ducking: Partial<typeof d>): OpInput[] => [{ op: 'project.update', ducking }];
  const put = (patch: Partial<typeof d>, final = true) => { if (final) commit(op(patch)); else setDraft(op(patch)); };
  return (
    <div className="stack ducking">
      <Switch checked={d.enabled} label="Kecilkan musik saat bicara" hint="Musik dan suara asli video mengecil sendiri supaya voice over jelas terdengar." onChange={(enabled) => commit(op({ enabled }))} />
      {d.enabled && <Slider label="Seberapa kecil" value={d.amount} min={0} max={1} mul={100} unit="%" origin={0} onChange={(amount, final) => put({ amount }, final)} />}
      {d.enabled && <More label="Kapan mengecil">
        <Segmented label="Kapan musik mengecil" value={d.mode} onChange={(mode) => put({ mode })} options={[{ value: 'speech', label: 'Saat ada ucapan', tip: 'Musik naik lagi di jeda bicara yang panjang' }, { value: 'block', label: 'Sepanjang voice over', tip: 'Musik tetap kecil dari awal sampai akhir balok voice over' }]} />
        <Switch label="Juga saat orang di video bicara" hint="Musik ikut mengecil saat ada ucapan di suara asli klip." checked={d.clips} onChange={(clips) => put({ clips })} />
        <Slider label="Lama mengecil" value={d.attack} min={0.02} max={2} step={0.01} digits={2} unit=" dtk" onChange={(attack, f) => put({ attack }, f)} />
        <Slider label="Lama kembali" value={d.release} min={0.05} max={3} step={0.05} digits={2} unit=" dtk" onChange={(release, f) => put({ release }, f)} />
      </More>}
    </div>
  );
}
