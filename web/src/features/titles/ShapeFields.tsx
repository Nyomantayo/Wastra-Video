import { FlipHorizontal2, FlipVertical2 } from 'lucide-react';
import { MOTIF_LABELS } from '../../../../shared/motif.ts';
import { BLENDS, CUTOUTS, MOTIFS, SHAPES, type Blend, type ImageOverlay, type Overlay, type ShapeOverlay, type VideoOverlay } from '../../../../shared/project.ts';
import { isStroke, MASK_LABELS, SHAPE_LABELS } from '../../../../shared/shapes.ts';
import { poseNow, putPose } from '../../lib/overlay-keys.ts';
import { ColorField, IconButton, Section, Segmented, Slider, Switch } from '../../ui/kit.tsx';
import { QrInspector } from '../qr/QrForm.tsx';
import { RouteInspector } from '../rute/RouteInspector.tsx';
import { Choices } from './AnimFields.tsx';
import type { SetOverlay } from './fields.ts';

const NONE: string[] = [], POINTED = new Set(['star', 'polygon', 'burst']), ROUND = new Set(['rect', 'bubble', 'spotlight', 'frame']), SPECIAL = new Set(['qr', 'route', 'profile']);

export function ShapeFields({ o, set }: { o: ShapeOverlay; set: SetOverlay }) {
  if (o.shape === 'qr') return <QrInspector key={o.id} o={o} set={set} />;
  if (o.shape === 'route' || o.shape === 'profile') return <RouteInspector key={o.id} o={o} set={set} />;
  const stroke = isStroke(o.shape), line = o.shape === 'line' || o.shape === 'arrow', spot = o.shape === 'spotlight', solid = !stroke;
  return (
    <>
      <Section title="Bentuk">
        <select className="field" aria-label="Jenis bentuk" value={o.shape} onChange={(e) => { const shape = e.target.value as ShapeOverlay['shape']; set({ shape, ...(isStroke(shape) && !o.stroke && { stroke: o.fill ?? '#f2b632', strokeWidth: Math.max(o.strokeWidth, 0.014) }), ...(!isStroke(shape) && !o.fill && { fill: o.stroke ?? '#f2b632' }) }); }}>{SHAPES.filter((s) => !SPECIAL.has(s)).map((s) => <option key={s} value={s}>{SHAPE_LABELS[s]}</option>)}</select>
        <Slider label={line ? 'Panjang' : 'Lebar'} value={o.width} min={0.02} max={Math.max(1.8, o.width)} step={0.005} mul={100} onChange={(width, f) => set({ width }, f)} />
        {!line && <Slider label="Tinggi" value={o.height} min={0.005} max={Math.max(1.8, o.height)} step={0.005} mul={100} onChange={(height, f) => set({ height }, f)} />}
        {line && <Slider label="Lengkungan" value={o.bend} min={-1} max={1} step={0.01} mul={100} origin={0} onChange={(bend, f) => set({ bend }, f)} />}
        {o.shape === 'arrow' && <Segmented label="Kepala panah" value={o.heads} onChange={(heads) => set({ heads })} options={[{ value: 'end', label: 'Satu' }, { value: 'both', label: 'Dua' }, { value: 'none', label: 'Tanpa' }]} />}
        {POINTED.has(o.shape) && <Slider label="Jumlah sudut" value={o.points} min={3} max={o.shape === 'burst' ? 40 : 12} step={1} onChange={(points, f) => set({ points }, f)} />}
        {ROUND.has(o.shape) && <Slider label="Sudut membulat" value={o.radius} min={0} max={0.5} step={0.005} mul={200} unit="%" onChange={(radius, f) => set({ radius }, f)} />}
        {spot && <Slider label="Tepi memudar" value={o.soft} min={0} max={1} mul={100} unit="%" onChange={(soft, f) => set({ soft }, f)} />}
        {(o.shape === 'progress' || o.shape === 'ring') && <Segmented label="Mengikuti" value={o.of} onChange={(of) => set({ of })} options={[{ value: 'project', label: 'Seluruh video' }, { value: 'overlay', label: 'Lama tampilnya' }]} />}
        {o.shape === 'bubble' && <><Slider label="Ujung balon mendatar" value={o.tail.x} min={-1} max={1} step={0.01} mul={100} origin={0} onChange={(x, f) => set({ tail: { x, y: o.tail.y } }, f)} /><Slider label="Ujung balon tegak" value={o.tail.y} min={-1.5} max={1.5} step={0.01} mul={100} origin={0} onChange={(y, f) => set({ tail: { x: o.tail.x, y } }, f)} /></>}
      </Section>
      {solid && <Section title={spot ? 'Sekelilingnya' : 'Isi'}>
        {!spot && <Switch label="Bentuk terisi warna" checked={o.fill !== null} onChange={(v) => set({ fill: v ? '#f2b632' : null, ...(!v && !o.stroke && { stroke: '#f2b632' }) })} />}
        {o.fill !== null && <>
          <ColorField label={spot ? 'Warna penggelap' : 'Warna isi'} value={o.fill} onChange={(fill, f) => set({ fill }, f)} />
          <Slider label={spot ? 'Kegelapan' : 'Kepekatan'} value={o.fillOpacity} min={0} max={1} mul={100} unit="%" onChange={(fillOpacity, f) => set({ fillOpacity }, f)} />
          {!spot && <Switch label="Gradasi warna" checked={o.fillTo !== null} onChange={(v) => set({ fillTo: v ? '#7b2ff7' : null })} />}
          {!spot && o.fillTo && <><ColorField label="Warna kedua" value={o.fillTo} swatches={NONE} onChange={(fillTo, f) => set({ fillTo }, f)} /><Slider label="Arah gradasi" value={o.fillAngle} min={0} max={360} step={5} unit="°" onChange={(fillAngle, f) => set({ fillAngle }, f)} /></>}
        </>}
      </Section>}
      <Section title="Garis" open={stroke || o.stroke !== null}>
        {solid && <Switch label="Garis tepi" checked={o.stroke !== null} onChange={(v) => set({ stroke: v ? '#ffffff' : null })} />}
        {o.stroke !== null && <>
          <ColorField label="Warna garis" value={o.stroke} onChange={(c, f) => set({ stroke: c }, f)} />
          <Slider label="Tebal garis" value={o.strokeWidth} min={0.002} max={0.08} step={0.001} mul={1000} onChange={(strokeWidth, f) => set({ strokeWidth }, f)} />
          <Slider label="Putus-putus" value={o.dash} min={0} max={6} step={0.1} digits={1} onChange={(dash, f) => set({ dash }, f)} />
          {!o.dash && <Switch label="Seperti goresan kuas" checked={o.brush} onChange={(brush) => set({ brush })} />}
        </>}
        <Switch label="Bayangan" checked={o.shadow} onChange={(shadow) => set({ shadow })} />
        <Slider label="Kejelasan" value={poseNow(o).opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => putPose(o, { opacity }, f)} />
      </Section>
      {solid && !spot && <Section title="Motif Nusantara" open={o.motif !== null} aside={o.motif ? MOTIF_LABELS[o.motif] : undefined}>
        <Choices label="Motif" value={o.motif ?? 'none'} list={[['none', 'Polos'] as const, ...MOTIFS.map((m) => [m, MOTIF_LABELS[m]] as const)]} onPick={(m) => set({ motif: m === 'none' ? null : m })} />
        {o.motif && <>
          <ColorField label="Warna motif" value={o.motifColor} onChange={(motifColor, f) => set({ motifColor }, f)} />
          <Slider label="Besar motif" value={o.motifSize} min={0.02} max={0.4} step={0.005} mul={100} onChange={(motifSize, f) => set({ motifSize }, f)} />
          <Slider label="Kepekatan motif" value={o.motifOpacity} min={0} max={1} mul={100} unit="%" onChange={(motifOpacity, f) => set({ motifOpacity }, f)} />
        </>}
      </Section>}
    </>
  );
}

