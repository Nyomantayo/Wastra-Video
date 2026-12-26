import { CircleCheck, Download, X } from 'lucide-react';
import { useEffect } from 'react';
import type { ExtraInfo } from '../../../../shared/pc.ts';
import { api } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { toastError } from '../../state/ui.ts';
import { Button, Progress } from '../../ui/kit.tsx';
import { install, loadSetup, useInstall, useSetup } from './setup.ts';

/** Satu fitur pilihan: keterangan, lisensi, dan tombol pasang yang berubah menjadi kemajuan. */
export function ExtraCard({ x, primary }: { x: ExtraInfo; primary?: boolean }) {
  const job = useInstall(x.id), active = job?.status === 'running' || job?.status === 'queued', stopped = job?.status === 'error' || job?.status === 'cancelled';
  return (
    <article className="extra" aria-label={x.name}>
      <div className="row between">
        <h4>{x.name}</h4>
        {x.ready ? <span className="extra-ok"><CircleCheck size={15} />Terpasang</span>
          : !active && <Button size={primary ? undefined : 'small'} tone={primary ? 'primary' : undefined} icon={Download} onClick={() => void install(x.id)}>{stopped ? 'Lanjutkan' : 'Pasang'} ({bytes(x.bytes)})</Button>}
      </div>
      <p className="hint">{x.text}</p>
      {!x.ready && <>
        {x.note && <p className="hint warn">{x.note}</p>}
        {active && job ? (
          <div className="stack" role="status" style={{ gap: 6 }}>
            <Progress value={job.progress} />
            <div className="row between"><span className="hint num">{job.message}</span><Button size="small" tone="ghost" icon={X} onClick={() => void api.cancelJob(job.id).catch(toastError)}>Batal</Button></div>
          </div>
        ) : <>
          {job?.status === 'error' && <p className="note bad" role="alert">{job.error}</p>}
          {job?.status === 'cancelled' && <p className="hint">Dihentikan. Yang sudah terunduh disimpan dan tidak diulang.</p>}
          <p className="hint">Lisensi: {x.licenseUrl ? <a href={x.licenseUrl} target="_blank" rel="noreferrer">{x.license}</a> : x.license}. Diunduh dari {x.source}, butuh {bytes(x.disk)} di disk. Memasang berarti kamu menyetujui lisensinya.</p>
        </>}
      </>}
    </article>
  );
}

/** Ditaruh di panel yang membutuhkan satu fitur pilihan, supaya pemakai tidak perlu mencari halaman lain. */
export function NeedsExtra({ id, onReady }: { id: string; onReady?: () => void }) {
  const x = useSetup((s) => s.extras?.find((e) => e.id === id)), error = useSetup((s) => s.error), ready = !!x?.ready;
  useEffect(() => { void loadSetup(); }, []);
  useEffect(() => { if (ready) onReady?.(); }, [ready]);
  if (!x) return error ? <p className="note bad">{error}</p> : <p className="hint">Memeriksa fitur yang terpasang…</p>;
  return ready ? null : <ExtraCard x={x} primary />;
}
