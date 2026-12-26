import { LANG_NAME, type Lang } from '../../../../shared/language.ts';
import { CircleAlert, CircleCheck, Clapperboard, ExternalLink, FolderOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { player } from '../../engine/player.ts';
import { api } from '../../lib/api.ts';
import { bytes, clock } from '../../lib/format.ts';
import { putJob, useApp } from '../../state/app.ts';
import { toastError } from '../../state/ui.ts';
import { Button, Progress, Spinner } from '../../ui/kit.tsx';
import { v2, type YouTubePack } from '../common/api.ts';
import { CopyButton } from '../common/bits.tsx';
import { Problem } from '../common/tasks.tsx';
import { useDraft } from './draft.ts';
import { useFormat } from './FormatStep.tsx';

export function ExportStep() {
  const [d, set] = useDraft(), f = useFormat(), id = f.p.id, [pack, setPack] = useState<YouTubePack | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const job = useApp((s) => s.jobs.find((j) => j.id === d.jobId)), active = job?.status === 'running' || job?.status === 'queued';
  const check = () => { setError(''); v2.youtube(id, { is360: f.kind === '360', ...(d.title.trim() && { title: d.title.trim() }) }).then(setPack).catch((e: Error) => setError(e.message)); };
  useEffect(check, [id, f.kind, f.p.rev]);
  const start = async () => {
    setBusy(true);
    player.pause();
    try {
      const j = await v2.export(id, f.kind === '360' ? { quality: 'high', mode: '360', width: f.width } : { quality: 'high', mode: 'flat', scale: f.scale });
      putJob(j);
      set({ jobId: j.id, jobRev: f.p.rev });
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const name = f.kind === '360' ? `Video 360, ${f.width === 7680 ? '8K' : f.width === 5760 ? '5.7K' : '4K'}` : `Video biasa, ${f.w}×${f.h}`;
  const bad = (pack?.checks ?? []).filter((c) => !c.ok);
  if (job?.status === 'done' && job.output) return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row"><CircleCheck size={18} color="var(--good)" /><b className="grow ellipsis" style={{ userSelect: 'text' }}>{job.output.file}</b><span className="muted num">{bytes(job.output.size)}</span></div>
      <div className="row"><Button tone="primary" size="big" icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder hasil</Button><Button tone="ghost" onClick={() => set({ jobId: null })}>Ekspor lagi</Button></div>
      {d.jobRev !== f.p.rev && <p className="note warn">Proyek ini berubah setelah diekspor. Tekan “Ekspor lagi” kalau perubahannya mau ikut diunggah.</p>}
      <HowTo is360={f.kind === '360'} long={f.seconds > 900} srt={pack?.srt?.file} srt2={pack?.srt2 ?? undefined} burned={f.p.captions.visible} thumb={d.thumb?.file} title={d.title} description={d.description} tags={d.tags} />
    </div>
  );
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="summary"><div><span className="hint">Jenis</span><b>{name}</b></div><div><span className="hint">Panjang</span><b className="num">{clock(f.seconds, 0)}</b></div><div><span className="hint">Perkiraan ukuran</span><b className="num">{bytes(f.size)}</b></div></div>
      <div className="stack">
        <h3>Pemeriksaan sebelum ekspor</h3>
        {error ? <Problem text={`Pemeriksaan tidak bisa dijalankan. ${error}`} onRetry={check} /> : !pack ? <div className="row muted"><Spinner />Memeriksa video</div> : <ul className="checks">{pack.checks.map((c, i) => <li key={i}>{c.ok ? <CircleCheck size={16} color="var(--good)" /> : <CircleAlert size={16} color="var(--accent)" />}<span>{c.text}</span></li>)}</ul>}
      </div>
      {active && job ? <div className="stack"><Progress value={job.progress} /><div className="row between"><span className="muted">{job.status === 'queued' ? 'Menunggu pekerjaan lain selesai' : job.message || 'Mengekspor'}</span><b className="num">{Math.round(job.progress * 100)}%</b></div><p className="hint">Jendela ini boleh ditutup. Ekspor tetap berjalan, dan kemajuannya terlihat di kanan atas.</p><Button size="small" tone="ghost" onClick={() => void api.cancelJob(job.id).catch(toastError)}>Batalkan</Button></div> : <>
        {job?.status === 'error' && <Problem text={job.error ?? 'Ekspor gagal.'} />}
        {job?.status === 'cancelled' && <p className="muted">Ekspor dibatalkan. Proyekmu tetap aman.</p>}
        <Button tone="primary" size="big" icon={Clapperboard} busy={busy} onClick={() => void start()}>{bad.length ? 'Tetap ekspor' : 'Ekspor video'}</Button>
      </>}
    </div>
  );
}

function HowTo({ is360, long, srt, srt2, burned, thumb, title, description, tags }: { is360: boolean; long: boolean; srt?: string; srt2?: { file: string; language: Lang }; burned: boolean; thumb?: string; title: string; description: string; tags: string }) {
  return (
    <div className="howto">
      <div className="row between"><h3>Cara mengunggah</h3><a className="btn small" href="https://studio.youtube.com" target="_blank" rel="noreferrer"><ExternalLink size={14} />Buka YouTube Studio</a></div>
      <ol>
        <li>Di YouTube Studio, tekan <b>Buat</b> lalu <b>Upload video</b>, dan pilih file di atas.</li>
        <li><span>Tempel judul dan deskripsi.</span> <span className="copies"><CopyButton text={title} label="Judul" /><CopyButton text={description} label="Deskripsi" /><CopyButton text={tags} label="Tag" /></span></li>
        {thumb && <li>Di bagian Thumbnail, pilih <b>{thumb}</b> dari folder yang sama. Kalau pilihannya terkunci, verifikasi nomor HP dulu di YouTube.</li>}
        {long && <li>Videomu lebih dari 15 menit. YouTube hanya menerimanya dari akun yang nomor HP-nya sudah diverifikasi.</li>}
        {srt && <li>{burned ? 'Boleh dilewati: ' : ''}Di langkah Elemen video, tambahkan subtitle dari file <b>{srt}</b>.{burned && ' Teksnya sudah tertulis di gambar. File ini berguna kalau penonton memakai terjemahan otomatis.'}</li>}
        {srt2 && <li>Untuk penonton lain, tambahkan juga subtitle bahasa {LANG_NAME[srt2.language]} dari file <b>{srt2.file}</b>.</li>}
        {is360 && <li>YouTube mengenali video 360 dengan sendirinya. Tampilan bisa diputar dan kualitas 8K baru muncul setelah pemrosesan selesai, kadang beberapa jam. Simpan dulu sebagai <b>Pribadi</b>, periksa, baru terbitkan.</li>}
        {!is360 && <li>Kualitas 4K baru muncul setelah YouTube selesai memproses. Tunggu dulu sebelum membagikan tautannya.</li>}
      </ol>
    </div>
  );
}
