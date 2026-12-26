import { CircleCheck, FileSearch, FolderSearch, Replace } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { putMedia, useApp, useMedia } from '../../state/app.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button } from '../../ui/kit.tsx';
import { mediaReady } from '../common/media.ts';
import { mediaApi, type Located, type Match } from './api.ts';
import { openMediaDialog } from './state.ts';

const base = (path: string) => path.split(/[\\/]/).at(-1)!, dir = (path: string) => path.slice(0, path.length - base(path).length - 1);
export async function connect(list: Match[]): Promise<boolean> {
  try {
    const { media, failed } = await mediaApi.relink(list.map(({ id, path }) => ({ id, path })));
    media.forEach(putMedia);
    const again = list.filter((m) => m.verdict === 'similar').length;
    toast(`${media.length === 1 ? media[0]!.name : `${media.length} file`} tersambung lagi.${again ? ' Previewnya sedang disiapkan ulang karena filenya sedikit berbeda.' : ''}`, { tone: 'success' });
    for (const f of failed) toast(f.error, { tone: 'error' });
    return !failed.length;
  } catch (e) { toastError(e); return false; }
}
/** Ganti semua pemakaian media ini di proyek dengan file lain. */
async function swapWith(id: string, path: string) {
  const m = await mediaReady(await api.importPath(path));
  if (commit([{ op: 'media.replace', from: id, to: m.id, ripple: true }])) toast(`Sekarang memakai ${m.name}. Potongan, warna, dan efeknya tetap.`, { tone: 'success' });
}

/** Menyambungkan rekaman yang dipindah atau diganti nama. id null = semua yang hilang. */
export function FindDialog({ id }: { id: string | null }) {
  const m = useMedia(id), media = useApp((s) => s.media), lost = media.filter((x) => x.missing), close = () => openMediaDialog(null), used = useEditor((s) => !!s.project);
  const [busy, setBusy] = useState(false), [seen, setSeen] = useState<Located | null>(null);
  const look = async (pick: 'file' | 'folder') => {
    setBusy(true);
    try {
      const r = await mediaApi.locate({ ...(id && { id }), pick });
      if (r.cancelled) return;
      const mine = r.matches.find((x) => x.id === id), others = r.matches.filter((x) => x !== mine);
      if (mine) { await connect([mine]); if (!others.length) { close(); return; } }
      setSeen(mine ? { ...r, matches: others } : r);
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const all = async () => { setBusy(true); const ok = await connect(seen!.matches); setBusy(false); if (ok) close(); };
  const swap = async () => { setBusy(true); try { await swapWith(id!, seen!.different!.path); close(); } catch (e) { toastError(e); } finally { setBusy(false); } };
  const ask = <><Button icon={FolderSearch} busy={busy} onClick={() => void look('folder')}>{seen ? 'Cari di folder lain' : 'Cari di sebuah folder'}</Button>{m && <Button tone={seen ? undefined : 'primary'} icon={FileSearch} busy={busy} onClick={() => void look('file')}>{seen ? 'Pilih file lain' : 'Pilih filenya'}</Button>}</>;
  const several = !!seen?.matches.length;
  return (
    <Dialog title={several ? 'Rekaman lain juga ketemu' : m ? 'File tidak ditemukan' : `${lost.length} file tidak ditemukan`} onClose={close} footer={several ? <><Button tone="ghost" onClick={close}>Tidak sekarang</Button><Button tone="primary" icon={CircleCheck} busy={busy} onClick={() => void all()}>Sambungkan {seen!.matches.length} file</Button></> : ask}>
      <div className="stack find-files">
        {!seen && (m ? <>
          <p><b>{base(m.path)}</b> tidak ada lagi di <span className="path">{dir(m.path)}</span>. Mungkin dipindah, diganti nama, atau drive-nya belum disambungkan.</p>
          <p className="hint">Tunjukkan tempatnya yang sekarang. Potongan, warna, dan teks di proyekmu tidak berubah, dan filenya tidak disalin atau dipindah.</p>
        </> : <>
          <p>Mungkin dipindah, atau drive-nya belum disambungkan. Pilih folder tempat rekamannya sekarang; semua yang cocok disambungkan sekaligus.</p>
          <ul className="file-list">{lost.slice(0, 8).map((x) => <li key={x.id}><b className="ellipsis">{x.name}</b><span className="hint ellipsis">{dir(x.path)}</span></li>)}</ul>
          {lost.length > 8 && <p className="hint">dan {lost.length - 8} lainnya</p>}
        </>)}
        {several && <>
          <p>{seen!.matches.length === 1 ? 'Satu rekaman' : `${seen!.matches.length} rekaman`} yang hilang ada di folder itu. Sambungkan sekalian?</p>
          <ul className="file-list">{seen!.matches.slice(0, 8).map((x) => <li key={x.id}><b className="ellipsis">{x.name}</b><span className="hint ellipsis">{x.path}</span></li>)}</ul>
          {seen!.matches.length > 8 && <p className="hint">dan {seen!.matches.length - 8} lainnya</p>}
        </>}
        {seen?.different && !several && <>
          <p><b>{base(seen.different.path)}</b> bukan rekaman yang sama: {seen.different.reasons.join(', ')}.</p>
          {used && <><p className="hint">Kalau memang mau memakai rekaman ini sebagai penggantinya, potongan, warna, dan efeknya tetap dipertahankan.</p><Button icon={Replace} busy={busy} onClick={() => void swap()}>Pakai sebagai pengganti</Button></>}
        </>}
        {seen && !seen.different && !several && <p>Tidak ada rekaman yang cocok di <span className="path">{seen.path}</span>. Coba folder lain, atau sambungkan dulu drive tempat rekamannya disimpan.</p>}
      </div>
    </Dialog>
  );
}
