import { FolderOpen, Package, Share } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Job } from '../../../../shared/project.ts';
import { api, type ExportFile } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { putJob, useApp } from '../../state/app.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Options, Progress, Segmented, Spinner } from '../../ui/kit.tsx';
import { call } from '../common/api.ts';

interface Plan { bytes: number; files: number; missing: string[]; whole: number }
type Way = 'package' | 'timeline';
const active = (j: Job) => j.status === 'queued' || j.status === 'running';

/** Memindahkan proyek: lengkap ke Wastra Video di komputer lain, atau potongannya saja ke aplikasi editing lain. */
export function MoveDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const base = `/projects/${encodeURIComponent(id)}`, [way, setWay] = useState<Way>('package'), [plan, setPlan] = useState<{ whole: Plan; used: Plan } | null>(null), [part, setPart] = useState<'whole' | 'used'>('whole'), [format, setFormat] = useState<'fcpxml' | 'edl'>('fcpxml'), [busy, setBusy] = useState(false), [jobId, setJobId] = useState<string | null>(null), [made, setMade] = useState<{ output: ExportFile; left: string[]; spherical: number } | null>(null);
  const job = useApp((s) => s.jobs.find((j) => j.id === jobId)), missing = plan?.whole.missing ?? [];
  useEffect(() => { void call<{ whole: Plan; used: Plan }>('GET', `${base}/package`).then(setPlan).catch(toastError); }, [base]);
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); } catch (e) { toastError(e); } finally { setBusy(false); } };
  const pack = (pick: boolean) => void run(async () => { const j = await call<Job | { cancelled: true }>('POST', `${base}/package`, { onlyUsed: part === 'used', pick }); if ('cancelled' in j) return; putJob(j); setJobId(j.id); });
  const send = () => void run(async () => setMade(await call('POST', `${base}/timeline`, { format })));
  const open = <Button icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder</Button>;
  if (job) return (
    <Dialog title={active(job) ? 'Mengemas proyek' : job.status === 'done' ? 'Paket selesai' : 'Paket tidak jadi dibuat'} onClose={onClose} footer={active(job) ? <><Button tone="ghost" onClick={() => void api.cancelJob(job.id).catch(toastError)}>Batalkan</Button><Button onClick={onClose}>Lanjut bekerja</Button></> : <>{job.output?.url && open}<Button tone="primary" onClick={onClose}>Selesai</Button></>}>
      {active(job) ? <div className="stack"><Progress value={job.progress} /><span className="hint">{job.message}</span></div>
        : job.status === 'done' && job.output ? <div className="stack"><div className="row"><b className="grow ellipsis">{job.output.file}</b><span className="muted num">{bytes(job.output.size)}</span></div><p className="hint" style={{ userSelect: 'text' }}>{job.output.path}</p><p>Salin file ini ke komputer lain, lalu di beranda Wastra Video tekan <b>Buka paket atau timeline</b>.</p></div>
        : <p>{job.error ?? 'Dibatalkan. Proyek dan rekamanmu tidak berubah.'}</p>}
    </Dialog>
  );
  if (made) return (
    <Dialog title="Timeline selesai dibuat" onClose={onClose} footer={<>{open}<Button tone="primary" onClick={onClose}>Selesai</Button></>}>
      <div className="stack"><b className="ellipsis">{made.output.file}</b><p>Buka lewat menu impor timeline di aplikasi tujuan. Rekamannya tidak ikut disalin, jadi biarkan di tempatnya sekarang.</p>
        {made.left.length > 0 && <p className="hint">Tidak ikut: {made.left.join(', ')}.</p>}
        {made.spherical > 0 && <p className="note warn">{made.spherical} rekaman .insv tidak bisa dibuka aplikasi lain. Ubah dulu lewat Konversi cepat di beranda.</p>}</div>
    </Dialog>
  );
  return (
    <Dialog title={`Pindahkan "${name}"`} onClose={onClose} footer={way === 'package' ? <><Button tone="ghost" icon={FolderOpen} disabled={busy || !plan || missing.length > 0} onClick={() => pack(true)}>Simpan di folder lain</Button><Button tone="primary" icon={Package} busy={busy} disabled={!plan || missing.length > 0} onClick={() => pack(false)}>Kemas</Button></> : <Button tone="primary" icon={Share} busy={busy} onClick={send}>Buat file</Button>}>
      <div className="stack" style={{ gap: 14 }}>
        <Segmented label="Tujuan" value={way} onChange={setWay} options={[{ value: 'package', label: 'Cadangan lengkap' }, { value: 'timeline', label: 'Aplikasi editing lain' }]} />
        {way === 'package' ? <>
          <p>Proyek dan semua rekamannya menjadi satu file, untuk disimpan sebagai cadangan atau dibuka di komputer lain.</p>
          {!plan ? <div className="row muted"><Spinner />Menghitung ukurannya</div> : missing.length ? <p className="note warn">{missing.length} rekaman tidak ditemukan: {missing.slice(0, 4).join(', ')}. Buka proyeknya, lalu di panel Media tekan "Cari filenya".</p>
            : <Options label="Isi paket" value={part} onChange={setPart} options={[{ value: 'whole', label: 'Rekaman utuh', hint: `${plan.whole.files} file, ${bytes(plan.whole.bytes)}` }, { value: 'used', label: 'Hanya bagian yang dipakai', hint: `Sekitar ${bytes(plan.used.bytes)}. Disisakan 3 detik di tiap ujung supaya masih bisa digeser.${plan.used.whole ? ` ${plan.used.whole} rekaman tetap utuh, seperti rekaman 360.` : ''}` }]} />}
        </> : <>
          <Options label="Jenis file" value={format} onChange={setFormat} options={[{ value: 'fcpxml', label: 'FCPXML', hint: 'Untuk DaVinci Resolve dan Final Cut Pro. Potongan, kecepatan, transisi, volume, musik, video kecil, dan penanda' }, { value: 'edl', label: 'EDL', hint: 'Untuk Premiere dan aplikasi lama. Hanya potongan video utama, transisi, dan penanda' }]} />
          <p className="hint">Teks, warna, dan efek tidak ikut, karena tiap aplikasi menyimpannya dengan cara sendiri. Semua transisi menjadi larut biasa.</p>
        </>}
      </div>
    </Dialog>
  );
}

