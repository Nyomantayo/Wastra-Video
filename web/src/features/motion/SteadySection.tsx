/** Menghaluskan goyangan rekaman biasa, dan meluruskan lensa serta perspektifnya. */
import { autoCrop } from '../../../../shared/steady.ts';
import { shakeOf } from '../../../../shared/warp.ts';
import type { Clip, Media, Optics, Steady } from '../../../../shared/project.ts';
import { ApplyAll } from '../../inspector/ColorSection.tsx';
import { changeClip } from '../../inspector/change.ts';
import { useApp } from '../../state/app.ts';
import { toastError } from '../../state/ui.ts';
import { Progress, Section, Segmented, Slider, Switch } from '../../ui/kit.tsx';
import { More } from '../common/bits.tsx';
import { Problem } from '../common/tasks.tsx';
import { v2 } from '../common/api.ts';

const TEXT = {
  off: 'Gambar mengikuti semua goyangan tangan.',
  smooth: 'Getaran dan ayunan langkah hilang, tetapi kamera tetap bergerak ke arah yang kamu tuju, seperti memakai gimbal.',
  still: 'Kamera seolah berdiri di tripod. Cocok kalau kamu merekam sambil diam di tempat.',
} as const;
type Change<T> = (patch: Partial<T>, final?: boolean) => void;

/** Isi pengatur penghalus; dipakai klip dan video kecil. */
export function SteadyFields({ steady, media, set }: { steady: Steady; media: Media; set: Change<Steady> }) {
  const job = useApp((s) => s.jobs.find((j) => j.mediaId === media.id && j.type === 'analyze' && j.title.startsWith('Membaca goyangan')));
  const on = steady.mode !== 'off', data = on && media.hasShake ? shakeOf(media.id) : null, crop = steady.crop ?? (data ? autoCrop(data, media.fps, steady) : null);
  const read = () => void v2.steady(media.id).catch(toastError);
  return (
    <>
      <Segmented label="Haluskan goyangan" value={steady.mode} onChange={(mode) => set({ mode })} options={[{ value: 'off', label: 'Mati' }, { value: 'smooth', label: 'Halus', tip: 'Seperti memakai gimbal' }, { value: 'still', label: 'Diam', tip: 'Seperti memakai tripod' }]} />
      <p className="hint">{TEXT[steady.mode]}</p>
      {on && !media.hasShake && (job?.status === 'error' || job?.status === 'cancelled'
        ? <Problem text={job.error ?? 'Goyangan rekaman ini belum selesai dibaca.'} onRetry={read} />
        : <div className="task" role="status"><Progress value={job?.progress ?? 0} /><span className="muted">Membaca goyangan kamera. Cukup sekali untuk rekaman ini.</span></div>)}
      {steady.mode === 'smooth' && <Slider label="Kekuatan" hint="Kecil = hanya getaran, besar = kamera meluncur lurus" value={steady.amount} min={0} max={1} step={0.05} mul={100} unit="%" onChange={(amount, f) => set({ amount }, f)} />}
      {on && media.hasShake && <More>
        <Switch label="Potong tepi secukupnya" hint="Gambar perlu sedikit diperbesar supaya tepinya tidak terlihat kosong" checked={steady.crop === null} onChange={(v) => set({ crop: v ? null : crop ?? 0.1 })} />
        {steady.crop !== null && <Slider label="Tepi yang dipotong" hint="Makin besar makin halus, tetapi gambarnya makin dekat" value={steady.crop} min={0.02} max={0.4} step={0.01} mul={100} unit="%" onChange={(v, f) => set({ crop: v }, f)} />}
        {crop !== null && <p className="hint">Gambar diperbesar {(1 / (1 - crop)).toFixed(2).replace('.', ',')}×.</p>}
      </More>}
    </>
  );
}
export function SteadySection({ clip, media }: { clip: Clip; media: Media }) {
  const { steady } = clip, set = changeClip(clip.id), title = { off: undefined, smooth: 'halus', still: 'diam' }[steady.mode];
  return (
    <Section title="Haluskan goyangan" aside={title} open={steady.mode !== 'off'}>
      <SteadyFields steady={steady} media={media} set={(p, f) => set({ steady: p }, f)} />
      {steady.mode !== 'off' && <ApplyAll label="Haluskan semua klip" patch={{ steady: { mode: steady.mode, amount: steady.amount, crop: steady.crop } }} />}
    </Section>
  );
}

export function OpticsFields({ optics, set }: { optics: Optics; set: Change<Optics> }) {
  return (
    <>
      <Slider label="Lengkung lensa" hint="Naikkan bila garis lurus di tepi gambar melengkung ke luar, seperti pada kamera aksi" value={optics.barrel} min={-1} max={1} mul={100} origin={0} onChange={(barrel, f) => set({ barrel }, f)} />
      <Slider label="Perspektif tegak" hint="Menegakkan gedung yang direkam dari bawah" value={optics.tiltY} min={-1} max={1} mul={100} origin={0} onChange={(tiltY, f) => set({ tiltY }, f)} />
      <Slider label="Perspektif mendatar" hint="Meluruskan dinding atau papan yang direkam dari samping" value={optics.tiltX} min={-1} max={1} mul={100} origin={0} onChange={(tiltX, f) => set({ tiltX }, f)} />
    </>
  );
}
export function OpticsSection({ clip }: { clip: Clip }) {
  const { optics } = clip, set = changeClip(clip.id), used = !!(optics.barrel || optics.tiltX || optics.tiltY);
  return (
    <Section title="Lensa dan perspektif" aside={used ? 'dibetulkan' : undefined} open={false}>
      <OpticsFields optics={optics} set={(p, f) => set({ optics: p }, f)} />
      {used && <ApplyAll label="Pakai di semua klip" patch={{ optics }} />}
    </Section>
  );
}
