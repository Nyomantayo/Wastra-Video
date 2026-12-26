import { ImagePlus } from 'lucide-react';
import type { Background } from '../../../shared/project.ts';
import { useApp, whenReady } from '../state/app.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { toastError } from '../state/ui.ts';
import { pickFiles, uploadAll } from '../state/uploads.ts';
import { Button, ColorField, Segmented, Slider } from '../ui/kit.tsx';
import { Thumb } from '../ui/Thumb.tsx';
import type { OpInput } from '../../../shared/ops.ts';

const GRADIENTS: [string, string][] = [['#0f2a35', '#2f9e8f'], ['#e8553f', '#f2b632'], ['#101314', '#4a5a60'], ['#f4e9d8', '#c98f5a'], ['#17324f', '#6db1d9'], ['#26361f', '#a3b76b']];
const FRAMES = [
  { label: 'Penuh', scale: 1, radius: 0 },
  { label: 'Tipis', scale: 0.92, radius: 0.03 },
  { label: 'Sedang', scale: 0.8, radius: 0.05 },
];

/** Pilihan latar: dipakai untuk latar seluruh video dan untuk latar pengganti di belakang orang. */
export function BackgroundFields({ bg, put }: { bg: Background; put: (b: Background, final?: boolean) => void }) {
  const media = useApp((s) => s.media);
  const images = media.filter((m) => m.kind === 'image' && m.status === 'ready' && !m.hidden);
  const pick = (type: Background['type']) => {
    if (type === bg.type) return;
    if (type === 'color') put({ type, color: '#101314' });
    if (type === 'gradient') put({ type, from: GRADIENTS[0]![0], to: GRADIENTS[0]![1], angle: 180 });
    if (type === 'blur') put({ type, amount: 0.6 });
    if (type === 'image') { if (images[0]) put({ type, mediaId: images[0].id }); else void upload(); }
  };
  const upload = async () => {
    const m = (await uploadAll(await pickFiles('.png,.jpg,.jpeg,.webp', false)))[0];
    if (m) await whenReady(m.id).then(() => put({ type: 'image', mediaId: m.id })).catch(toastError);
  };
  return (
    <>
        <Segmented label="Jenis latar" value={bg.type} onChange={pick} options={[{ value: 'blur', label: 'Blur' }, { value: 'color', label: 'Warna' }, { value: 'gradient', label: 'Gradasi' }, { value: 'image', label: 'Gambar' }]} />
        {bg.type === 'blur' && <><Slider label="Kekuatan blur" value={bg.amount} min={0} max={1} mul={100} unit="%" origin={0} onChange={(amount, final) => put({ type: 'blur', amount }, final)} /><p className="hint">Klip itu sendiri dijadikan latar yang lembut.</p></>}
        {bg.type === 'color' && <ColorField label="Warna latar" value={bg.color} onChange={(color, final) => put({ type: 'color', color }, final)} />}
        {bg.type === 'gradient' && <>
          <div className="gradient-grid">{GRADIENTS.map(([from, to]) => <button key={from} type="button" aria-label={`Gradasi ${from} ke ${to}`} aria-pressed={bg.from === from && bg.to === to} style={{ background: `linear-gradient(${bg.angle}deg, ${from}, ${to})` }} onClick={() => put({ ...bg, from, to })} />)}</div>
          <ColorField label="Dari" value={bg.from} swatches={[]} onChange={(from, final) => put({ ...bg, from }, final)} />
          <ColorField label="Ke" value={bg.to} swatches={[]} onChange={(to, final) => put({ ...bg, to }, final)} />
          <Slider label="Arah" value={bg.angle} min={0} max={360} step={1} unit="°" onChange={(angle, final) => put({ ...bg, angle }, final)} />
        </>}
        {bg.type === 'image' && <div className="sticker-grid">{images.map((m) => <button key={m.id} type="button" aria-pressed={bg.mediaId === m.id} aria-label={`Pakai ${m.name}`} onClick={() => put({ type: 'image', mediaId: m.id })}><Thumb media={m} /></button>)}</div>}
        <Button block tone="ghost" icon={ImagePlus} onClick={() => void upload()}>Pakai gambar sendiri</Button>
    </>
  );
}

export function BackgroundPanel() {
  const project = useEditor((s) => s.project!);
  const op = (background: Background): OpInput[] => [{ op: 'project.update', canvas: { background } }];
  const hidden = project.clips.length > 0 && project.clips.every((c) => c.scale >= 0.999 && c.radius === 0 && c.fit === 'cover');
  const frame = FRAMES.find((f) => project.clips.every((c) => Math.abs(c.scale - f.scale) < 0.005 && Math.abs(c.radius - f.radius) < 0.005));
  return (
    <div className="panel">
      <div className="panel-head"><h2>Latar belakang</h2></div>
      <div className="panel-body">
        <p className="hint">Latar terlihat di sekeliling klip saat bingkai klip lebih kecil dari layar.</p>
        <div className="stack" style={{ gap: 6 }}>
          <span className="label">Bingkai semua klip</span>
          <Segmented label="Bingkai semua klip" value={frame?.label ?? null} options={FRAMES.map((f) => ({ value: f.label, label: f.label }))}
            onChange={(v) => { const f = FRAMES.find((x) => x.label === v)!; commit(project.clips.map((c) => ({ op: 'clip.update', id: c.id, patch: { scale: f.scale, radius: f.radius, x: 0, y: 0 } }))); }} />
          {hidden && <p className="hint">Sekarang semua klip memenuhi layar, jadi latarnya tertutup. Pilih Tipis atau Sedang untuk melihatnya.</p>}
        </div>
        <BackgroundFields bg={project.canvas.background} put={(b, final = true) => { if (final) commit(op(b)); else setDraft(op(b)); }} />
      </div>
    </div>
  );
}
