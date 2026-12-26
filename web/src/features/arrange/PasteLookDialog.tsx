import { useState } from 'react';
import { clipboard } from '../../lib/clipboard.ts';
import { LOOK_PARTS, lookOps, lookParts, type LookPart } from '../../lib/parcel.ts';
import { getMedia } from '../../state/app.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Switch } from '../../ui/kit.tsx';

const KEY = 'editor360.pastelook';
/** Yang mengubah panjang klip atau letaknya tidak dicentang dulu, supaya hasil tempelan pertama tidak mengejutkan. */
const FIRST: LookPart[] = ['color', 'fx', 'text', 'motion', 'sound'];
const remembered = (): LookPart[] => { try { const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return Array.isArray(v) ? LOOK_PARTS.map((p) => p.id).filter((id) => v.includes(id)) : FIRST; } catch { return FIRST; } };

/** Pilih bagian tampilan mana dari yang disalin untuk ditiru oleh semua yang terpilih. */
export function PasteLookDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), picked = useEditor((s) => s.picked), [parcel] = useState(clipboard), [want, setWant] = useState(() => new Set(remembered()));
  if (!parcel) return null;
  const parts = lookParts(project, parcel, picked), on = new Set(parts.filter((p) => want.has(p))), source = parcel.clips[0]?.clip.name || (parcel.overlays[0]?.type === 'text' ? parcel.overlays[0].text.replace(/\s+/g, ' ').slice(0, 40) : '');
  const apply = () => {
    const ops = lookOps(project, parcel, picked, on, getMedia);
    // Pilihan untuk jenis item lain tetap diingat.
    localStorage.setItem(KEY, JSON.stringify([...on, ...[...want].filter((p) => !parts.includes(p))]));
    if (!ops.length) toast('Tidak ada yang bisa ditiru dari yang disalin.', { key: 'clipboard' });
    else if (commit(ops)) toast(`Tampilan ditempel ke ${ops.length} item.`, { key: 'clipboard', ms: 2500 });
    onClose();
  };
  const all = on.size === parts.length;
  return (
    <Dialog title="Tempel tampilan" onClose={onClose} footer={<><Button tone="ghost" onClick={() => setWant(new Set(all ? [...want].filter((p) => !parts.includes(p)) : [...want, ...parts]))}>{all ? 'Kosongkan' : 'Pilih semua'}</Button><span className="grow" /><Button tone="primary" disabled={!on.size} onClick={apply}>Tempel ke {picked.length} item</Button></>}>
      <p className="muted">{source ? <>Tiru dari <b>{source}</b>. </> : null}Yang tidak dicentang tetap seperti sekarang.</p>
      <div className="look-parts">
        {LOOK_PARTS.filter((p) => parts.includes(p.id)).map((p) => <Switch key={p.id} label={p.label} hint={p.hint} checked={on.has(p.id)} onChange={(v) => { const next = new Set(want); if (v) next.add(p.id); else next.delete(p.id); setWant(next); }} />)}
      </div>
    </Dialog>
  );
}
