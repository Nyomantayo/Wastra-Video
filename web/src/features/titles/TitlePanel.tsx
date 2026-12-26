import { ImagePlus, QrCode, Route, Trash2 } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { Overlay } from '../../../../shared/project.ts';
import { SHAPE_LABELS } from '../../../../shared/shapes.ts';
import { TEMPLATE_CATEGORIES, type Template, type TemplateCategory } from '../../../../shared/templates.ts';
import { shown } from '../../../../shared/slot.ts';
import { layersOf } from '../../../../shared/tracks.ts';
import { player } from '../../engine/player.ts';
import { addImageOverlay, addOverlay } from '../../lib/actions.ts';
import { clock } from '../../lib/format.ts';
import { useApp, whenReady } from '../../state/app.ts';
import { selectMany, useEditor } from '../../state/editor.ts';
import { setUi, toastError, useUi } from '../../state/ui.ts';
import { pickFiles, uploadAll } from '../../state/uploads.ts';
import { Button, IconButton, Segmented } from '../../ui/kit.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { groupLabel } from './GroupBlock.tsx';
import { withGroup } from './groups.ts';
import { QrDialog } from '../qr/QrForm.tsx';
import { RouteDialog } from '../rute/RouteDialog.tsx';
import { SHAPE_GROUPS, TEXT_STYLES, type ShapeLook, type TextLook } from './looks.ts';
import { Preview } from './Preview.tsx';
import { addTemplate, allTemplates, loadTemplates, removeTemplate, useTemplates } from './store.ts';

export type TitleTab = 'template' | 'text' | 'shape' | 'image';
const textItem = (sample: string, look: TextLook) => [Overlay.parse({ type: 'text', id: 'contoh', text: sample, start: 0, duration: 4, y: 0.5, ...look, ...(look.y !== undefined && { y: 0.5 }) })];
const shapeItem = (look: ShapeLook) => [Overlay.parse({ type: 'shape', id: 'contoh', start: 0, duration: 3, ...look })];

/** Panel Teks: template judul, gaya teks, bentuk, dan gambar. */
export function TitlePanel() {
  const tab = useUi((s) => s.titleTab);
  return (
    <div className="panel">
      <div className="panel-head"><h2>Teks & grafis</h2></div>
      <div className="panel-body">
        <Segmented<TitleTab> label="Jenis" value={tab} onChange={(titleTab) => setUi({ titleTab })} options={[{ value: 'template', label: 'Template' }, { value: 'text', label: 'Teks' }, { value: 'shape', label: 'Bentuk' }, { value: 'image', label: 'Gambar' }]} />
        {tab === 'template' ? <Templates /> : tab === 'text' ? <Styles /> : tab === 'shape' ? <Shapes /> : <Images />}
        <Used />
      </div>
    </div>
  );
}

function Templates() {
  const mine = useTemplates((s) => s.mine), [category, setCategory] = useState<TemplateCategory | 'semua' | 'saya'>('semua');
  useEffect(() => { if (!mine) void loadTemplates(); }, [mine]);
  const all = useMemo(() => allTemplates(mine), [mine]), list = all.filter(({ t, own }) => category === 'semua' || (category === 'saya' ? own : t.category === category));
  return (
    <>
      <p className="hint">Klik untuk memasangnya di playhead. Tulisan, warna, dan tiap bagiannya bisa diubah sesudahnya.</p>
      <div className="cat-chips" role="group" aria-label="Kelompok template">
        {([['semua', 'Semua'], ...(mine?.length ? [['saya', 'Milik saya']] : []), ...Object.entries(TEMPLATE_CATEGORIES)] as [typeof category, string][]).map(([k, v]) => <button key={k} type="button" aria-pressed={category === k} onClick={() => setCategory(k)}>{v}</button>)}
      </div>
      <ul className="tpl-grid">{list.map(({ t, own }) => <Card key={t.id} t={t} own={own} />)}</ul>
    </>
  );
}
const Card = memo(function Card({ t, own }: { t: Template; own: boolean }) {
  return (
    <li>
      <button type="button" onClick={() => addTemplate(t)} aria-label={`Pasang template ${t.name}`}><Preview items={t.items} ratio={t.canvas.width / t.canvas.height} /></button>
      <span className="ellipsis">{t.name}</span>
      {own && <IconButton icon={Trash2} size={13} tip="Hapus dari daftar" onClick={() => void removeTemplate(t)} />}
    </li>
  );
});

