/** Pengatur warna yang sama untuk klip, seluruh video, grup, video kecil, dan gambar. */
import { useMemo, type ReactNode } from 'react';
import { colorFn, gradeRgb, plainColor } from '../../../../shared/color.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import { Grade, type ClipGroup, type ColorPlus, type Master } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { PlusParts } from '../../inspector/ColorPlusSection.tsx';
import { currentClip, useCurrentClip } from '../../lib/actions.ts';
import { commit, setDraft } from '../../state/editor.ts';
import { Button, Slider, Switch } from '../../ui/kit.tsx';
import { More } from '../common/bits.tsx';
import { StylePicker, type Draw } from './StylePicker.tsx';
import { PLAIN, type Look } from './styles.ts';

type LayerPatch = Extract<OpInput, { op: 'group.update' }>['patch'] & Extract<OpInput, { op: 'project.update' }>['master'];

/** Empat pengatur yang paling sering dipakai, sisanya tersembunyi. */
export function GradeSliders({ g, put, plain, children }: { g: Grade; put: (p: Partial<Grade>, final: boolean) => void; /** tanpa ketajaman dan tepi gelap */ plain?: boolean; children?: ReactNode }) {
  return (
    <>
      <Slider label="Terang" value={g.exposure} min={0.4} max={2} mul={100} unit="%" origin={1} onChange={(exposure, f) => put({ exposure }, f)} />
      <Slider label="Kontras" value={g.contrast} min={0.5} max={2} mul={100} unit="%" origin={1} onChange={(contrast, f) => put({ contrast }, f)} />
      <Slider label="Kepekatan warna" value={g.saturation} min={0} max={2} mul={100} unit="%" origin={1} onChange={(saturation, f) => put({ saturation }, f)} />
      <Slider label="Dingin/hangat" value={g.temperature} min={-1} max={1} mul={100} origin={0} onChange={(temperature, f) => put({ temperature }, f)} />
      <More>
        <Slider label="Bagian terang" hint="Ke kiri menyelamatkan langit yang terlalu putih" value={g.highlights} min={-1} max={1} mul={100} origin={0} onChange={(highlights, f) => put({ highlights }, f)} />
        <Slider label="Bagian gelap" hint="Ke kanan memunculkan detail di tempat gelap" value={g.shadows} min={-1} max={1} mul={100} origin={0} onChange={(shadows, f) => put({ shadows }, f)} />
        <Slider label="Hijau/magenta" value={g.tint} min={-1} max={1} mul={100} origin={0} onChange={(tint, f) => put({ tint }, f)} />
        <Slider label="Pudar seperti film" value={g.fade} min={0} max={1} mul={100} unit="%" origin={0} onChange={(fade, f) => put({ fade }, f)} />
        {!plain && <Slider label="Ketajaman" value={g.sharpness} min={0} max={1} mul={100} unit="%" origin={0} onChange={(sharpness, f) => put({ sharpness }, f)} />}
        {!plain && <Slider label="Tepi gelap" value={g.vignette} min={0} max={1} mul={100} unit="%" origin={0} onChange={(vignette, f) => put({ vignette }, f)} />}
        {children}
      </More>
    </>
  );
}

const isPlain = (l: Look) => plainColor(l.color) && JSON.stringify(l.grade) === JSON.stringify(PLAIN.grade);

/** Satu lapisan warna bersama: seluruh video, atau satu grup klip. */
function LayerEditor({ layer, id, ops }: { layer: Master | ClipGroup; id: 'master' | string; ops: (patch: LayerPatch) => OpInput[] }) {
  const put = (patch: LayerPatch, final = true) => { if (final) commit(ops(patch)); else setDraft(ops(patch)); }, here = useCurrentClip(), look: Look = layer;
  const draw: Draw = (items) => { const c = currentClip(); return c ? player.swatches(c.clip.id, items, id) : false; };
  return (
    <>
      <StylePicker now={look} fresh={`${here?.clip.id}:${JSON.stringify(here?.clip.grade)}`} draw={draw} amount={layer.amount} onAmount={(amount, f) => put({ amount }, f)} onPick={(l, name, f) => put({ grade: l.grade, color: l.color, ...(id === 'master' ? { name } : {}), amount: name ? layer.amount || 1 : 1 }, f)} />
      <GradeSliders g={layer.grade} put={(grade, f) => put({ grade }, f)} />
      <More label="Warna lanjutan"><PlusParts value={layer.color} put={(color, f = true) => put({ color }, f)} /></More>
      {!isPlain(look) && <Button size="small" tone="ghost" onClick={() => put({ ...PLAIN, amount: 1, ...(id === 'master' ? { name: '' } : {}) })}>Kembalikan ke semula</Button>}
    </>
  );
}

