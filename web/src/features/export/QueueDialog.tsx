import { ArrowDown, ArrowLeft, ArrowUp, CircleAlert, CircleCheck, CirclePause, Clock, ListOrdered, Pause, Play, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TARGETS, type TargetId } from '../../../../shared/deliver.ts';
import type { Job } from '../../../../shared/project.ts';
import { api } from '../../lib/api.ts';
import { ago, bytes, clock } from '../../lib/format.ts';
import { putJob, useApp } from '../../state/app.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Empty, IconButton, Progress, Segmented, Spinner, Switch } from '../../ui/kit.tsx';
import { exportApi, type Wanted } from './api.ts';
import { checksOf, Folder, JobResult, Save } from './JobView.tsx';
import { formatName, isActive, ordered, setQueue, setSound, useQueue } from './state.ts';

const send = (o: { paused?: boolean; order?: string[] }) => void exportApi.setQueue(o).then(setQueue).catch(toastError);

export function QueueDialog({ onClose }: { onClose: () => void }) {
  const jobs = useApp((s) => s.jobs), { paused, order, sound } = useQueue(), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const list = ordered(jobs, order), active = list.filter(isActive), finished = list.filter((j) => !isActive(j)), shown = list.find((j) => j.id === open && j.output);
  if (shown) return <Dialog title={shown.title} wide onClose={onClose} footer={<><Button tone="ghost" icon={ArrowLeft} onClick={() => setOpen(null)}>Antrean</Button><span className="grow" /><Folder /><Save job={shown} /></>}><JobResult job={shown} /></Dialog>;
  if (adding) return <AddProjects onBack={() => setAdding(false)} onClose={onClose} />;
  const move = (id: string, by: number) => { const next = [...order], i = next.indexOf(id), j = i + by; if (i < 0 || j < 0 || j >= next.length) return; [next[i], next[j]] = [next[j]!, next[i]!]; send({ order: next }); };
  return (
    <Dialog title="Antrean ekspor" onClose={onClose} wide footer={<>
      <Button tone="ghost" icon={Plus} onClick={() => setAdding(true)}>Tambah proyek</Button><span className="grow" />
      {finished.length > 0 && <Button tone="ghost" onClick={() => void exportApi.forget(finished.map((j) => j.id)).catch(toastError)}>Bersihkan yang selesai</Button>}
      <Folder />
    </>}>
      <div className="stack" style={{ gap: 14 }}>
        {active.length > 0 && <div className="row queue-head">
          {paused ? <Button tone="primary" icon={Play} onClick={() => send({ paused: false })}>Lanjutkan</Button> : <Button icon={Pause} onClick={() => send({ paused: true })}>Jeda</Button>}
          <span className="hint grow">{paused ? 'Dijeda. Bagian yang sudah dirender tersimpan, jadi nanti tinggal meneruskan.' : 'Dikerjakan satu per satu. Boleh ditinggal mengedit atau menutup halaman ini.'}</span>
        </div>}
        {!list.length ? <Empty icon={ListOrdered} title="Antrean kosong"><p>Ekspor dari proyek mana pun akan muncul di sini. Beberapa proyek bisa diantrekan sekaligus.</p></Empty>
          : <ul className="queue">{list.map((j) => <Item key={j.id} job={j} at={order.indexOf(j.id)} last={order.length - 1} paused={paused} onMove={(by) => move(j.id, by)} onOpen={() => setOpen(j.id)} />)}</ul>}
        <Switch label="Bunyikan tanda saat ekspor selesai" checked={sound} onChange={setSound} />
      </div>
    </Dialog>
  );
}

