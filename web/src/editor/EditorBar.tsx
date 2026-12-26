import { Bot, ChevronDown, ChevronLeft, Download, HardDrive, History, Keyboard, ListOrdered, Redo2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { FeatureBar } from '../features/index.tsx';
import { go } from '../lib/route.ts';
import { useApp } from '../state/app.ts';
import { commit, redo, undo, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { GoalIcon, goalOf, goalOps, GOALS, Ratio } from '../ui/Goal.tsx';
import { Button, IconButton, Spinner } from '../ui/kit.tsx';

export function EditorBar() {
  const name = useEditor((s) => s.project!.name);
  const canUndo = useEditor((s) => s.canUndo), canRedo = useEditor((s) => s.canRedo), empty = useEditor((s) => !s.project!.clips.length);
  const jobs = useApp((s) => s.jobs), busy = jobs.filter((j) => (j.type === 'export' || j.type === 'convert') && (j.status === 'running' || j.status === 'queued')), job = busy.find((j) => j.status === 'running'), waiting = busy.length - 1;
  const id = useEditor((s) => s.project!.id), mine = busy.some((j) => j.projectId === id);
  return (
    <header className="editor-bar">
      <IconButton icon={ChevronLeft} tip="Kembali ke beranda" size={18} onClick={go.home} />
      <NameField name={name} />
      <span className="sep" />
      <IconButton icon={Undo2} tip="Urungkan" keys="Ctrl Z" disabled={!canUndo} onClick={undo} />
      <IconButton icon={Redo2} tip="Ulangi" keys="Ctrl Shift Z" disabled={!canRedo} onClick={redo} />
      <IconButton icon={History} tip="Versi proyek: riwayat otomatis dan versi yang kamu simpan" onClick={() => setUi({ dialog: 'versions' })} />
      <span className="grow" />
      <IconButton icon={Keyboard} tip="Pintasan keyboard" keys="?" onClick={() => setUi({ dialog: 'shortcuts' })} />
      <IconButton icon={HardDrive} tip="Penyimpanan" onClick={() => setUi({ dialog: 'storage' })} />
      <Button tone="ghost" icon={Bot} onClick={() => setUi({ dialog: 'agent' })}>AI agent</Button>
      <GoalPicker />
      <FeatureBar />
      {job && <button type="button" className="btn job-chip" onClick={() => setUi({ dialog: mine && !waiting ? 'export' : 'queue' })}><Spinner /><span className="num">{job.type === 'export' ? 'Mengekspor' : 'Mengonversi'} {Math.round(job.progress * 100)}%{waiting > 0 && `, ${waiting} menunggu`}</span><i style={{ width: `${job.progress * 100}%` }} /></button>}
      {!job && busy.length > 0 && <Button tone="ghost" icon={ListOrdered} onClick={() => setUi({ dialog: 'queue' })}>Antrean dijeda ({busy.length})</Button>}
      <Button tone="primary" icon={Download} disabled={empty} onClick={() => setUi({ dialog: 'export' })}>Ekspor</Button>
    </header>
  );
}

function NameField({ name }: { name: string }) {
  const [text, setText] = useState<string | null>(null);
  const save = () => {
    if (text?.trim() && text.trim() !== name) commit([{ op: 'project.update', name: text.trim() }]);
    setText(null);
  };
  return (
    <span className="name-field" data-value={text ?? name}>
      <input aria-label="Nama proyek" maxLength={200} size={1} value={text ?? name} onFocus={() => setText(name)} onChange={(e) => setText(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(null); const el = e.currentTarget; requestAnimationFrame(() => el.blur()); } }} />
    </span>
  );
}

function GoalPicker() {
  const [open, setOpen] = useState(false), canvas = useEditor((s) => s.project!.canvas), output = useEditor((s) => s.project!.output), { width, height } = canvas, current = goalOf({ canvas, output });
  return (
    <div className="canvas-picker" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" className="btn ghost" aria-expanded={open} data-tip={open ? undefined : 'Tujuan dan bentuk video'} onClick={() => setOpen(!open)}>{current ? <GoalIcon goal={current} size={16} /> : <Ratio width={width} height={height} size={16} />}{current?.label ?? `${width}×${height}`}<ChevronDown size={14} /></button>
      {open && (
        <div className="menu">
          {GOALS.map((g) => (
            <button key={g.id} type="button" aria-pressed={g === current} onClick={() => { setOpen(false); if (g !== current) commit(goalOps(g)); }}>
              <GoalIcon goal={g} size={20} />{g.label}<span className="hint num" style={{ marginLeft: 'auto', paddingLeft: 16 }}>{g.id === '360' ? 'bisa diputar penonton' : g.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
