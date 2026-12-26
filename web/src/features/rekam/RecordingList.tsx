import { AudioLines, Trash2, Video } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Recording } from '../../../../shared/rekam.ts';
import { ago, bytes, clock } from '../../lib/format.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Button, IconButton, Progress } from '../../ui/kit.tsx';
import { recApi, type RecList } from './api.ts';

/** Daftar rekaman; dibaca berkala selama ada yang masih dikerjakan server. */
export function useRecordings(key: unknown): { list: RecList | null; reload: () => void } {
  const [list, setList] = useState<RecList | null>(null), reload = useCallback(() => { void recApi.list().then(setList).catch(() => {}); }, []);
  useEffect(reload, [key]);
  const busy = list?.recordings.some((r) => r.status === 'menyiapkan' || r.status === 'merekam');
  useEffect(() => { if (!busy) return; const t = setInterval(reload, 1500); return () => clearInterval(t); }, [busy]);
  return { list, reload };
}
const NOTE: Record<Recording['status'], string> = { merekam: 'Sedang direkam', terputus: 'Terputus sebelum selesai', menyiapkan: 'Menyiapkan…', siap: '', gagal: 'Gagal disiapkan' };

export function RecordingList({ list, reload, place, into }: { list: Recording[]; reload: () => void; place: (r: Recording) => Promise<void>; into: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (r: Recording, work: () => Promise<unknown>) => { setBusy(r.id); try { await work(); } catch (e) { toastError(e); } setBusy(null); reload(); };
  if (!list.length) return null;
  return (
    <section className="rec-list">
      <h2>Rekaman sebelumnya</h2>
      <ul>
        {list.map((r) => {
          const redo = r.status === 'terputus' || r.status === 'gagal';
          return (
            <li key={r.id} data-lost={redo || undefined}>
              {r.parts.some((p) => p.track === 'layar' || p.track === 'kamera') ? <Video size={18} strokeWidth={1.7} /> : <AudioLines size={18} strokeWidth={1.7} />}
              <div className="grow">
                <b className="ellipsis">{r.name}</b>
                <span className="hint num">{[NOTE[r.status], clock(r.seconds, 0), r.bytes ? bytes(r.bytes) : '', ago(r.createdAt)].filter(Boolean).join(' · ')}</span>
                {r.error && <span className="hint">{r.error}</span>}
                {r.status === 'menyiapkan' && <Progress value={r.progress} />}
              </div>
              {redo && <Button size="small" tone="primary" busy={busy === r.id} onClick={() => void run(r, () => recApi.finish(r.id))}>{r.status === 'gagal' ? 'Coba lagi' : 'Pulihkan'}</Button>}
              {r.status === 'siap' && <Button size="small" busy={busy === r.id} onClick={() => void run(r, () => place(r))}>{into}</Button>}
              {r.status !== 'menyiapkan' && r.status !== 'merekam' && <IconButton icon={Trash2} tip={redo ? 'Buang rekaman ini' : 'Hapus dari daftar (videonya tetap di Media)'} onClick={() => void run(r, async () => { await recApi.discard(r.id); if (redo) toast('Dipindah ke folder trash di tempat penyimpanan'); })} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