export function MasterEditor({ master }: { master: Master }) {
  const ops = (patch: NonNullable<Extract<OpInput, { op: 'project.update' }>['master']>): OpInput[] => [{ op: 'project.update', master: patch }];
  return (
    <>
      <p className="hint">Satu suasana untuk semua klip, dipasang di atas warna tiap klip. Warna yang sudah kamu atur per klip tetap ada.</p>
      <LayerEditor layer={master} id="master" ops={ops} />
      <Switch label="Ikut mewarnai video kecil" checked={master.small} onChange={(small) => commit(ops({ small }))} />
    </>
  );
}
export function GroupEditor({ group }: { group: ClipGroup }) {
  return <LayerEditor layer={group} id={group.id} ops={(patch) => [{ op: 'group.update', id: group.id, patch }]} />;
}

/** Warna untuk video kecil dan gambar tempelan; contoh gayanya dihitung dari satu gambar biasa. */
export function OverlayLook({ look, src, set }: { look: Look; src: string; set: (patch: { grade?: Grade; tone?: ColorPlus }, final?: boolean) => void }) {
  const draw = useMemo((): Draw => {
    let shot: Promise<ImageData | null> | null = null;
    // Contohnya kecil, jadi cukup dihitung biasa dengan rumus yang sama persis dengan hasil akhirnya.
    const load = () => (shot ??= fetch(src).then((r) => (r.ok ? r.blob() : null)).then(async (b) => {
      if (!b) return null;
      const img = await createImageBitmap(b), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!, k = Math.max(96 / img.width, 54 / img.height);
      c.canvas.width = 96; c.canvas.height = 54;
      c.drawImage(img, (96 - img.width * k) / 2, (54 - img.height * k) / 2, img.width * k, img.height * k);
      return c.getImageData(0, 0, 96, 54);
    }).catch(() => null));
    return async (items) => {
      const from = await load();
      if (!from) return;
      for (const { ctx, grade, color } of items) {
        const f = plainColor(color) ? null : colorFn(color, null), out = new ImageData(96, 54), a = from.data, b = out.data;
        for (let i = 0; i < a.length; i += 4) { const g = gradeRgb([a[i]! / 255, a[i + 1]! / 255, a[i + 2]! / 255], grade), c = f ? f(g) : g; b[i] = c[0] * 255; b[i + 1] = c[1] * 255; b[i + 2] = c[2] * 255; b[i + 3] = a[i + 3]!; }
        ctx.canvas.width = 96; ctx.canvas.height = 54;
        ctx.putImageData(out, 0, 0);
      }
    };
  }, [src]);
  return (
    <>
      <StylePicker now={look} fresh={src} draw={draw} onPick={(l, _name, f) => set({ grade: l.grade, tone: l.color }, f)} />
      <GradeSliders g={look.grade} plain put={(p, f) => set({ grade: { ...look.grade, ...p } }, f)} />
      <More label="Warna lanjutan"><PlusParts value={look.color} put={(patch, f = true) => { const c = patch as Partial<ColorPlus>; set({ tone: { ...look.color, ...c, curves: { ...look.color.curves, ...c.curves }, wheels: { ...look.color.wheels, ...c.wheels } } }, f); }} /></More>
    </>
  );
}
export const overlayAside = (l: Look) => (isPlain(l) ? undefined : 'diatur');
