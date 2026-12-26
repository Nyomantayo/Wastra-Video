/** Pintu masuk perekam di beranda dan di panel Media. */
import { ArrowRight, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Recording } from '../../../../shared/rekam.ts';
import { clock } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { useEditor } from '../../state/editor.ts';
import { Button } from '../../ui/kit.tsx';
import { recApi } from './api.ts';

/** Rekaman yang terputus dicari sekali saat beranda dibuka: pemakai mungkin tidak tahu isinya masih ada. */
export function RecordStart() {
  const [lost, setLost] = useState<Recording[]>([]);
  useEffect(() => { void recApi.list().then((r) => setLost(r.recordings.filter((x) => x.status === 'terputus' && x.bytes > 1000))).catch(() => {}); }, []);
  return (
    <div className="rec-start">
      <h2>Mau merekam?</h2>
      <p className="muted">Rekam layar, webcam, atau suara dari sini. Hasilnya langsung siap diedit.</p>
      <Button className="start-link" icon={Video} onClick={() => go.record()}>Rekam<ArrowRight size={16} /></Button>
      {lost.length > 0 && <p className="note bad rec-lost">{lost.length > 1 ? `${lost.length} rekaman terputus` : `Rekaman ${clock(lost[0]!.seconds, 0)} menit terputus`}, tapi isinya masih ada. <a href="#/rekam">Pulihkan</a></p>}
    </div>
  );
}
export function RecordButton() {
  const id = useEditor((s) => s.project!.id);
  return <Button block icon={Video} onClick={() => go.record(id)}>Rekam layar atau kamera</Button>;
}
