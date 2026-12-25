import { ChevronLeft, Download, FileVideo, FolderOpen, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Job, Media } from '../../../shared/project.ts';
import { api, type ConvertFormat, type LibraryFile, type Stabilization } from '../lib/api.ts';
import { ago, bytes, mediaDetail } from '../lib/format.ts';
import { go } from '../lib/route.ts';
import { putJob, refreshLibrary, useApp } from '../state/app.ts';
import { toastError } from '../state/ui.ts';
import { importPath, uploadAll, useUploads } from '../state/uploads.ts';
import { AddMedia } from '../ui/AddMedia.tsx';
import { Button, cx, Empty, IconButton, Options, Progress } from '../ui/kit.tsx';
import { Thumb } from '../ui/Thumb.tsx';
import { Offline, TopBar } from './TopBar.tsx';

const FORMATS: { value: ConvertFormat; label: string; hint: string; flat?: boolean }[] = [
  { value: 'mp4-flat-1080', label: 'MP4 biasa 1080p', hint: 'Untuk CapCut dan HP. Pandangan lurus ke depan, bukan 360 lagi.', flat: true },
  { value: 'mp4-360-4k', label: 'MP4 360, 4K', hint: 'Untuk YouTube 360, Facebook 360, atau VLC. Penonton bisa memutar pandangan.' },
  { value: 'mp4-360-8k', label: 'MP4 360, 8K', hint: 'Untuk YouTube 360 dengan ketajaman maksimal. File besar, butuh PC kuat.' },
  { value: 'mov-prores-360', label: 'MOV ProRes 360, 4K', hint: 'Untuk DaVinci Resolve atau Premiere. Paling enak diedit, tapi file sangat besar.' },
];
const STABS: { value: Stabilization; label: string; hint: string }[] = [
  { value: 'lock', label: 'Terkunci', hint: 'Horizon rata dan arah pandang diam walau kamera berputar. Cocok untuk kebanyakan video.' },
  { value: 'follow', label: 'Ikuti kamera', hint: 'Horizon rata, tapi arah mengikuti gerakan kamera dengan halus. Cocok saat jalan atau naik motor.' },
  { value: 'off', label: 'Tanpa stabilisasi', hint: 'Apa adanya seperti rekaman mentah.' },
];

