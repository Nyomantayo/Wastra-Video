import { Copy, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call } from '../../lib/api.ts';
import { toast } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Spinner } from '../../ui/kit.tsx';
import { copyText } from '../common/bits.tsx';
import { browserInfo } from './setup.ts';

/** Teksnya dilihat (dan boleh diubah) dulu, disalin sendiri, lalu ditempel di GitHub. Aplikasi tidak mengirim apa pun. */
export function ReportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState<string | null>(null), [url, setUrl] = useState('https://github.com/Nyomantayo/Wastra-Video/issues/new/choose'), [copied, setCopied] = useState(false);
  useEffect(() => {
    const b = browserInfo(), about = `Browser: ${b.name} ${b.version}, WebGL2 ${b.webgl2 ? 'ada' : 'tidak ada'}${b.renderer ? ` (${b.renderer})` : ''}, layar ${innerWidth}x${innerHeight}`;
    call<{ text: string; issueUrl: string }>('GET', '/report').then((r) => { setText(`${r.text}\n\n${about}`); setUrl(r.issueUrl); }, (e: Error) => setText(`Server tidak menjawab: ${e.message}\n\n${about}`));
  }, []);
  const copy = async () => {
    if (!await copyText(text!)) { toast('Tidak bisa menyalin. Pilih teksnya lalu tekan Ctrl C.', { tone: 'error' }); return; }
    setCopied(true);
    toast('Tersalin. Tempel di kolom “Info teknis” pada laporanmu.', { tone: 'success' });
  };
  return (
    <Dialog title="Laporkan masalah" onClose={onClose} wide footer={<>
      <Button tone={copied ? undefined : 'primary'} icon={Copy} disabled={!text} onClick={() => void copy()}>{copied ? 'Salin lagi' : 'Salin teks'}</Button>
      <a className={`btn ${copied ? 'primary' : ''}`} href={url} target="_blank" rel="noreferrer"><ExternalLink size={16} />Buka halaman laporan</a>
    </>}>
      <div className="stack">
        <p>Salin teks ini, buka halaman laporan di GitHub (perlu akun gratis), lalu tempel di sana bersama ceritamu tentang masalahnya.</p>
        <p className="hint">Tidak ada yang terkirim otomatis. Nama proyek, nama file, dan alamat foldermu sudah dibuang. Baca dulu, dan hapus bagian yang tidak ingin kamu bagikan.</p>
        {text === null ? <div className="empty"><Spinner size={20} /></div> : <textarea className="field report-text" rows={16} spellCheck={false} aria-label="Info teknis yang akan disalin" value={text} onChange={(e) => setText(e.target.value)} />}
      </div>
    </Dialog>
  );
}
