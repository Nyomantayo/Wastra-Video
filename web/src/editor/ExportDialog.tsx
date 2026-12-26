import { CircleCheck, Download, FolderOpen, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { projectDuration } from '../../../shared/timeline.ts';
import { withoutEmpty } from '../../../shared/slot.ts';
import { player } from '../engine/player.ts';
import { api } from '../lib/api.ts';
import { bytes, clock } from '../lib/format.ts';
import { getMedia, putJob, useApp } from '../state/app.ts';
import { useEditor } from '../state/editor.ts';
import { setUi, toastError } from '../state/ui.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { EmptyWarning } from '../features/contoh/Slots.tsx';
import { More } from '../features/common/bits.tsx';
import { Button, Options, Progress, Switch } from '../ui/kit.tsx';

type Quality = 'high' | 'medium' | 'small';
/** bit per piksel yang dipakai server, untuk perkiraan ukuran file */
const BPP: Record<Quality, number> = { high: 0.24, medium: 0.12, small: 0.06 };

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), has360 = project.clips.some((c) => getMedia(c.mediaId)?.is360);
  const running = useApp((s) => s.jobs.find((j) => j.type === 'export' && j.projectId === project.id && (j.status === 'running' || j.status === 'queued')));
  const [mode, setMode] = useState<'flat' | '360'>(has360 ? project.output : 'flat'), [quality, setQuality] = useState<Quality>('high'), [part, setPart] = useState<'all' | 'marked'>('all'), [busy, setBusy] = useState(false), [jobId, setJobId] = useState<string | null>(null), [deep, setDeep] = useState(false);
  const job = useApp((s) => s.jobs.find((j) => j.id === (jobId ?? running?.id)));
  const { width, height, fps } = project.canvas, whole = projectDuration(withoutEmpty(project, getMedia).project), marked = project.range && project.range.from < whole ? { from: project.range.from, to: Math.min(whole, project.range.to) } : null, only = part === 'marked' && marked, duration = only ? only.to - only.from : whole, size = (q: Quality) => `kira-kira ${bytes(((mode === '360' ? 3840 * 1920 : width * height) * BPP[q] * fps * duration) / 8)}`;
  const start = async () => {
    setBusy(true);
    player.pause();
    try { const j = await api.exportProject(project.id, { quality, mode, ...(only && { range: 'marked' as const }), ...(deep && { depth: 10 as const }) }); putJob(j); setJobId(j.id); } catch (e) { toastError(e); } finally { setBusy(false); }
  };

  if (job) {
    const active = job.status === 'running' || job.status === 'queued';
    return (
      <Dialog title={active ? 'Sedang mengekspor' : job.status === 'done' ? 'Video selesai' : 'Ekspor berhenti'} onClose={onClose} wide={job.status === 'done'} footer={
        active ? <><Button tone="ghost" onClick={() => void api.cancelJob(job.id).catch(toastError)}>Batalkan</Button><Button onClick={onClose}>Lanjut mengedit</Button></>
        : job.status === 'done' && job.output ? <><Button tone="ghost" onClick={() => setJobId('')}>Ekspor lagi</Button><Button icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder</Button><a className="btn primary" href={`${job.output.url}?download=1`} download><Download size={16} />Unduh</a></>
        : <><Button tone="ghost" onClick={onClose}>Tutup</Button><Button tone="primary" onClick={() => setJobId('')}>Coba lagi</Button></>
      }>
        {active && <div className="stack"><Progress value={job.progress} /><div className="row between"><span className="muted">{job.message || 'Menunggu giliran'}</span><b className="num">{Math.round(job.progress * 100)}%</b></div><p className="hint">Kamu boleh menutup jendela ini. Ekspor tetap berjalan dan kemajuannya terlihat di kanan atas.</p></div>}
        {job.status === 'done' && job.output && <div className="stack">
          <video className="result" src={job.output.url} controls />
          <div className="row"><CircleCheck size={16} color="var(--good)" /><span className="grow ellipsis">{job.output.file}</span><span className="muted num">{bytes(job.output.size)}</span></div>
          <p className="hint" style={{ userSelect: 'text' }}>{job.output.path}</p>
        </div>}
        {(job.status === 'error' || job.status === 'cancelled') && <div className="row"><TriangleAlert size={18} color="var(--danger)" /><p style={{ userSelect: 'text' }}>{job.status === 'cancelled' ? 'Ekspor dibatalkan. Proyekmu tetap aman.' : job.error ?? 'Terjadi kesalahan saat merender.'}</p></div>}
      </Dialog>
    );
  }
  return (
    <Dialog title="Ekspor video" onClose={onClose} footer={<><span className="grow muted num">{clock(duration, 0)} · {mode === '360' ? '3840×1920' : `${width}×${height}`} · {fps} fps</span><Button tone="primary" size="big" busy={busy} onClick={() => void start()}>Ekspor</Button></>}>
      <EmptyWarning />
      <div className="export-grid">
        <div className="stack">
          <h3>Jenis video</h3>
          <Options label="Jenis video" value={mode} onChange={setMode} options={[
            { value: 'flat', label: 'Video biasa', hint: 'Persis seperti yang terlihat di preview. Untuk TikTok, Reels, dan YouTube.' },
            { value: '360', label: 'Video 360', hint: has360 ? 'Penonton memutar pandangan sendiri. Arah kamera di awal tiap klip jadi arah depannya; gerakan kamera dan bingkai tidak dipakai.' : 'Butuh minimal satu klip 360 di proyek.', disabled: !has360 },
          ]} />
          {marked && <>
            <h3>Bagian</h3>
            <Options label="Bagian yang diekspor" value={only ? 'marked' : 'all'} onChange={setPart} options={[
              { value: 'all', label: 'Seluruh video', hint: `Dari awal sampai akhir, ${clock(whole, 0)}` },
              { value: 'marked', label: 'Hanya yang ditandai', hint: `Dari ${clock(marked.from)} sampai ${clock(marked.to)}` },
            ]} />
          </>}
        </div>
        <div className="stack">
          <h3>Kualitas</h3>
          <Options label="Kualitas" value={quality} onChange={setQuality} options={[
            { value: 'high', label: 'Tinggi', hint: `Paling tajam, ${size('high')}` },
            { value: 'medium', label: 'Sedang', hint: `Cukup untuk media sosial, ${size('medium')}` },
            { value: 'small', label: 'Kecil', hint: `Cepat dikirim lewat chat, ${size('small')}` },
          ]} />
          <More label="Pilihan lanjutan">
            <Switch label="Warna 10-bit (HEVC)" hint="Peralihan langit lebih halus, berguna bila videonya masih akan diedit lagi. Beberapa HP dan aplikasi lama tidak bisa memutarnya." checked={deep} onChange={setDeep} />
          </More>
          {mode === '360' && <p className="hint">Untuk YouTube, 8K terlihat jauh lebih tajam. <button type="button" className="link" onClick={() => setUi({ dialog: 'youtube' })}>Siapkan untuk YouTube</button></p>}
        </div>
      </div>
    </Dialog>
  );
}
