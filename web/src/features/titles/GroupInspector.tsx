import { ChevronLeft, Copy, Layers, Save, Trash2, Ungroup } from 'lucide-react';
import { useState } from 'react';
import { groupSpan, palette } from '../../../../shared/groups.ts';
import { SHAPE_LABELS } from '../../../../shared/shapes.ts';
import type { Overlay } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { duplicateSelection, removeSelection } from '../../lib/actions.ts';
import { clock } from '../../lib/format.ts';
import { useKeyText } from '../../lib/keymap.ts';
import { getMedia } from '../../state/app.ts';
import { commit, select, selectMany, setDraft, useEditor } from '../../state/editor.ts';
import { useUi } from '../../state/ui.ts';
import { Button, ColorField, IconButton, Section, Slider, TextField } from '../../ui/kit.tsx';
import { breakGroup, scaleOps, shiftOps, withGroup } from './groups.ts';
import { frameOf, SAFE } from './snap.ts';
import { SaveTemplate } from './SaveTemplate.tsx';

const NO_SWATCHES: string[] = [];
const partName = (o: Overlay) => (o.type === 'text' ? o.text.replaceAll('*', '') : o.type === 'shape' ? SHAPE_LABELS[o.shape] : getMedia(o.mediaId)?.name ?? (o.type === 'image' ? 'Gambar' : 'Video kecil'));

/** Panel kanan untuk satu grup utuh: isi teks, warna, ukuran, dan waktunya diatur sekali untuk semua bagian. */
export function GroupInspector({ items }: { items: Overlay[] }) {
  const keys = useKeyText(), focusKey = useUi((s) => s.focusText), [saving, setSaving] = useState(false), [size, setSize] = useState(1), [from, setFrom] = useState<{ size: number; list: Overlay[]; px: number; py: number } | null>(null);
  const group = items[0]!.group!, name = items.find((o) => o.groupName)?.groupName || 'Grup', span = groupSpan(items), texts = items.filter((o) => o.type === 'text'), colors = palette(items).slice(0, 8), ids = new Set(items.map((o) => o.id));
  const [held, setHeld] = useState<{ at: number; from: string } | null>(null);
  const resize = (k: number, final: boolean) => {
    // Ukuran selalu dihitung dari keadaan saat penggeser mulai ditarik, supaya bolak-balik tidak menumpuk pembulatan.
    const f = frameOf(ids), base = from ?? { size, list: items, px: f ? (f.x0 + f.x1) / 2 : 0.5, py: f ? (f.y0 + f.y1) / 2 : 0.5 }, ops = scaleOps(base.list, k / base.size, base.px, base.py);
    player.pause();
    setSize(k); setFrom(final ? null : base);
    if (final) commit(ops); else setDraft(ops);
  };
  const place = (x: number, y: number) => {
    const f = frameOf(ids);
    if (!f) return;
    const w = f.x1 - f.x0, h = f.y1 - f.y0, dx = x < 0.4 ? SAFE - f.x0 : x > 0.6 ? 1 - SAFE - f.x1 : 0.5 - (f.x0 + f.x1) / 2, dy = y < 0.4 ? SAFE - f.y0 : y > 0.6 ? 1 - SAFE - f.y1 : 0.5 - (f.y0 + f.y1) / 2;
    commit(shiftOps(items, w > 0.95 ? 0 : dx, h > 0.95 ? 0 : dy));
  };
  return (
    <>
      <div className="inspector-head">
        <b className="grow ellipsis">{name}</b>
        <IconButton icon={Copy} tip="Duplikat" keys={keys('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keys('remove')} onClick={removeSelection} />
      </div>
      {texts.length > 0 && <Section title="Tulisan">
        {texts.map((o, i) => o.type === 'text' && <TextField key={o.id} label={texts.length > 1 ? `Teks ${i + 1}` : 'Isi teks'} multiline={o.text.length > 26 || o.text.includes('\n')} rows={2} max={2000} focusKey={i === 0 ? focusKey : undefined} value={o.text}
          onDraft={(text) => { if (text.trim()) setDraft([{ op: 'overlay.update', id: o.id, patch: { text } }]); }} onCommit={(text) => { if (text.trim()) commit([{ op: 'overlay.update', id: o.id, patch: { text } }]); }} />)}
      </Section>}
      {colors.length > 0 && <Section title="Warna">
        {colors.map((c, i) => <ColorField key={i} label={i === 0 ? 'Warna utama' : `Warna ${i + 1}`} value={c} {...(i > 0 && { swatches: NO_SWATCHES })} onChange={(to, final) => {
          // Selama digeser, warna asal tetap yang tersimpan di proyek, bukan warna yang baru saja dicoba.
          const at = held?.at === i ? held.from : c;
          setHeld(final ? null : { at: i, from: at });
          const op = { op: 'overlays.color' as const, group, from: at, to };
          if (final) commit([op]); else setDraft([op]);
        }} />)}
        <p className="hint">Mengganti satu warna berlaku untuk semua bagian yang memakainya.</p>
      </Section>}
      <Section title="Ukuran dan letak">
        <Slider label="Ukuran" value={size} min={0.3} max={2.5} step={0.01} mul={100} unit="%" origin={1} onChange={resize} />
        <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
          <div className="spots" role="group" aria-label="Posisi siap pakai">
            {[0.12, 0.5, 0.88].flatMap((y) => [0.2, 0.5, 0.8].map((x) => <button key={`${x}${y}`} type="button" aria-label={`${y < 0.5 ? 'Atas' : y > 0.5 ? 'Bawah' : 'Tengah'} ${x < 0.5 ? 'kiri' : x > 0.5 ? 'kanan' : 'tengah'}`} onClick={() => place(x, y)} />))}
          </div>
          <p className="hint grow">Atau geser langsung di preview. Klik dua kali sebuah bagian untuk mengedit bagian itu saja.</p>
        </div>
      </Section>
      <Section title="Waktu" aside={`${clock(span.start)} sampai ${clock(span.start + span.duration)}`}>
        <Slider label="Tampil selama" value={span.duration} min={0.5} max={Math.max(15, span.duration)} step={0.1} digits={1} unit=" dtk" onChange={(duration, final) => { const op = { op: 'overlays.time' as const, group, start: span.start, duration }; if (final) commit([op]); else setDraft([op]); }} />
      </Section>
      <Section title="Bagian" aside={`${items.length} isi`} open={false}>
        <ul className="rows">{[...items].reverse().map((o) => <li key={o.id}><button type="button" onClick={() => select({ kind: 'overlay', id: o.id })}><span className="ellipsis grow">{partName(o)}</span></button></li>)}</ul>
      </Section>
      <Section title="Simpan dan pisahkan">
        {saving ? <SaveTemplate items={items} name={name} onDone={() => setSaving(false)} /> : <Button block icon={Save} data-tip="Dipakai lagi di proyek lain dari panel Teks" onClick={() => setSaving(true)}>Simpan sebagai template</Button>}
        <Button block icon={Ungroup} data-keys={keys('ungroup')} onClick={breakGroup}>Lepas grup</Button>
      </Section>
    </>
  );
}

/** Jalan kembali dari satu bagian ke seluruh grupnya. */
export function PartOf({ o }: { o: Overlay }) {
  const count = useEditor((s) => (o.group ? s.project!.overlays.filter((x) => x.group === o.group).length : 0));
  if (count < 2) return null;
  return <button type="button" className="part-of" onClick={() => selectMany(withGroup(o), { kind: 'overlay', id: o.id })}><ChevronLeft size={14} /><Layers size={13} /><span className="ellipsis">Bagian dari {o.groupName || 'grup'}</span></button>;
}
