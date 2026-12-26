import { FilePlus2, Trash2 } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { CONTOH, contohOps, contohSeconds, type Contoh, type OwnBrief } from '../../../../shared/contoh.ts';
import { Overlay } from '../../../../shared/project.ts';
import { clock } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { GoalIcon, GOALS, Ratio } from '../../ui/Goal.tsx';
import { Button, IconButton } from '../../ui/kit.tsx';
import { Preview } from '../titles/Preview.tsx';
import { examples, rememberGoal } from './api.ts';

/** Latar kartu: warna yang mewakili suasananya, karena contoh sengaja tidak membawa gambar siapa pun. */
const TONE: Record<string, [string, string]> = {
  'desa-wisata': ['#4f8a3c', '#17452f'], vlog: ['#3f9ec2', '#1c4f7c'], homestay: ['#b0713f', '#4e2c22'], umkm: ['#e2a33a', '#a34a22'], tutorial: ['#3d4a5c', '#1b222c'], resep: ['#c7552f', '#5e1f17'], acara: ['#8a3a55', '#3a1630'], pendek: ['#7a55c7', '#2b1f58'],
};
const minutes = (s: number) => (s < 60 ? `${Math.round(s)} detik` : `${(s / 60).toFixed(1).replace('.', ',').replace(',0', '')} menit`);

/** Judul pertama contoh ini, dipakai sebagai gambar kartunya. */
function coverOf(t: Contoh) {
  const tall = t.goal === 'portrait-1080', canvas = tall ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  const list = contohOps(t, canvas).flatMap((o) => (o.op === 'overlay.add' ? [o.overlay] : [])), group = list[0]?.group, own = list.filter((o) => o.group === group), start = Math.min(...own.map((o) => o.start));
  return { items: own.map((o) => Overlay.parse({ ...o, start: o.start - start })), ratio: canvas.width / canvas.height };
}
const Cover = memo(function Cover({ t }: { t: Contoh }) {
  const c = useMemo(() => coverOf(t), [t]), [a, b] = TONE[t.id] ?? ['#3d4a5c', '#1b222c'];
  return <span className="kit-cover" style={{ background: `linear-gradient(160deg, ${a}, ${b})` }}><Preview items={c.items} ratio={c.ratio} hover fill={0.86} /><Ratio width={c.ratio * 9} height={9} size={18} /></span>;
});

export default function StartFrom({ version }: { /** naik setelah pemakai menyimpan contoh baru */ version: number }) {
  const [mine, setMine] = useState<OwnBrief[]>([]), [open, setOpen] = useState<Contoh | null>(null), [busy, setBusy] = useState(false);
  const load = () => void examples.mine().then(setMine).catch(() => {});
  useEffect(load, [version]);
  const start = async (id: string, o: { goal?: string; values?: Record<string, string> }) => {
    setBusy(true);
    try { const { project } = await examples.start(id, o); if (o.goal) rememberGoal(o.goal); go.project(project.id); } catch (e) { toastError(e); setBusy(false); }
  };
  const remove = (x: OwnBrief) => void examples.remove(x.id).then(() => { load(); toast(`“${x.name}” dihapus dari daftar contoh.`); }).catch(toastError);
  return (
    <section className="kits" aria-labelledby="kits-title">
      <h2 id="kits-title" className="list-title">Mulai dari contoh</h2>
      <p className="muted">Susunan, judul, dan transisinya sudah jadi. Kamu tinggal memasukkan rekaman.</p>
      <ul>
        {mine.map((x) => (
          <li key={x.id} className="own">
            <button type="button" disabled={busy} onClick={() => void start(x.id, {})}><span className="kit-cover plain"><FilePlus2 size={26} strokeWidth={1.4} /><Ratio width={x.width} height={x.height} size={18} /></span><b className="ellipsis">{x.name}</b><span className="hint num">Contohmu · {x.sections.length} bagian · {minutes(x.duration)}</span></button>
            <IconButton icon={Trash2} size={14} tip="Hapus dari daftar" onClick={() => remove(x)} />
          </li>
        ))}
        {CONTOH.map((t) => <li key={t.id}><button type="button" onClick={() => setOpen(t)}><Cover t={t} /><b className="ellipsis">{t.name}</b><span className="hint num">{t.sections.length} bagian · {minutes(contohSeconds(t))}</span></button></li>)}
      </ul>
      {open && <StartDialog t={open} busy={busy} onStart={(o) => void start(open.id, o)} onClose={() => setOpen(null)} />}
    </section>
  );
}

function StartDialog({ t, busy, onStart, onClose }: { t: Contoh; busy: boolean; onStart: (o: { goal: string; values: Record<string, string> }) => void; onClose: () => void }) {
  const [goal, setGoal] = useState<string>(t.goal), [values, setValues] = useState<Record<string, string>>({}), go = () => { if (!busy) onStart({ goal, values }); };
  let at = 0;
  return (
    <Dialog title={t.name} wide onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" size="big" busy={busy} onClick={go}>Pakai contoh ini</Button></>}>
      <div className="kit-dialog">
        <div className="stack">
          <p>{t.about}</p>
          <ol className="kit-steps">
            {t.sections.map((s, i) => { const from = at; at += s.seconds; return <li key={i}><time className="num">{clock(from, 0)}</time><span><b>{s.name}</b><span className="hint">{s.hint}</span></span></li>; })}
          </ol>
        </div>
        <div className="stack">
          <h3>Isi judulnya</h3>
          {t.fields.map((f) => <label key={f.id} className="stack" style={{ gap: 4 }}><span className="label">{f.label}</span><input className="field" maxLength={80} placeholder={f.example} value={values[f.id] ?? ''} onChange={(e) => setValues({ ...values, [f.id]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') go(); }} /></label>)}
          <p className="hint">Boleh dikosongkan. Semua tulisan bisa diubah lagi nanti.</p>
          <h3>Bentuk video</h3>
          <div className="kit-goals" role="radiogroup" aria-label="Bentuk video">
            {GOALS.filter((g) => ['360', 'landscape-1080', 'portrait-1080', 'square-1080'].includes(g.id)).map((g) => <button key={g.id} type="button" role="radio" aria-checked={goal === g.id} onClick={() => setGoal(g.id)}><GoalIcon goal={g} size={26} />{g.label}</button>)}
          </div>
          <h3>Setelah terisi</h3>
          <ul className="kit-next">{t.next.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      </div>
    </Dialog>
  );
}
