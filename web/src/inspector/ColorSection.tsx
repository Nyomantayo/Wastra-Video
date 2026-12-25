import { useEffect, useRef } from 'react';
import { ColorPlus, Grade, LOOKS, type Clip } from '../../../shared/project.ts';
import { player, usePlayback } from '../engine/player.ts';
import { More } from '../features/common/bits.tsx';
import { commit, useEditor } from '../state/editor.ts';
import { toast } from '../state/ui.ts';
import { Button, Section, Slider } from '../ui/kit.tsx';
import { changeClip, type ClipPatch } from './change.ts';

const NEUTRAL = Grade.parse({}), KEYS = Object.keys(NEUTRAL) as (keyof Grade)[];
const LOOK_LIST = Object.entries(LOOKS).map(([id, l]) => ({ id, label: l.label, grade: { ...NEUTRAL, ...l.grade }, color: ColorPlus.parse(l.color ?? {}) }));
const PLAIN = ColorPlus.parse({});
/** Filter siap pakai yang sedang dipakai; LUT pilihan pengguna tidak ikut dihitung. */
export const lookOf = (g: Grade, c: ColorPlus = PLAIN) => LOOK_LIST.find((l) => KEYS.every((k) => Math.abs(l.grade[k] - g[k]) < 0.005) && JSON.stringify({ ...c, lut: null }) === JSON.stringify(l.color));

export function ColorSection({ clip }: { clip: Clip }) {
  const g = clip.grade, set = changeClip(clip.id), put = (p: Partial<Grade>, final: boolean) => set({ grade: p }, final);
  return (
    <Section title="Warna" aside={lookOf(g, clip.color)?.label ?? 'diatur sendiri'} open={false}>
      <LookStrip clip={clip} />
      <Slider label="Terang" value={g.exposure} min={0.4} max={2} mul={100} unit="%" origin={1} onChange={(exposure, f) => put({ exposure }, f)} />
      <Slider label="Kontras" value={g.contrast} min={0.5} max={2} mul={100} unit="%" origin={1} onChange={(contrast, f) => put({ contrast }, f)} />
      <Slider label="Kepekatan warna" value={g.saturation} min={0} max={2} mul={100} unit="%" origin={1} onChange={(saturation, f) => put({ saturation }, f)} />
      <Slider label="Dingin/hangat" value={g.temperature} min={-1} max={1} mul={100} origin={0} onChange={(temperature, f) => put({ temperature }, f)} />
      <More>
        <Slider label="Bagian terang" hint="Ke kiri menyelamatkan langit yang terlalu putih" value={g.highlights} min={-1} max={1} mul={100} origin={0} onChange={(highlights, f) => put({ highlights }, f)} />
        <Slider label="Bagian gelap" hint="Ke kanan memunculkan detail di tempat gelap" value={g.shadows} min={-1} max={1} mul={100} origin={0} onChange={(shadows, f) => put({ shadows }, f)} />
        <Slider label="Hijau/magenta" value={g.tint} min={-1} max={1} mul={100} origin={0} onChange={(tint, f) => put({ tint }, f)} />
        <Slider label="Ketajaman" value={g.sharpness} min={0} max={1} mul={100} unit="%" origin={0} onChange={(sharpness, f) => put({ sharpness }, f)} />
        <Slider label="Pudar seperti film" value={g.fade} min={0} max={1} mul={100} unit="%" origin={0} onChange={(fade, f) => put({ fade }, f)} />
        <Slider label="Tepi gelap" value={g.vignette} min={0} max={1} mul={100} unit="%" origin={0} onChange={(vignette, f) => put({ vignette }, f)} />
        <Slider label="Kurangi bintik" value={clip.denoise} min={0} max={1} mul={100} unit="%" origin={0} onChange={(denoise, f) => set({ denoise }, f)} />
        {clip.denoise > 0 && <p className="hint">Pengurangan bintik baru terlihat di hasil ekspor.</p>}
      </More>
      <ApplyAll label="Pakai warna ini di semua klip" patch={{ grade: g, color: clip.color, denoise: clip.denoise }} />
    </Section>
  );
}

/** Filter siap pakai, digambar dari frame yang sedang tampil supaya hasilnya langsung terbayang. */
function LookStrip({ clip }: { clip: Clip }) {
  const root = useRef<HTMLDivElement>(null), time = usePlayback((s) => s.time), playing = usePlayback((s) => s.playing), now = lookOf(clip.grade, clip.color);
  useEffect(() => {
    if (playing) return;
    const timer = setTimeout(() => {
      const list = [...root.current!.querySelectorAll('canvas')];
      player.swatches(clip.id, list.map((c, i) => ({ ctx: c.getContext('2d')!, grade: LOOK_LIST[i]!.grade, color: { ...LOOK_LIST[i]!.color, lut: clip.color.lut } })));
    }, 220);
    return () => clearTimeout(timer);
  }, [clip.id, clip.camera, clip.color.lut, time, playing]);
  return (
    <div className="looks" ref={root} role="group" aria-label="Filter warna">
      {LOOK_LIST.map((l) => <button key={l.id} type="button" aria-pressed={l === now} onClick={() => changeClip(clip.id)({ grade: l.grade, color: { ...l.color, lut: clip.color.lut } })}><canvas width={160} height={90} /><span>{l.label}</span></button>)}
    </div>
  );
}

export function ApplyAll({ label, patch }: { label: string; patch: ClipPatch }) {
  const clips = useEditor((s) => s.project!.clips);
  if (clips.length < 2) return null;
  return <Button size="small" tone="ghost" onClick={() => { commit(clips.map((c) => ({ op: 'clip.update', id: c.id, patch }))); toast(`Diterapkan ke ${clips.length} klip`); }}>{label}</Button>;
}
