import { useState } from 'react';
import type { Overlay } from '../../../../shared/project.ts';
import { TEMPLATE_CATEGORIES, type TemplateCategory } from '../../../../shared/templates.ts';
import { toastError } from '../../state/ui.ts';
import { Button } from '../../ui/kit.tsx';
import { saveTemplate } from './store.ts';

/** Nama dan kelompok untuk template buatan sendiri. */
export function SaveTemplate({ items, name: initial, onDone }: { items: readonly Overlay[]; name: string; onDone: () => void }) {
  const [name, setName] = useState(initial === 'Grup' ? '' : initial), [category, setCategory] = useState<TemplateCategory>('pembuka'), [busy, setBusy] = useState(false);
  const save = async () => { if (!name.trim()) return; setBusy(true); try { await saveTemplate(items, name.trim(), category); onDone(); } catch (e) { toastError(e); setBusy(false); } };
  return (
    <form className="stack" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="label" htmlFor="tpl-name">Nama template</label>
      <input id="tpl-name" className="field" value={name} maxLength={60} placeholder="mis. Judul vlog saya" autoFocus onChange={(e) => setName(e.target.value)} />
      <label className="label" htmlFor="tpl-cat">Kelompok</label>
      <select id="tpl-cat" className="field" value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)}>{Object.entries(TEMPLATE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <div className="row"><Button tone="primary" type="submit" busy={busy} disabled={!name.trim()}>Simpan</Button><Button tone="ghost" type="button" onClick={onDone}>Batal</Button></div>
    </form>
  );
}
