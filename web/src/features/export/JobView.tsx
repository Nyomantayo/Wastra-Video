/** Satu ekspor: kemajuannya, lalu hasilnya beserta catatan pemeriksaannya. Dipakai jendela Ekspor dan Antrean. */
import { CircleAlert, CircleCheck, Download, FolderOpen, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { kindOf, type Check, type OutputFormat } from '../../../../shared/deliver.ts';
import type { Job } from '../../../../shared/project.ts';
import { api } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { toastError } from '../../state/ui.ts';
import { Button, Progress } from '../../ui/kit.tsx';

export const checksOf = (j: Job) => (j.result as { checks?: Check[] } | undefined)?.checks ?? [];
const openFolder = () => void api.openFolder('exports').catch(toastError);
export const Folder = () => <Button icon={FolderOpen} onClick={openFolder}>Buka folder</Button>;
export const Save = ({ job }: { job: Job }) => (job.output && (job.outputs?.length ?? 1) === 1 ? <a className="btn primary" href={`${job.output.url}?download=1`} download><Download size={16} />Unduh</a> : null);

export function JobProgress({ job }: { job: Job }) {
  return <div className="stack"><Progress value={job.progress} /><div className="row between"><span className="muted">{job.message || 'Menunggu giliran'}</span><b className="num">{Math.round(job.progress * 100)}%</b></div></div>;
}
export function JobResult({ job }: { job: Job }) {
  const [blind, setBlind] = useState(false), kind = kindOf((job.format as OutputFormat | undefined) ?? 'mp4'), out = job.output!, many = job.outputs ?? [out], checks = checksOf(job);
  return (
    <div className="stack" style={{ gap: 12 }}>
      {kind === 'audio' ? <audio className="result-audio" src={out.url} controls /> : kind !== 'video' ? <img className="result" src={out.url} alt="Hasil ekspor" /> : blind ? <p className="hint">Browser ini tidak bisa memutar jenis file tersebut. Filenya sendiri tidak apa-apa, buka dari foldernya.</p> : <video className="result" src={out.url} controls onError={() => setBlind(true)} />}
      {checks.length > 0 && <ul className="checks">{checks.map((c, i) => <li key={i} className={c.ok ? undefined : 'bad'}>{c.ok ? <CircleCheck size={15} color="var(--good)" /> : <CircleAlert size={15} color="var(--accent)" />}<span>{c.text}</span></li>)}</ul>}
      <div className="files">{many.map((f) => <div key={f.file} className="row"><span className="grow ellipsis" style={{ userSelect: 'text' }} title={f.path}>{f.file}</span><span className="muted num">{bytes(f.size)}</span>{many.length > 1 && <a className="link" href={`${f.url}?download=1`} download aria-label={`Unduh ${f.file}`}>Unduh</a>}</div>)}</div>
    </div>
  );
}
export const JobStopped = ({ job }: { job: Job }) => <div className="row"><TriangleAlert size={18} color="var(--danger)" style={{ flex: 'none' }} /><p style={{ userSelect: 'text' }}>{job.status === 'cancelled' ? 'Ekspor dibatalkan. Proyekmu tetap aman.' : job.error ?? 'Terjadi kesalahan saat merender.'}</p></div>;
