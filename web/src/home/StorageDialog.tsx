import { FolderOpen, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type ExportFile } from '../lib/api.ts';
import { bytes } from '../lib/format.ts';
import { useApp } from '../state/app.ts';
import { toast, toastError } from '../state/ui.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Button } from '../ui/kit.tsx';

const loadHealth = () => api.health().then((health) => useApp.setState({ health })).catch(toastError);

export function StorageDialog({ onClose }: { onClose: () => void }) {
  const health = useApp((s) => s.health), [files, setFiles] = useState<ExportFile[] | null>(null), [busy, setBusy] = useState(false);
  const rendering = useApp((s) => s.jobs.some((j) => j.status === 'running' || j.status === 'queued'));
  useEffect(() => { void loadHealth(); void api.exports().then(setFiles).catch(() => setFiles([])); }, []);
  const clear = async () => {
    setBusy(true);
    try {
      const { freed } = await api.clearCache();
      toast(freed > 0 ? `${bytes(freed)} ruang disk dikosongkan` : 'Tidak ada potongan sementara yang perlu dibersihkan', { tone: 'success' });
      await loadHealth();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Penyimpanan" onClose={onClose}>
      <div className="stack" style={{ gap: 0 }}>
        <dl className="facts">
          <div><dt>Sisa ruang disk</dt><dd className="num">{health ? bytes(health.disk.freeBytes) : '…'}</dd></div>
          <div>
            <dt>File bantu buatan aplikasi<span className="hint">Video ringan untuk preview, gambar kecil, dan potongan render sementara.</span></dt>
            <dd className="num">{health ? bytes(health.cacheBytes) : '…'}</dd>
          </div>
          <div>
            <dt>Hasil ekspor dan konversi<span className="hint">{files ? `${files.length} file di folder hasil.` : 'Menghitung…'}</span></dt>
            <dd className="num">{files ? bytes(files.reduce((n, f) => n + f.size, 0)) : '…'}</dd>
          </div>
        </dl>
        <div className="row" style={{ marginTop: 16 }}>
          <Button icon={Trash2} busy={busy} disabled={rendering} onClick={() => void clear()}>Bersihkan potongan sementara</Button>
          <Button tone="ghost" icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder hasil</Button>
        </div>
        <p className="hint" style={{ marginTop: 10 }}>
          {rendering ? 'Tunggu sampai render selesai, baru bisa dibersihkan. ' : ''}
          Yang dihapus hanya potongan render sementara. Rekaman asli dari kameramu, proyek, dan hasil ekspor tidak pernah disentuh. Ekspor berikutnya mungkin sedikit lebih lama karena potongannya dibuat ulang.
        </p>
      </div>
    </Dialog>
  );
}
