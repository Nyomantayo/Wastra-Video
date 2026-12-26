import { plainLayer } from '../../../shared/color.ts';
import type { Canvas, Project } from '../../../shared/project.ts';
import { projectDuration } from '../../../shared/timeline.ts';
import { clock } from '../lib/format.ts';
import { commit } from '../state/editor.ts';
import { GoalIcon, goalOf, goalOps, GOALS } from '../ui/Goal.tsx';
import { MasterEditor } from '../features/color/LookEditor.tsx';
import { Section, Segmented, Switch } from '../ui/kit.tsx';
import { Ducking } from '../panels/Ducking.tsx';

export function ProjectInspector({ project: p }: { project: Project }) {
  const { fps } = p.canvas, goal = goalOf(p);
  return (
    <>
      <div className="inspector-head"><b>Proyek</b><span className="hint num">{clock(projectDuration(p))} · {p.clips.length} klip</span></div>
      <p className="hint" style={{ padding: '0 12px 12px' }}>Klik klip, teks, atau suara untuk mengatur detailnya di sini.</p>
      <Section title="Tujuan video">
        <div className="canvas-list">
          {GOALS.map((g) => (
            <button key={g.id} type="button" aria-pressed={g === goal} onClick={() => { if (g !== goal) commit(goalOps(g)); }}>
              <GoalIcon goal={g} size={22} /><span className="grow">{g.label}</span>{g.id !== '360' && <span className="hint num">{g.hint}</span>}
            </button>
          ))}
        </div>
        {p.output === '360' && <p className="hint">Arah kamera di awal tiap klip menjadi arah depan penonton. Teks dan video kecil melayang di depan mereka. Gerakan kamera, bingkai, dan latar hanya dipakai di video biasa, kecuali klip yang arah depannya diatur ikut menoleh.</p>}
      </Section>
      {p.clips.length > 0 && <Section title="Warna seluruh video" aside={plainLayer(p.master) ? undefined : p.master.name || 'diatur'} open={false}><MasterEditor master={p.master} /></Section>}
      <Section title="Kecepatan gambar" aside={`${fps} fps`}>
        <Segmented label="Frame per detik" value={String(fps)} options={['24', '25', '30', '60'].map((v) => ({ value: v, label: v }))} onChange={(v) => commit([{ op: 'project.update', canvas: { fps: Number(v) as Canvas['fps'] } }])} />
        <p className="hint">30 pas untuk media sosial. 24 terasa seperti film, 60 paling mulus.</p>
      </Section>
      <Section title="Suara">
        <Ducking />
        <Switch label="Kenyaringan standar YouTube" hint="Volume akhir disamakan saat ekspor, jadi tidak terlalu pelan atau keras." checked={p.loudness === 'youtube'} onChange={(v) => commit([{ op: 'project.update', loudness: v ? 'youtube' : 'off' }])} />
      </Section>
    </>
  );
}
