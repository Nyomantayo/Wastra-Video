import { ArrowUpRight, Circle, Eraser, Rotate3d, Sparkles, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { maxFov } from '../../../../shared/camera.ts';
import { THUMB_EXTRA_LABELS, THUMB_EXTRAS, THUMB_PRESET_LABELS, THUMB_PRESETS, type ThumbDesign, type ThumbExtraKind } from '../../../../shared/thumb.ts';
import { Button, ColorField, IconButton, Section, Segmented, Slider, Switch } from '../../ui/kit.tsx';
import { NeedsExtra } from '../setup/ExtraCard.tsx';
import type { View } from './ThumbStage.tsx';

const ICONS = { panah: ArrowUpRight, lingkaran: Circle, 360: Rotate3d, ledakan: Sparkles } as const;
const PLACE: Record<ThumbExtraKind, { x: number; y: number; size: number }> = { panah: { x: 0.52, y: 0.4, size: 0.32 }, lingkaran: { x: 0.68, y: 0.5, size: 0.4 }, 360: { x: 0.91, y: 0.15, size: 0.2 }, ledakan: { x: 0.88, y: 0.2, size: 0.28 } };
type Subject = NonNullable<ThumbDesign['subject']>;

export function ThumbPanel({ d, look, erasing, onErase, onChange }: { d: ThumbDesign; look: View | null; erasing: boolean; onErase: (on: boolean) => void; onChange: (patch: Partial<ThumbDesign>) => void }) {
  const [ready, setReady] = useState<boolean | null>(null), s = d.subject, none = d.preset === 'tanpa';
  const check = () => void fetch('/api/matte').then((r) => r.json()).then((r: { ready: boolean }) => setReady(r.ready), () => setReady(false));
  useEffect(check, []);
  const person = (p: Partial<Subject>) => onChange({ subject: { model: 'orang', x: 0, y: 0, scale: 1, outline: '#ffffff', front: false, ...s, ...p } });
  return (
    <div className="thumb-panel">
      <Section title="Tulisan">
        <div className="chip-grid two" role="group" aria-label="Gaya tulisan">{THUMB_PRESETS.map((p) => <button key={p} type="button" aria-pressed={d.preset === p} onClick={() => onChange({ preset: p, move: { x: 0, y: 0 } })}>{THUMB_PRESET_LABELS[p]}</button>)}</div>
        {!none && <>
          <textarea className="field" rows={2} maxLength={100} aria-label="Tulisan besar" placeholder="Contoh: Air terjun tersembunyi" value={d.title} onChange={(e) => onChange({ title: e.target.value })} />
          <input className="field" maxLength={60} aria-label="Tulisan kecil" placeholder={d.preset === 'tempat' ? 'Contoh: Bangli, Bali' : 'Tulisan kecil (boleh kosong)'} value={d.sub} onChange={(e) => onChange({ sub: e.target.value })} />
          <p className="hint">Apit kata dengan *bintang* untuk mewarnainya. Seret tulisannya di gambar untuk memindahkannya.</p>
          <ColorField label={d.preset === 'tempel' ? 'Warna pita' : 'Warna sorotan'} value={d.accent} onChange={(accent) => onChange({ accent })} />
          <Slider label="Besar tulisan" value={d.scale} min={0.4} max={2} step={0.01} mul={100} unit="%" origin={1} onChange={(scale) => onChange({ scale })} />
        </>}
      </Section>
      <Section title="Gambar">
        <Slider label="Warna menyala" value={d.vivid} min={0} max={1} mul={100} unit="%" origin={0.35} onChange={(vivid) => onChange({ vivid })} />
        {look ? <Slider label="Lebar pandangan" value={look.fov} min={35} max={Math.min(150, maxFov(look.lens))} step={1} unit="°" onChange={(fov, f) => { if (f) onChange({ view: { ...look, fov }, erase: [] }); }} /> : null}
        <Slider label="Perbesar" hint="Potong bagian pinggir yang mengganggu, lalu geser gambarnya" value={d.crop.zoom} min={1} max={3} step={0.01} mul={100} unit="%" onChange={(zoom) => onChange({ crop: { ...d.crop, zoom } })} />
        <div className="row">
          <Button size="small" icon={Eraser} aria-pressed={erasing} tone={erasing ? 'primary' : undefined} onClick={() => onErase(!erasing)}>Hapus benda</Button>
          {d.erase.length > 0 && <Button size="small" tone="ghost" icon={Undo2} onClick={() => onChange({ erase: d.erase.slice(0, -1) })}>Kembalikan</Button>}
        </div>
        {(erasing || d.erase.length > 0) && <p className="hint">{erasing ? 'Seret membentuk lonjong yang menutup bendanya beserta bayangannya.' : 'Bekasnya diisi dari gambar di sekitarnya. Paling rapi untuk benda kecil di atas jalan, tembok, langit, atau daun.'}</p>}
      </Section>
      <Section title="Orang di depan latar" aside={s ? 'aktif' : undefined}>
        {ready === false ? <NeedsExtra id="matte" onReady={check} /> : <>
          <Switch label="Pisahkan dari latar" hint="Memberi garis tepi dan membuat latarnya bisa diburamkan" checked={!!s} onChange={(v) => (v ? person({}) : onChange({ subject: null, back: 'asli' }))} />
          {s && <>
            <Segmented label="Yang dipisahkan" value={s.model} onChange={(model) => person({ model })} options={[{ value: 'orang', label: 'Orang' }, { value: 'teliti', label: 'Benda lain' }]} />
            <Segmented label="Latar" value={d.back} onChange={(back) => onChange({ back })} options={[{ value: 'asli', label: 'Asli' }, { value: 'buram', label: 'Buram' }, { value: 'gelap', label: 'Gelap' }, { value: 'warna', label: 'Warna' }]} />
            {d.back === 'warna' && <ColorField label="Warna latar" value={d.backColor} onChange={(backColor) => onChange({ backColor })} />}
            <Slider label="Besarnya" value={s.scale} min={0.3} max={3} step={0.01} mul={100} unit="%" origin={1} onChange={(scale) => person({ scale })} />
            <Switch label="Garis tepi" checked={s.outline !== null} onChange={(v) => person({ outline: v ? '#ffffff' : null })} />
            {s.outline && <ColorField label="Warna garis" value={s.outline} onChange={(outline) => person({ outline })} />}
            {!none && <Switch label="Berdiri di depan tulisan" checked={s.front} onChange={(front) => person({ front })} />}
          </>}
        </>}
      </Section>
      <Section title="Tanda" aside={d.extras.length || undefined}>
        <div className="chip-grid two" role="group" aria-label="Tambah tanda">{THUMB_EXTRAS.map((k) => { const Icon = ICONS[k]; return <button key={k} type="button" disabled={d.extras.length >= 6} onClick={() => onChange({ extras: [...d.extras, { kind: k, turn: 0, ...PLACE[k] }] })}><Icon size={14} />{THUMB_EXTRA_LABELS[k]}</button>; })}</div>
        {d.extras.map((e, i) => { const put = (p: Partial<typeof e>) => onChange({ extras: d.extras.map((x, k) => (k === i ? { ...x, ...p } : x)) }); return (
          <div key={i} className="thumb-extra">
            <span className="label">{THUMB_EXTRA_LABELS[e.kind]}</span><IconButton icon={Trash2} size={13} tip="Hapus tanda ini" onClick={() => onChange({ extras: d.extras.filter((_, k) => k !== i) })} />
            <Slider label="Besarnya" value={e.size} min={0.05} max={1} step={0.005} mul={100} onChange={(size) => put({ size })} />
            {e.kind === 'panah' && <Slider label="Arahnya" value={e.turn} min={-180} max={180} step={1} unit="°" origin={0} onChange={(turn) => put({ turn })} />}
          </div>
        ); })}
      </Section>
    </div>
  );
}