/** Buka paket atau timeline dari luar; jenisnya dikenali dari akhiran filenya. */
export function OpenPackage() {
  const [busy, setBusy] = useState(false), [jobId, setJobId] = useState<string | null>(null), job = useApp((s) => s.jobs.find((j) => j.id === jobId));
  useEffect(() => {
    if (!job || active(job)) return;
    setJobId(null);
    const r = job.result as { name: string; fonts: string[]; lost: number } | undefined;
    if (job.status === 'done' && job.projectId) { toast(`"${r?.name}" siap diedit${r?.fonts.length ? `. Huruf ${r.fonts.join(', ')} tidak ada di komputer ini, jadi diganti Poppins` : ''}${r?.lost ? `. ${r.lost} bagian di paket ini rusak, jadi tidak ikut dibuka. Periksa lagi timeline-nya` : ''}`, { tone: r?.lost ? 'info' : 'success', ms: r?.lost ? 15000 : 9000 }); go.project(job.projectId); }
    else if (job.status === 'error') toast(job.error ?? 'Paket gagal dibuka', { tone: 'error', ms: 12000 });
  }, [job]);
  const choose = async () => {
    setBusy(true);
    try {
      const r = await call<Job | { cancelled: true } | { project: { id: string }; clips: number; skipped: string[]; squeezed: number }>('POST', '/packages/open', { pick: true });
      if ('cancelled' in r) return;
      if ('project' in r) {
        go.project(r.project.id);
        const notes = [r.skipped.length && `${r.skipped.length} potongan dilewati karena rekamannya tidak ditemukan (${r.skipped.slice(0, 3).join(', ')})`, r.squeezed > 0 && 'ruang kosong di antara klip dirapatkan'].filter(Boolean);
        toast(`${r.clips} klip dimasukkan${notes.length ? `. ${notes.join('; ')}.` : ''}`, { tone: notes.length ? 'info' : 'success', ms: 12000 });
      } else { putJob(r); setJobId(r.id); }
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return <Button size="small" tone="ghost" icon={Package} busy={busy || !!job} data-tip="Paket proyek dari komputer lain, atau timeline FCPXML dan EDL" onClick={() => void choose()}>{job ? `${job.message} ${Math.round(job.progress * 100)}%` : 'Buka paket atau timeline'}</Button>;
}
