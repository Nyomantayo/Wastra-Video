import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../state/app.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Button } from '../ui/kit.tsx';

function Copyable({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copyable">
      <code>{text}</code>
      <Button size="small" icon={done ? Check : Copy} onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? 'Tersalin' : 'Salin'}</Button>
    </div>
  );
}

export function AgentDialog({ onClose }: { onClose: () => void }) {
  const url = useApp((s) => s.health?.mcpUrl) ?? `${location.protocol}//127.0.0.1:3600/mcp`;
  return (
    <Dialog title="Edit bersama AI agent" onClose={onClose}>
      <div className="stack" style={{ gap: 14 }}>
        <p className="muted">AI agent bisa membuka proyek yang sama, memotong scene, mengarahkan kamera 360, menulis teks, dan membuat voice over. Perubahannya muncul langsung di layar ini dan selalu bisa diurungkan.</p>
        <div className="stack" style={{ gap: 6 }}><b>Alamat MCP</b><Copyable text={url} /></div>
        <div className="stack" style={{ gap: 6 }}><b>Untuk Claude Code, jalankan sekali di terminal</b><Copyable text={`claude mcp add --transport http wastra-video ${url}`} /></div>
        <div className="stack" style={{ gap: 6 }}>
          <b>Contoh perintah</b>
          <ul className="examples">
            <li>“Buka proyek terakhir, potong tiap scene jadi 5 detik, dan beri transisi halus.”</li>
            <li>“Di scene 2, putar kamera pelan ke arah pohon lalu zoom in.”</li>
            <li>“Tulis naskah pembuka 15 detik, buat voice over-nya, dan kecilkan musiknya.”</li>
          </ul>
        </div>
      </div>
    </Dialog>
  );
}
