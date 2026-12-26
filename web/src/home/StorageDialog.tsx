import { FolderOpen, MoveRight, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type ExportFile, type StorageStatus } from '../lib/api.ts';
import { bytes, percent } from '../lib/format.ts';
import { useApp } from '../state/app.ts';
import { toast, toastError } from '../state/ui.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Button, Progress, Spinner } from '../ui/kit.tsx';
import { MoveStorage } from './MoveStorage.tsx';

const load = () => Promise.all([api.health(), api.storage()]).then(([health, storage]) => useApp.setState({ health, storage })).catch(toastError);

export function StorageDialog({ onClose }: { onClose: () => void }) {
  const storage = useApp((s) => s.storage), [choosing, setChoosing] = useState(false);
  useEffect(() => { void load(); }, []);
  return (
    <Dialog title={choosing ? 'Pindahkan tempat penyimpanan' : 'Penyimpanan'} onClose={onClose}>
      {!storage ? <div className="empty"><Spinner size={20} /></div>
        : storage.moving ? <MovingNow storage={storage} />
        : choosing ? <MoveStorage storage={storage} onBack={() => { setChoosing(false); void load(); }} />
        : <Overview storage={storage} onMove={() => setChoosing(true)} />}
    </Dialog>
  );
}

function MovingNow({ storage }: { storage: StorageStatus }) {
  const m = storage.moving!, p = m.total ? Math.min(1, m.done / m.total) : 1;
  return (
    <div className="stack" role="status">
      <p>Menyalin data ke <b className="path">{m.to}</b></p>
      <Progress value={p} />
      <div className="row between"><span className="hint num">{percent(p)} dari {bytes(m.total / 2)}. Setiap file dibaca ulang untuk dicocokkan.</span><Button size="small" onClick={() => void api.cancelStorageMove().catch(toastError)}>Batal</Button></div>
      <p className="hint">Mengedit dan mengekspor dijeda sampai selesai. Jendela ini boleh ditutup.</p>
    </div>
  );
}

function Overview({ storage, onMove }: { storage: StorageStatus; onMove: () => void }) {
  const health = useApp((s) => s.health), [files, setFiles] = useState<ExportFile[] | null>(null), [busy, setBusy] = useState(false);
  const rendering = useApp((s) => s.jobs.some((j) => j.type !== 'install' && (j.status === 'running' || j.status === 'queued')));
  useEffect(() => { void api.exports().then(setFiles).catch(() => setFiles([])); }, [storage.path]);
  const clear = async () => {
    setBusy(true);
    try {
      const { freed } = await api.clearCache();
      toast(freed > 0 ? `${bytes(freed)} ruang disk dikosongkan` : 'Tidak ada potongan sementara yang perlu dibersihkan', { tone: 'success' });
      await load();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 0 }}>
      {storage.error && <p className="note bad" role="alert">{storage.error}</p>}
      <div className="place">
        <div className="grow"><span className="label">Proyek, media, dan hasil ekspor disimpan di</span><b className="path">{storage.path}</b></div>
        {!storage.locked && <Button tone="primary" icon={MoveRight} disabled={rendering} onClick={onMove}>Pindahkan</Button>}
      </div>
      {storage.old.map((o) => <OldCopy key={o.path} path={o.path} size={o.bytes} exists={o.exists} />)}
      <dl className="facts">
        <div><dt>Sisa ruang di drive ini</dt><dd className="num">{bytes(storage.freeBytes)}</dd></div>
        <div><dt>Dipakai semua data<span className="hint">Belum termasuk potongan sementara di bawah.</span></dt><dd className="num">{bytes(storage.usedBytes)}</dd></div>
        <div>
          <dt>Hasil ekspor dan konversi<span className="hint">{files ? `${files.length} file di folder hasil.` : 'Menghitung…'}</span></dt>
          <dd className="num">{files ? bytes(files.reduce((n, f) => n + f.size, 0)) : '…'}</dd>
        </div>
        <div><dt>Potongan render sementara<span className="hint">Dibuat ulang otomatis kalau dibutuhkan.</span></dt><dd className="num">{health ? bytes(health.cacheBytes) : '…'}</dd></div>
      </dl>
      <div className="row" style={{ marginTop: 16, flexWrap: 'wrap' }}>
        <Button icon={Trash2} busy={busy} disabled={rendering} onClick={() => void clear()}>Bersihkan potongan sementara</Button>
        <Button tone="ghost" icon={FolderOpen} onClick={() => void api.openFolder('storage').catch(toastError)}>Buka folder penyimpanan</Button>
      </div>
      <p className="hint" style={{ marginTop: 10 }}>
        {rendering ? 'Tunggu sampai render selesai, baru bisa dibersihkan atau dipindahkan. ' : ''}
        Pembersihan tidak menyentuh rekaman, proyek, dan hasil ekspor. Rekaman besar tidak perlu disalin: taruh di folder inbox di dalam folder penyimpanan, atau buka lewat “Tambah media” dari folder mana pun.
      </p>
    </div>
  );
}

function OldCopy({ path, size, exists }: { path: string; size: number; exists: boolean }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      const { freed, kept } = await api.removeOldStorage(path);
      toast(`${bytes(freed)} dihapus dari ${path}${kept ? `. ${kept} file lain di sana dibiarkan karena bukan bagian dari salinan` : ''}`, { tone: 'success', ms: 9000 });
    } catch (e) { toastError(e); } finally { setBusy(false); setSure(false); void load(); }
  };
  return (
    <div className="note stack">
      <p>{exists ? <>Salinan lama ({bytes(size)}) masih ada di <b className="path">{path}</b>. Hapus kalau semua proyekmu sudah terbuka normal dari tempat baru.</> : <>Salinan lama di <b className="path">{path}</b> tidak ditemukan. Mungkin drive-nya belum tersambung.</>}</p>
      {exists && <div className="row">
        {sure ? <><Button size="small" tone="danger" icon={Trash2} busy={busy} onClick={() => void remove()}>Ya, hapus permanen</Button><Button size="small" tone="ghost" disabled={busy} onClick={() => setSure(false)}>Batal</Button></>
          : <Button size="small" icon={Trash2} onClick={() => setSure(true)}>Hapus salinan lama</Button>}
      </div>}
    </div>
  );
}

/** Menutup seluruh aplikasi: tanpa folder ini tidak ada proyek yang bisa dibuka atau disimpan. */
export function StorageMissing() {
  const storage = useApp((s) => s.storage)!, [busy, setBusy] = useState(false), [other, setOther] = useState(false);
  const retry = async () => {
    setBusy(true);
    const now = await api.storage().catch(() => null);
    if (now && !now.missing) { location.reload(); return; }
    setBusy(false);
    toast('Foldernya masih belum ditemukan', { tone: 'error', key: 'storage' });
  };
  return (
    <Dialog title="Tempat penyimpanan tidak ditemukan">
      <div className="stack" style={{ gap: 14 }}>
        <p>Proyekmu disimpan di <b className="path">{storage.path}</b>, tetapi folder itu sekarang tidak ada. Biasanya karena drive-nya belum tersambung, atau foldernya dipindah.</p>
        <div className="row"><Button tone="primary" icon={RefreshCw} busy={busy} onClick={() => void retry()}>Coba lagi</Button>{!other && <Button tone="ghost" onClick={() => setOther(true)}>Pakai folder lain</Button>}</div>
        {other && <MoveStorage storage={storage} />}
      </div>
    </Dialog>
  );
}