/** Potongan bentuk dan cermin untuk gambar dan video kecil. */
export function CutFields({ o, set }: { o: ImageOverlay | VideoOverlay; set: SetOverlay }) {
  const keyed = o.type === 'video' && (o.chroma !== null || o.matte !== null);
  return (
    <>
      {keyed ? <p className="hint">Potongan bentuk tidak dipakai bila latar videonya dihapus.</p> : <Choices label="Potong menjadi" value={o.mask} list={CUTOUTS.map((m) => [m, MASK_LABELS[m]] as const)} first={4} onPick={(mask) => set({ mask, ...(o.type === 'video' && mask !== 'none' && mask !== 'arch' && Math.abs(o.aspect - 1) > 0.01 && { aspect: 1 }) })} />}
      <div className="row">
        <span className="label grow">Cermin</span>
        <IconButton icon={FlipHorizontal2} tip="Cermin kiri kanan" on={o.flipX} onClick={() => set({ flipX: !o.flipX })} />
        <IconButton icon={FlipVertical2} tip="Cermin atas bawah" on={o.flipY} onClick={() => set({ flipY: !o.flipY })} />
      </div>
    </>
  );
}
const BLEND_LABELS: Record<Blend, string> = { normal: 'Biasa', multiply: 'Gelapkan', screen: 'Terangkan', overlay: 'Kontras', add: 'Tambah cahaya', soft: 'Lunak' };
export function BlendSection({ o, set }: { o: Overlay; set: SetOverlay }) {
  return (
    <Section title="Campuran warna" open={o.blend !== 'normal'} aside={o.blend === 'normal' ? undefined : BLEND_LABELS[o.blend]}>
      <Choices label="Cara menyatu dengan gambar di bawahnya" value={o.blend} list={BLENDS.map((b) => [b, BLEND_LABELS[b]] as const)} onPick={(blend) => set({ blend })} />
      <p className="hint">Terangkan cocok untuk cahaya dan api berlatar hitam; Gelapkan untuk coretan berlatar putih.</p>
    </Section>
  );
}
