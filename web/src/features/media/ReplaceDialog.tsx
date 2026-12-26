import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Media } from '../../../../shared/project.ts';
import { cantReplace, replaceClip, replaceMedia, usesOf, type Swap } from '../../../../shared/replace.ts';
import { shown } from '../../../../shared/slot.ts';
import { clock, mediaDetail } from '../../lib/format.ts';
import { useApp, useMedia } from '../../state/app.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { toast, useUi } from '../../state/ui.ts';
import { pickMedia } from '../../state/uploads.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, cx, Segmented } from '../../ui/kit.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { openMediaDialog } from './state.ts';

/** Kalimat tentang akibat penggantian; kosong bila semuanya cocok. */
function effects(swaps: Swap[], to: Media): string[] {
  const lost = swaps.reduce((n, s) => n + s.lost, 0), short = swaps.filter((s) => s.lost > 0.02).length, moved = swaps.filter((s) => !s.lost && Math.abs(s.shift) > 0.02).length, dropped = [...new Set(swaps.flatMap((s) => s.dropped))], out: string[] = [];
  if (short) out.push(`${to.name} hanya ${clock(to.duration)}, jadi ${swaps.length > 1 ? `${short} klip` : 'klip ini'} memendek. Videonya berkurang ${clock(lost)}.`);
  if (moved) out.push(`${swaps.length > 1 ? `${moved} klip` : 'Klip ini'} memakai bagian yang lebih awal, karena rekaman penggantinya lebih pendek.`);
  if (dropped.length) out.push(`Yang harus diatur lagi: ${dropped.map((d) => ({ kamera: 'arah atau zoom kamera', sensor: 'area sensor', 'warna sebagian': 'warna sebagian gambar', latar: 'penghapus latar', mikrofon: 'suara dari mikrofon terpisah' })[d]).join(', ')}.`);
  return out;
}

export function ReplaceDialog({ id, clipId }: { id: string; clipId?: string }) {
  const from = useMedia(id), every = useApp((s) => s.media), media = shown(every), p = useEditor((s) => s.project!), clip = p.clips.find((c) => c.id === clipId), close = () => openMediaDialog(null);
  const uses = usesOf(p, id), [scope, setScope] = useState<'one' | 'all'>(clip ? 'one' : 'all'), [chosen, setChosen] = useState<string | null>(null), to = media.find((m) => m.id === chosen);
  const source = useMemo(() => ({ ...(from ?? { kind: 'video' as const, duration: 0, is360: false }), id }), [from, id]);
  const list = media.filter((m) => m.id !== id && !m.missing && m.status !== 'error' && !m.transcript && (scope === 'one' && clip ? m.kind !== 'audio' : !cantReplace(p, source, m))).sort((a, b) => Number(b.is360 === source.is360 && b.kind === source.kind) - Number(a.is360 === source.is360 && a.kind === source.kind));
  const notes = useMemo(() => {
    if (!to) return [];
    const draft = structuredClone(p), one = scope === 'one' && clip ? draft.clips.findIndex((c) => c.id === clip.id) : -1;
    return effects(one >= 0 ? [replaceClip(draft, one, source, to)] : replaceMedia(draft, source, to).swaps, to);
  }, [to, scope, p, clip, source]);
  const run = () => {
    if (!to || !commit([scope === 'one' && clip ? { op: 'clip.replace', id: clip.id, mediaId: to.id } : { op: 'media.replace', from: id, to: to.id, ripple: useUi.getState().ripple }])) return;
    toast(`Diganti dengan ${to.name}. Tidak cocok? Tekan Ctrl Z.`, { tone: 'success' });
    close();
  };
  return (
    <Dialog title="Ganti dengan rekaman lain" onClose={close} footer={<><Button icon={Plus} onClick={() => void pickMedia().then((l) => l[0] && setChosen(l[0].id))}>Pilih dari komputer</Button><span className="grow" /><Button tone="primary" disabled={!to || to.status !== 'ready'} onClick={run}>{to && to.status !== 'ready' ? `Menyiapkan ${Math.round(to.progress * 100)}%` : 'Ganti'}</Button></>}>
      <div className="stack">
        <p>Pengganti untuk <b>{from?.name ?? 'rekaman ini'}</b>. Potongan, warna, efek, dan teksnya tetap.</p>
        {clip && uses.total > 1 && <Segmented label="Yang diganti" value={scope} onChange={setScope} options={[{ value: 'one', label: 'Klip ini saja' }, { value: 'all', label: `Semua pemakaiannya (${uses.total})` }]} />}
        {list.length ? <div className="pick-media" role="radiogroup" aria-label="Rekaman pengganti">
          {list.map((m) => <button key={m.id} type="button" role="radio" aria-checked={chosen === m.id} className={cx('source', chosen === m.id && 'on')} onClick={() => setChosen(m.id)}><span className="pic"><Thumb media={m} /></span><span className="grow"><b className="ellipsis">{m.name}</b><span className="hint num">{mediaDetail(m)}</span></span></button>)}
        </div> : <p className="hint">Belum ada rekaman lain yang cocok. Pilih dari komputer.</p>}
        {notes.map((n) => <p key={n} className="note">{n}</p>)}
      </div>
    </Dialog>
  );
}
