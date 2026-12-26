import { Bookmark, EllipsisVertical, History, Package, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProjectState } from '../../lib/api.ts';
import { CLIENT_ID } from '../../lib/api.ts';
import { clock } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { getMedia, useApp } from '../../state/app.ts';
import { adopt, flush, useEditor } from '../../state/editor.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Empty, IconButton, Spinner } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { call } from '../common/api.ts';
import { MoveDialog } from './MoveDialog.tsx';

interface Version { id: string; at: string; kind: 'auto' | 'named' | 'before'; name?: string; duration: number; clips: number; shots: { mediaId: string; at: number }[] }
const day = (iso: string) => {
  const d = new Date(iso), diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  return diff === 0 ? 'Hari ini' : diff === 1 ? 'Kemarin' : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
};
const hour = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

export function VersionsDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), base = `/projects/${encodeURIComponent(project.id)}/versions`, [list, setList] = useState<Version[] | null>(null), [name, setName] = useState(''), [busy, setBusy] = useState(''), [sure, setSure] = useState<Version | null>(null), [moving, setMoving] = useState(false);
  useEffect(() => { void call<Version[]>('GET', base).then(setList).catch((e) => { setList([]); toastError(e); }); }, [base]);
  const run = async (key: string, work: () => Promise<void>) => { setBusy(key); try { await work(); } catch (e) { toastError(e); } finally { setBusy(''); } };
  const save = () => void run('save', async () => { await flush(); setList(await call('POST', base, { name: name.trim() || `Versi ${new Date().toLocaleString('id-ID', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}` })); setName(''); });
  const restore = (v: Version, as: 'copy' | 'replace') => void run(v.id, async () => {
    await flush();
    const r = await call<ProjectState>('POST', `${base}/${v.id}/restore`, { as, origin: CLIENT_ID });
    onClose();
    if (as === 'copy') { go.project(r.project.id); toast(`"${r.project.name}" dibuka sebagai proyek baru`, { tone: 'success' }); return; }
    adopt(r);
    toast('Proyek dikembalikan. Isi yang tadi tersimpan sebagai versi, dan Ctrl Z juga membatalkannya.', { tone: 'success', ms: 9000 });
  });
  if (moving) return <MoveDialog id={project.id} name={project.name} onClose={onClose} />;
  if (sure) return (
    <Dialog title="Kembalikan ke versi ini?" onClose={() => setSure(null)} footer={<><Button tone="ghost" onClick={() => setSure(null)}>Batal</Button><Button tone="primary" busy={busy === sure.id} onClick={() => restore(sure, 'replace')}>Kembalikan</Button></>}>
      <p>Proyek kembali seperti {sure.kind === 'named' ? `"${sure.name}"` : `${day(sure.at).toLowerCase()} pukul ${hour(sure.at)}`}: {sure.clips} klip, {clock(sure.duration, 0)}. Isinya yang sekarang ({project.clips.length} klip) disimpan dulu di daftar ini, jadi tidak ada yang hilang.</p>
    </Dialog>
  );
  const named = list?.filter((v) => v.kind === 'named') ?? [], auto = list?.filter((v) => v.kind !== 'named') ?? [], groups = [...new Set(auto.map((v) => day(v.at)))];
  const row = (v: Version) => <Row key={v.id} v={v} busy={busy === v.id} onRestore={() => setSure(v)} onCopy={() => restore(v, 'copy')} onKeep={(n) => void run('', async () => setList(await call('PATCH', `${base}/${v.id}`, { name: n })))} onDrop={() => void run('', async () => setList(await call('DELETE', `${base}/${v.id}`)))} />;
  return (
    <Dialog title="Versi proyek" wide onClose={onClose} footer={<><span className="grow hint">Versi hanya menyimpan susunan proyek. Untuk cadangan beserta rekamannya, kemas proyeknya.</span><Button icon={Package} disabled={!project.clips.length} onClick={() => void flush().then(() => setMoving(true))}>Kemas atau pindahkan</Button></>}>
      <div className="stack" style={{ gap: 16 }}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input className="field grow" autoFocus maxLength={80} aria-label="Nama versi" placeholder="Nama versi, mis. Sebelum dipendekkan" value={name} onChange={(e) => setName(e.target.value)} />
          <Button tone="primary" icon={Bookmark} busy={busy === 'save'} onClick={save}>Simpan versi ini</Button>
        </form>
        {!list ? <div className="row muted"><Spinner />Membaca riwayat</div> : !list.length ? <Empty icon={History} title="Belum ada versi"><p>Selagi kamu mengedit, isinya disimpan otomatis setiap beberapa menit. Beri nama versi yang penting supaya disimpan terus.</p></Empty> : <>
          {named.length > 0 && <section className="versions"><h3>Yang kamu simpan</h3>{named.map(row)}</section>}
          {groups.map((g) => <section key={g} className="versions"><h3>{g}</h3>{auto.filter((v) => day(v.at) === g).map(row)}</section>)}
          {auto.length > 0 && <p className="hint">Riwayat otomatis makin jarang untuk hari-hari yang lewat dan dibersihkan sendiri. Yang diberi nama tidak pernah dibuang.</p>}
        </>}
      </div>
    </Dialog>
  );
}

function Row({ v, busy, onRestore, onCopy, onKeep, onDrop }: { v: Version; busy: boolean; onRestore: () => void; onCopy: () => void; onKeep: (name: string) => void; onDrop: () => void }) {
  const loaded = useApp((s) => s.mediaLoaded), [naming, setNaming] = useState<string | null>(null), done = () => { if (naming?.trim()) onKeep(naming.trim()); setNaming(null); };
  return (
    <div className="version">
      <span className="strip" aria-hidden>{loaded && v.shots.map((s, i) => { const m = getMedia(s.mediaId); return m && m.kind !== 'audio' ? <span key={i}><Thumb media={m} at={s.at} /></span> : <span key={i} />; })}</span>
      <span className="grow">
        {naming !== null ? <input className="field" data-esc autoFocus maxLength={80} aria-label="Nama versi" value={naming} onChange={(e) => setNaming(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') { e.stopPropagation(); setNaming(null); } }} />
          : <b className="ellipsis">{v.name ?? `Pukul ${hour(v.at)}`}</b>}
        <span className="hint num">{v.kind === 'named' ? `${day(v.at)}, ${hour(v.at)} · ` : v.name ? `${hour(v.at)} · ` : ''}{clock(v.duration, 0)} · {v.clips} klip</span>
      </span>
      <Button size="small" icon={Undo2} busy={busy} onClick={onRestore}>Kembalikan</Button>
      <IconButton icon={EllipsisVertical} tip="Pilihan lain" onClick={(e) => openMenu(e, [{ label: 'Buka sebagai proyek baru', run: onCopy }, { label: v.kind === 'named' ? 'Ganti nama' : 'Beri nama supaya disimpan terus', run: () => setNaming(v.kind === 'named' ? v.name ?? '' : '') }, { label: 'Hapus versi ini', danger: true, run: onDrop }])} />
    </div>
  );
}