function Item({ job: j, at, last, paused, onMove, onOpen }: { job: Job; at: number; last: number; paused: boolean; onMove: (by: number) => void; onOpen: () => void }) {
  const [busy, setBusy] = useState(false), bad = checksOf(j).filter((c) => !c.ok).length, files = j.outputs?.length ?? 1;
  const again = () => { setBusy(true); void exportApi.start(j.projectId!, (j.request ?? {}) as Wanted).then((n) => { putJob(n); return exportApi.forget([j.id]); }).catch(toastError).finally(() => setBusy(false)); };
  return (
    <li data-status={j.status}>
      <span className="state">{j.status === 'running' ? <Spinner size={17} /> : j.status === 'queued' ? (paused ? <CirclePause size={17} /> : <Clock size={17} />) : j.status === 'done' ? (bad ? <CircleAlert size={17} color="var(--accent)" /> : <CircleCheck size={17} color="var(--good)" />) : <CircleAlert size={17} color="var(--danger)" />}</span>
      <span className="grow">
        <b className="ellipsis">{j.title}</b>
        {j.status === 'running' && <Progress value={j.progress} />}
        <span className="hint num">{formatName(j)} · {j.status === 'done' && j.output ? <>{files > 1 ? `${files} file` : bytes(j.output.size)} · {ago(j.finishedAt ?? j.createdAt)}{bad > 0 && ' · ada yang perlu dilihat'}</> : j.status === 'error' ? <span style={{ color: 'var(--danger)' }}>{j.error}</span> : j.status === 'cancelled' ? 'dibatalkan' : `${j.message}${j.progress > 0 ? ` · ${Math.round(j.progress * 100)}%` : ''}`}</span>
      </span>
      {j.status === 'queued' && last > 0 && <><IconButton icon={ArrowUp} tip="Dahulukan" disabled={at <= 0} onClick={() => onMove(-1)} /><IconButton icon={ArrowDown} tip="Belakangkan" disabled={at < 0 || at >= last} onClick={() => onMove(1)} /></>}
      {j.status === 'done' && j.output && <Button size="small" onClick={onOpen}>Lihat</Button>}
      {(j.status === 'error' || j.status === 'cancelled') && j.projectId && <Button size="small" icon={RotateCcw} busy={busy} onClick={again}>Ulangi</Button>}
      <IconButton icon={X} tip={isActive(j) ? 'Batalkan' : 'Hilangkan dari daftar (filenya tetap ada)'} onClick={() => void (isActive(j) ? api.cancelJob(j.id) : exportApi.forget([j.id])).catch(toastError)} />
    </li>
  );
}

const CHOICES = ['youtube', 'vertical', 'archive'] as const satisfies readonly TargetId[];
/** Beberapa proyek sekaligus dengan satu pengaturan; yang tidak bisa diekspor disebut namanya dan tidak menghentikan yang lain. */
function AddProjects({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const projects = useApp((s) => s.projects), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set()), [target, setTarget] = useState<(typeof CHOICES)[number]>('youtube'), [busy, setBusy] = useState(false);
  useEffect(() => { if (!projects) void api.projects().then((list) => useApp.setState({ projects: list })).catch(toastError); }, [projects]);
  const add = async () => {
    setBusy(true);
    let n = 0;
    for (const p of (projects ?? []).filter((x) => chosen.has(x.id))) try { putJob(await exportApi.start(p.id, TARGETS[target].options)); n++; } catch (e) { toast(`${p.name}: ${(e as Error).message}`, { tone: 'error', ms: 12000 }); }
    setBusy(false);
    if (n) onBack();
  };
  const flip = (id: string) => setChosen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  return (
    <Dialog title="Tambah proyek ke antrean" wide onClose={onClose} footer={<><Button tone="ghost" icon={ArrowLeft} onClick={onBack}>Antrean</Button><span className="grow" /><Button tone="primary" busy={busy} disabled={!chosen.size} onClick={() => void add()}>{chosen.size ? `Masukkan ${chosen.size} proyek` : 'Masukkan'}</Button></>}>
      <div className="stack" style={{ gap: 12 }}>
        <Segmented label="Untuk apa" value={target} onChange={setTarget} options={CHOICES.map((value) => ({ value, label: TARGETS[value].label, tip: TARGETS[value].hint }))} />
        <ul className="queue">{(projects ?? []).map((p) => { const empty = p.duration <= 0; return <li key={p.id}><label className="row grow"><input type="checkbox" checked={chosen.has(p.id)} disabled={empty} onChange={() => flip(p.id)} /><span className="grow"><b className="ellipsis">{p.name}</b><span className="hint num">{empty ? 'Belum ada isinya' : `${clock(p.duration, 0)} · ${ago(p.updatedAt)}`}</span></span></label></li>; })}</ul>
      </div>
    </Dialog>
  );
}
