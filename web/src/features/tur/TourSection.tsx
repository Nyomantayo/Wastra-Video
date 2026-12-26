import { Compass, EllipsisVertical, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TourBrief } from '../../../../shared/tour.ts';
import { ago } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Button, IconButton } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { tours } from './api.ts';

/** Daftar tur di beranda. */
export function TourSection() {
  const [list, setList] = useState<TourBrief[] | null>(null), [busy, setBusy] = useState(false), load = () => void tours.list().then(setList, () => setList([]));
  useEffect(load, []);
  const create = async () => { setBusy(true); try { go.tour((await tours.add('Tur virtual')).id); } catch (e) { toastError(e); setBusy(false); } };
  const remove = async (t: TourBrief) => { try { await tours.remove(t.id); toast(`“${t.name}” dipindah ke folder trash di tempat penyimpanan`); load(); } catch (e) { toastError(e); } };
  if (!list) return null;
  const menu = (e: React.MouseEvent, t: TourBrief) => openMenu(e, [{ label: 'Hapus tur', icon: Trash2, danger: true, run: () => void remove(t) }]);
  return (
    <>
      <div className="row between list-title"><h2>Tur virtual</h2><Button size="small" icon={Plus} busy={busy} onClick={() => void create()}>Buat tur baru</Button></div>
      {!list.length ? <p className="muted">Sambungkan beberapa foto 360 menjadi halaman yang bisa dijelajahi pengunjung, misalnya untuk website desa atau penginapan.</p> : (
        <div className="projects">{list.map((t) => (
          <article key={t.id} className="project" onContextMenu={(e) => menu(e, t)}>
            <a href={`#/tur/${encodeURIComponent(t.id)}`} aria-label={`Buka ${t.name}`}><div className="cover">{t.cover ? <img className="thumb" style={{ width: '100%', height: '100%', objectFit: 'cover' }} src={`/api/tours/${encodeURIComponent(t.id)}/photo/${encodeURIComponent(t.cover.place)}?w=kecil&v=${t.cover.rev}`} alt="" loading="lazy" /> : <Compass size={28} strokeWidth={1.4} />}</div></a>
            <div className="row"><div className="grow"><b className="ellipsis" style={{ display: 'block' }}>{t.name}</b><span className="hint">{t.places ? `${t.places} tempat` : 'Kosong'} · {ago(t.updatedAt)}</span></div><IconButton icon={EllipsisVertical} tip="Pilihan tur" onClick={(e) => menu(e, t)} /></div>
          </article>
        ))}</div>
      )}
    </>
  );
}
