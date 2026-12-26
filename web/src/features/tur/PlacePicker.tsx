import { Check, FolderOpen } from 'lucide-react';
import { useState } from 'react';
import type { Media } from '../../../../shared/project.ts';
import { clock } from '../../lib/format.ts';
import { useApp } from '../../state/app.ts';
import { toast, toastError } from '../../state/ui.ts';
import { pickMedia } from '../../state/uploads.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Slider, Spinner } from '../../ui/kit.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { mediaReady } from '../common/media.ts';

export interface Pick360 { media: Media; t: number }
/** Memilih foto 360, atau satu saat dari video 360. */
export function PlacePicker({ room, one, onClose, onPick }: { /** masih muat berapa tempat */ room: number; one?: boolean; onClose: () => void; onPick: (list: Pick360[]) => void }) {
  const media = useApp((s) => s.media), list = media.filter((m) => m.is360 && !m.hidden && m.status !== 'error' && (m.kind === 'image' || m.kind === 'insv' || m.kind === 'equirect')), [chosen, setChosen] = useState<Record<string, number>>({}), [last, setLast] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const picks = Object.entries(chosen).flatMap(([id, t]) => { const m = list.find((x) => x.id === id); return m?.status === 'ready' ? [{ media: m, t }] : []; }), now = list.find((m) => m.id === last), video = now && now.kind !== 'image' && last! in chosen ? now : null;
  const toggle = (m: Media) => {
    const next = { ...chosen };
    if (m.id in next) delete next[m.id];
    else { if (one) for (const k of Object.keys(next)) delete next[k]; if (Object.keys(next).length >= room) { toast(`Satu tur memuat paling banyak ${room} tempat lagi.`); return; } next[m.id] = m.kind === 'image' ? 0 : Math.min(1, m.duration / 2); }
    setChosen(next); setLast(m.id);
  };
  const add = async () => { setBusy(true); try { for (const m of await pickMedia()) { const r = await mediaReady(m); if (r.is360) { setChosen((c) => ({ ...(one ? {} : c), [r.id]: r.kind === 'image' ? 0 : Math.min(1, r.duration / 2) })); setLast(r.id); } else toast(`${r.name} bukan foto atau video 360. Yang diperlukan gambar dengan bentuk 2:1.`, { tone: 'error' }); } } catch (e) { toastError(e); } finally { setBusy(false); } };
  return (
    <Dialog wide title={one ? 'Ganti foto tempat ini' : 'Pilih foto atau video 360'} onClose={onClose} footer={<><Button icon={FolderOpen} busy={busy} onClick={() => void add()}>Ambil dari komputer</Button><span className="grow" /><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" disabled={!picks.length} onClick={() => onPick(picks)}>{one ? 'Pakai' : picks.length > 1 ? `Tambah ${picks.length} tempat` : 'Tambah tempat'}</Button></>}>
      <div className="stack" style={{ gap: 14 }}>
        {!list.length ? <p className="muted">Belum ada foto atau video 360 di sini. Tekan “Ambil dari komputer”. Foto dari Insta360 perlu diekspor dulu sebagai JPG 360 dari aplikasi Insta360; video .insv bisa langsung dipakai.</p> : (
          <div className="tur-pick">{list.map((m) => (
            <button key={m.id} type="button" aria-pressed={m.id in chosen} disabled={m.status !== 'ready'} onClick={() => toggle(m)}>
              <span className="face"><Thumb media={m} />{m.id in chosen && <i><Check size={14} strokeWidth={3} /></i>}{m.status !== 'ready' && <Spinner size={18} />}</span><span className="ellipsis">{m.name}</span><span className="hint">{m.kind === 'image' ? 'Foto 360' : `Video ${clock(m.duration, 0)}`}</span>
            </button>
          ))}</div>
        )}
        {video && <div className="tur-moment"><img src={`/api/media/${encodeURIComponent(video.id)}/frame?${new URLSearchParams({ t: String(chosen[video.id]), projection: 'equirect', stab: 'lock', w: '960', h: '480' })}`} alt="Gambar pada saat yang dipilih" /><div className="stack"><Slider label="Ambil gambar di detik ke" value={chosen[video.id]!} min={0} max={Math.max(0.1, video.duration - 0.1)} step={0.1} digits={1} onChange={(t, final) => { if (final) setChosen({ ...chosen, [video.id]: t }); }} /><p className="hint">Pilih saat kameranya diam supaya fotonya tajam.</p></div></div>}
      </div>
    </Dialog>
  );
}
