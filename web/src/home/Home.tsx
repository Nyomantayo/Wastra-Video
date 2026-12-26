import { ArrowRight, Clapperboard, Copy, EllipsisVertical, LayoutTemplate, Package, Pencil, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { HomeNotice } from '../features/setup/HomeNotice.tsx';
import { api, type ProjectSummary } from '../lib/api.ts';
import { ago, clock } from '../lib/format.ts';
import { go } from '../lib/route.ts';
import { useApp, useMedia } from '../state/app.ts';
import { toast, toastError } from '../state/ui.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { GoalIcon, goalOps, GOALS, Ratio, type Goal } from '../ui/Goal.tsx';
import { MoveDialog, OpenPackage } from '../features/versions/MoveDialog.tsx';
import { examples, lastGoal, rememberGoal } from '../features/contoh/api.ts';
import { TourSection } from '../features/tur/TourSection.tsx';
import { RecordStart } from '../features/rekam/Entry.tsx';
import { Button, Empty, IconButton, Spinner } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { Thumb } from '../ui/Thumb.tsx';
import { Offline, TopBar } from './TopBar.tsx';

// Pratinjau judulnya memakai mesin gambar editor, jadi dimuat sesudah beranda tampil.
const StartFrom = lazy(() => import('../features/contoh/StartFrom.tsx'));

/** Dua baris di layar biasa; sisanya dibuka bila dicari. */
const FIRST = 10;

export function Home() {
  const [all, setAll] = useState(false);
  const projects = useApp((s) => s.projects), [creating, setCreating] = useState<Goal | null>(null), [renaming, setRenaming] = useState<ProjectSummary | null>(null), [saving, setSaving] = useState<ProjectSummary | null>(null), [moving, setMoving] = useState<ProjectSummary | null>(null), [version, setVersion] = useState(0), last = lastGoal() ?? 'landscape-1080';
  const create = async (goal: Goal) => {
    setCreating(goal);
    rememberGoal(goal.id);
    try {
      const { project } = await api.createProject(`Video ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })}`, goal.id === '360' ? 'landscape-1080' : goal.id);
      if (goal.id === '360') await api.ops(project.id, goalOps(goal));
      go.project(project.id);
    } catch (e) { toastError(e); setCreating(null); }
  };
  const samples = <Suspense fallback={null}><StartFrom version={version} /></Suspense>;
  return (
    <div className="home">
      <TopBar />
      <Offline />
      <HomeNotice />
      <main>
        <div className="start">
          <section className="start-new">
            <h1>Buat video baru</h1>
            <p className="muted">Mau jadi video apa? Bisa diganti kapan saja.</p>
            <div className="preset-list">
              {GOALS.map((g) => (
                <button key={g.id} type="button" className={g.id === last ? 'main' : undefined} disabled={!!creating} onClick={() => void create(g)}>
                  {creating === g ? <span className="ratio" style={{ width: 40, height: 40 }}><Spinner size={20} /></span> : <GoalIcon goal={g} size={40} />}
                  <span><b>{g.label}</b><span className="hint num">{g.hint}</span></span>
                </button>
              ))}
            </div>
          </section>
          <section className="start-convert">
            <RecordStart />
            <h2>Cuma mau ubah format?</h2>
            <p className="muted">Ubah rekaman .insv menjadi MP4 atau MOV supaya bisa dibuka di CapCut, DaVinci Resolve, atau diunggah ke YouTube 360.</p>
            <Button className="start-link" onClick={go.convert}>Konversi cepat<ArrowRight size={16} /></Button>
          </section>
        </div>
        {/* Yang sudah punya proyek hampir selalu datang untuk melanjutkannya; pendatang baru lebih terbantu contoh. */}
        {projects && !projects.length && samples}
        <div className="row between list-title"><h2>Proyek kamu</h2><OpenPackage /></div>
        {!projects ? <div className="empty"><Spinner size={20} /></div>
          : !projects.length ? <Empty icon={Clapperboard} title="Belum ada proyek"><p>Pilih salah satu di atas untuk memulai, lalu masukkan rekamanmu.</p></Empty>
          : <>
            <div className="projects">{(all ? projects : projects.slice(0, FIRST)).map((p) => <ProjectCard key={p.id} p={p} onRename={() => setRenaming(p)} onSave={() => setSaving(p)} onMove={() => setMoving(p)} />)}</div>
            {!all && projects.length > FIRST && <Button tone="ghost" className="more-projects" onClick={() => setAll(true)}>Tampilkan semua ({projects.length})</Button>}
            {samples}
          </>}
        <TourSection />
      </main>
      {moving && <MoveDialog id={moving.id} name={moving.name} onClose={() => setMoving(null)} />}
      {renaming && <RenameDialog p={renaming} onClose={() => setRenaming(null)} />}
      {saving && <SaveDialog p={saving} onClose={() => setSaving(null)} onSaved={() => { setSaving(null); setVersion((v) => v + 1); }} />}
    </div>
  );
}

function ProjectCard({ p, onRename, onSave, onMove }: { p: ProjectSummary; onRename: () => void; onSave: () => void; onMove: () => void }) {
  const cover = useMedia(p.coverMediaId);
  const remove = async () => {
    try { await api.deleteProject(p.id); toast(`“${p.name}” dipindah ke folder trash di tempat penyimpanan`); } catch (e) { toastError(e); }
  };
  return (
    <article className="project" onContextMenu={(e) => menu(e)}>
      <a href={`#/proyek/${encodeURIComponent(p.id)}`} aria-label={`Buka ${p.name}`}>
        <div className="cover">{cover ? <Thumb media={cover} /> : <Clapperboard size={28} strokeWidth={1.4} />}<Ratio width={p.width} height={p.height} size={20} />{p.duration > 0 && <time className="num">{clock(p.duration, 0)}</time>}</div>
      </a>
      <div className="row">
        <div className="grow"><b className="ellipsis" style={{ display: 'block' }}>{p.name}</b><span className="hint">{p.empty ? `${p.empty} bagian belum diisi` : p.clips ? `${p.clips} klip` : 'Kosong'} · {ago(p.updatedAt)}</span></div>
        <IconButton icon={EllipsisVertical} tip="Pilihan proyek" onClick={(e) => menu(e)} />
      </div>
    </article>
  );
  function menu(e: React.MouseEvent) {
    openMenu(e, [
      { label: 'Ganti nama', icon: Pencil, run: onRename },
      { label: 'Duplikat', icon: Copy, run: () => void api.duplicateProject(p.id).catch(toastError) },
      { label: 'Kemas atau pindahkan', icon: Package, disabled: !p.clips, run: onMove },
      { label: 'Jadikan contoh', icon: LayoutTemplate, disabled: !p.clips, run: onSave },
      'line',
      { label: 'Hapus proyek', icon: Trash2, danger: true, run: () => void remove() },
    ]);
  }
}

function SaveDialog({ p, onClose, onSaved }: { p: ProjectSummary; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(p.name), [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try { await examples.save(p.id, name.trim()); toast('Tersimpan di “Mulai dari contoh”.', { tone: 'success' }); onSaved(); } catch (e) { toastError(e); setBusy(false); }
  };
  return (
    <Dialog title="Jadikan contoh" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>Simpan</Button></>}>
      <div className="stack"><input className="field" autoFocus aria-label="Nama contoh" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} /><p className="hint">Rekamannya dikosongkan. Susunan, judul, logo, musik, transisi, dan warnanya disimpan, jadi video berikutnya tinggal diisi. Proyek aslinya tidak berubah.</p></div>
    </Dialog>
  );
}

function RenameDialog({ p, onClose }: { p: ProjectSummary; onClose: () => void }) {
  const [name, setName] = useState(p.name);
  const save = async () => {
    if (!name.trim()) return;
    try { await api.ops(p.id, [{ op: 'project.update', name: name.trim() }]); onClose(); } catch (e) { toastError(e); }
  };
  return (
    <Dialog title="Ganti nama proyek" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" disabled={!name.trim()} onClick={() => void save()}>Simpan</Button></>}>
      <input className="field" autoFocus aria-label="Nama proyek" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
    </Dialog>
  );
}