function Styles() {
  const add = (s: (typeof TEXT_STYLES)[number]) => { addOverlay({ type: 'text', text: s.sample, ...s.look } as Parameters<typeof addOverlay>[0]); setUi((u) => ({ focusText: u.focusText + 1 })); };
  return (
    <>
      <p className="hint">Pilih gaya, lalu langsung ketik. Tandai kata penting dengan *bintang* pada gaya yang punya sorotan.</p>
      <div className="look-grid">{TEXT_STYLES.map((s) => <StyleButton key={s.name} s={s} add={add} />)}</div>
    </>
  );
}
const StyleButton = memo(function StyleButton({ s, add }: { s: (typeof TEXT_STYLES)[number]; add: (s: (typeof TEXT_STYLES)[number]) => void }) {
  const items = useMemo(() => textItem(s.sample, s.look), [s]);
  return <button type="button" onClick={() => add(s)} aria-label={`Tambah teks gaya ${s.name}`} data-tip={s.name}><Preview items={items} hover fill={0.86} /></button>;
}, (a, b) => a.s === b.s);

function Shapes() {
  const [qr, setQr] = useState(false), [route, setRoute] = useState(false);
  return (
    <>
      <Button block icon={QrCode} onClick={() => setQr(true)}>Buat kode QR</Button>
      <Button block icon={Route} onClick={() => setRoute(true)}>Peta rute perjalanan</Button>
      {qr && <QrDialog onClose={() => setQr(false)} />}
      {route && <RouteDialog onClose={() => setRoute(false)} />}
      {SHAPE_GROUPS.map((g) => (
        <div key={g.name} className="stack" style={{ gap: 6 }}>
          <h3 className="sub">{g.name}</h3>
          <div className="shape-grid">{g.items.map((s) => <ShapeButton key={s.name} name={s.name} look={s.look} />)}</div>
        </div>
      ))}
      <p className="hint">Tarik ujung atau sisinya di preview untuk mengubah ukuran. Bilah kemajuan video ada di bagian Template, kelompok Sorotan.</p>
    </>
  );
}
const ShapeButton = memo(function ShapeButton({ name, look }: { name: string; look: ShapeLook }) {
  const items = useMemo(() => shapeItem(look), [look]);
  return <button type="button" aria-label={`Tambah ${name.toLowerCase()}`} data-tip={name} onClick={() => addOverlay({ type: 'shape', ...look } as Parameters<typeof addOverlay>[0])}><Preview items={items} hover fill={0.7} still={1.5} /></button>;
});

function Images() {
  const media = useApp((s) => s.media), images = shown(media).filter((m) => m.kind === 'image' && m.status === 'ready');
  const add = async () => { for (const m of await uploadAll(await pickFiles('.png,.jpg,.jpeg,.webp,.gif,.apng'))) await whenReady(m.id).then(addImageOverlay).catch(toastError); };
  return (
    <>
      <p className="hint">Logo, foto, atau gambar bergerak (GIF, WebP, APNG), juga yang bertransparansi. Potong menjadi lingkaran, hati, atau bintang di panel kanan.</p>
      {images.length > 0 && <div className="sticker-grid">{images.map((m) => <button key={m.id} type="button" data-tip={`Tempel ${m.name}`} aria-label={`Tempel ${m.name}`} onClick={() => addImageOverlay(m)}><Thumb media={m} /></button>)}</div>}
      <Button block icon={ImagePlus} onClick={() => void add()}>Tempel gambar</Button>
    </>
  );
}

/** Semua yang sudah dipasang; satu grup ditulis satu baris. */
function Used() {
  const overlays = useEditor((s) => s.project!.overlays), chosen = useEditor((s) => s.chosen);
  if (!overlays.length) return null;
  return (
    <>
      <h3 className="sub">Di video ini</h3>
      <ul className="rows">
        {layersOf(overlays).sort((a, b) => a.start - b.start).map((l) => {
          const o = l.items[0]!, name = l.items.length > 1 ? groupLabel(l.items) : o.type === 'text' ? o.text.replaceAll('*', '') : o.type === 'shape' ? SHAPE_LABELS[o.shape] : o.type === 'image' ? 'Gambar' : 'Video kecil';
          return <li key={o.id}><button type="button" className={chosen.has(o.id) ? 'on' : ''} onClick={() => { selectMany(withGroup(o), { kind: 'overlay', id: o.id }); player.pause(); player.seek(l.start + Math.min(1, l.duration / 2)); }}>
            <span className="ellipsis grow">{name}</span><span className="hint num">{clock(l.start)}</span>
          </button></li>;
        })}
      </ul>
    </>
  );
}
