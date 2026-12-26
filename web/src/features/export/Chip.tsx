import { ListOrdered } from 'lucide-react';
import { useApp } from '../../state/app.ts';
import { setUi } from '../../state/ui.ts';
import { Button, Spinner } from '../../ui/kit.tsx';
import { isActive, useQueue } from './state.ts';

/** Di beranda: muncul hanya bila ada ekspor yang berjalan, menunggu, atau baru selesai. */
export function QueueButton() {
  const list = useApp((s) => s.jobs).filter((j) => j.type === 'export'), active = list.filter(isActive), now = active.find((j) => j.status === 'running'), paused = useQueue((s) => s.paused);
  if (!list.length) return null;
  const open = () => setUi({ dialog: 'queue' });
  return now ? <button type="button" className="btn job-chip" onClick={open}><Spinner /><span className="num">Mengekspor {Math.round(now.progress * 100)}%{active.length > 1 && `, ${active.length - 1} menunggu`}</span><i style={{ width: `${now.progress * 100}%` }} /></button>
    : <Button tone="ghost" icon={ListOrdered} onClick={open}>{active.length ? (paused ? `Antrean dijeda (${active.length})` : `Antrean (${active.length})`) : 'Hasil ekspor'}</Button>;
}