export function Convert() {
  const media = useApp((s) => s.media), library = useApp((s) => s.library), jobs = useApp((s) => s.jobs), uploads = useUploads((s) => s.list);
  const [picked, setPicked] = useState<string | null>(null), [format, setFormat] = useState<ConvertFormat>('mp4-360-4k'), [stab, setStab] = useState<Stabilization>('lock'), [busy, setBusy] = useState(false);
  useEffect(() => { void refreshLibrary(); }, []);
  const videos = useMemo(() => media.filter((m) => m.kind !== 'audio' && m.kind !== 'image'), [media]);
  const waiting = (library ?? []).filter((f) => !f.mediaId && f.kind !== 'audio' && f.kind !== 'image');
  const source = videos.find((m) => m.id === picked) ?? null;
  const formats = FORMATS.map((f) => ({ ...f, disabled: !!source && !source.is360 && !f.flat }));
  const chosen: ConvertFormat = source && !source.is360 ? 'mp4-flat-1080' : format;
  const conversions = jobs.filter((j) => j.type === 'convert');

  const bring = async (run: () => Promise<Media | null | undefined>) => { const m = await run(); if (m) setPicked(m.id); };
  const start = async () => {
    if (!source) return;
    setBusy(true);
    try { putJob(await api.convert({ mediaId: source.id, format: chosen, stabilization: stab })); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="home" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void bring(async () => (await uploadAll(e.dataTransfer.files)).at(-1)); }}>
      <TopBar><Button tone="ghost" icon={ChevronLeft} onClick={go.home}>Beranda</Button></TopBar>
      <Offline />
      <main className="convert">
        <h1>Konversi cepat</h1>
        <p className="muted">Rekaman aslimu tidak diubah. Hasilnya disimpan sebagai file baru.</p>
        <div className="convert-grid">
          <section>
            <h2>1. Pilih rekaman</h2>
            <AddMedia accept=".insv,.mp4,.mov,.mkv,.webm" onAdded={(l) => { const m = l.findLast((x) => x.kind === 'insv' || x.kind === 'video'); if (m) setPicked(m.id); }} />
            <div className="sources" role="radiogroup" aria-label="Rekaman">
              {videos.map((m) => <SourceRow key={m.id} m={m} on={picked === m.id} pick={() => setPicked(m.id)} />)}
              {uploads.map((u) => <div key={u.id} className="source"><FileVideo size={18} /><div className="grow"><b className="ellipsis">{u.name}</b><Progress value={u.progress} /></div><span className="hint num">{Math.round(u.progress * 100)}%</span></div>)}
              {waiting.map((f) => <LibraryRow key={f.path} f={f} use={() => void bring(() => importPath(f.path))} />)}
              {!videos.length && !waiting.length && !uploads.length && <Empty icon={FileVideo} title="Belum ada rekaman"><p>Tekan “Tambah media”, atau tarik file .insv ke sini.</p><Button size="small" icon={FolderOpen} onClick={() => void api.openFolder('inbox').catch(toastError)}>Buka folder inbox</Button></Empty>}
            </div>
          </section>
          <section>
            <h2>2. Untuk aplikasi apa?</h2>
            <Options label="Format hasil" value={chosen} options={formats} onChange={setFormat} />
          </section>
          <section>
            <h2>3. Kestabilan gambar</h2>
            <Options label="Stabilisasi" value={stab} options={STABS} onChange={setStab} />
            {source && !source.hasMotion && <p className="hint">Rekaman ini tidak punya data gyro, jadi stabilisasi tidak berpengaruh.</p>}
            <Button tone="primary" size="big" block busy={busy} disabled={source?.status !== 'ready'} onClick={() => void start()}>{!source ? 'Pilih rekaman dulu' : source.status === 'processing' ? 'Menyiapkan rekaman…' : 'Mulai konversi'}</Button>
          </section>
        </div>
        {conversions.length > 0 && <><h2 className="list-title">Hasil konversi</h2><div className="results">{conversions.map((j) => <JobRow key={j.id} job={j} />)}</div></>}
      </main>
    </div>
  );
}

function SourceRow({ m, on, pick }: { m: Media; on: boolean; pick: () => void }) {
  return (
    <button type="button" className={cx('source', on && 'on')} role="radio" aria-checked={on} onClick={pick}>
      <span className="pic"><Thumb media={m} /></span>
      <span className="grow">
        <b className="ellipsis">{m.name}</b>
        {m.status === 'processing' ? <Progress value={m.progress} /> : m.status === 'error' ? <span className="hint" style={{ color: 'var(--danger)' }}>{m.error ?? 'Gagal dibaca'}</span> : <span className="hint num">{mediaDetail(m)}</span>}
      </span>
    </button>
  );
}
const LibraryRow = ({ f, use }: { f: LibraryFile; use: () => void }) => (
  <button type="button" className="source" onClick={use}>
    <span className="pic"><FileVideo size={18} /></span>
    <span className="grow"><b className="ellipsis">{f.name}</b><span className="hint num">Ada di folder · {bytes(f.size)}</span></span>
    <span className="hint">Pakai</span>
  </button>
);

export function JobRow({ job: j }: { job: Job }) {
  const active = j.status === 'running' || j.status === 'queued';
  return (
    <div className="job">
      <div className="grow">
        <b className="ellipsis">{j.output?.file ?? j.title}</b>
        {active && <><Progress value={j.progress} /><span className="hint num">{j.message || 'Menunggu giliran'} · {Math.round(j.progress * 100)}%</span></>}
        {j.status === 'done' && j.output && <span className="hint num">{bytes(j.output.size)} · {ago(j.finishedAt ?? j.createdAt)}</span>}
        {j.status === 'error' && <span className="hint" style={{ color: 'var(--danger)' }}>{j.error ?? 'Gagal diproses'}</span>}
        {j.status === 'cancelled' && <span className="hint">Dibatalkan</span>}
      </div>
      {active && <IconButton icon={X} tip="Batalkan" onClick={() => void api.cancelJob(j.id).catch(toastError)} />}
      {j.status === 'done' && j.output && <>
        <Button size="small" icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder</Button>
        <a className="btn small" href={`${j.output.url}?download=1`} download><Download size={14} />Unduh</a>
      </>}
    </div>
  );
}
