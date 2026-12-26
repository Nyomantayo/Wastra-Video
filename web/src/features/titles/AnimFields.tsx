import { useState } from 'react';
import type { Overlay, TEXT_ANIMS, TEXT_LOOPS, TextOverlay } from '../../../../shared/project.ts';
import { plainLetters } from '../../../../shared/letters.ts';
import { player } from '../../engine/player.ts';
import { Button, ColorField, Section, Segmented, Slider } from '../../ui/kit.tsx';
import type { SetOverlay } from './fields.ts';

type Anim = Overlay['animIn'];
const ANIMS: [Anim, string][] = [['none', 'Tanpa'], ['fade', 'Pudar'], ['slide-up', 'Naik'], ['slide-left', 'Geser'], ['pop', 'Memantul'], ['zoom', 'Zoom'], ['blur', 'Buram'], ['wipe', 'Sapu'], ['slide-down', 'Turun'], ['slide-right', 'Geser kanan'], ['fly-up', 'Terbang atas'], ['fly-down', 'Terbang bawah'], ['fly-left', 'Terbang kiri'], ['fly-right', 'Terbang kanan'], ['drop', 'Jatuh'], ['spin', 'Berputar'], ['flip', 'Kibas'], ['swing', 'Ayun'], ['grow', 'Melebar']];
const LOOPS: [Overlay['loop'], string][] = [['none', 'Diam'], ['pulse', 'Denyut'], ['heartbeat', 'Detak'], ['float', 'Melayang'], ['sway', 'Goyang'], ['shake', 'Getar'], ['spin', 'Putar terus'], ['blink', 'Berkedip']];
const LETTER_ANIMS: [(typeof TEXT_ANIMS)[number], string][] = [['none', 'Tanpa'], ['type', 'Mesin tik'], ['fade', 'Pudar'], ['rise', 'Naik'], ['drop', 'Jatuh'], ['pop', 'Memantul'], ['blur', 'Buram'], ['slide', 'Geser'], ['flip', 'Kibas'], ['spin', 'Putar'], ['reveal', 'Tersingkap']];
const LETTER_LOOPS: [(typeof TEXT_LOOPS)[number], string][] = [['none', 'Diam'], ['wave', 'Gelombang'], ['shake', 'Getar'], ['pulse', 'Denyut'], ['blink', 'Berkedip'], ['sweep', 'Kilau lewat'], ['karaoke', 'Karaoke']];

/** Deretan pilihan; yang jarang dipakai disembunyikan sampai diminta, kecuali sedang terpilih. */
export function Choices<T extends string>({ label, value, list, first = list.length, onPick }: { label: string; value: T; list: readonly (readonly [T, string])[]; first?: number; onPick: (v: T) => void }) {
  const [all, setAll] = useState(false), shown = all ? list : list.filter(([v], i) => i < first || v === value);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="label">{label}</span>
      <div className="chip-grid" role="group" aria-label={label}>{shown.map(([v, name]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{name}</button>)}</div>
      {shown.length < list.length && <Button size="small" tone="ghost" onClick={() => setAll(true)}>Tampilkan semua ({list.length})</Button>}
    </div>
  );
}
/** Putar sebentar supaya animasinya langsung terlihat. */
export function watch(from: number, to: number) {
  player.pause();
  player.seek(Math.max(0, from));
  player.play(Math.min(to, player.duration));
}

/** Animasi muncul, hilang, dan selama tampil. Teks bisa bergerak utuh, atau per huruf, kata, dan baris. */
export function AnimSection({ o, set }: { o: Overlay; set: SetOverlay }) {
  const text = o.type === 'text' ? o : null, [part, setPart] = useState<'all' | TextOverlay['letters']['by']>(text && !plainLetters(text.letters) ? text.letters.by : 'all'), l = text?.letters, small = l && part !== 'all';
  const end = o.start + o.duration, active = [o.animIn, o.animOut].some((a) => a !== 'none') || o.loop !== 'none' || (l && !plainLetters(l));
  const letters = (patch: Partial<TextOverlay['letters']>, final = true) => set({ letters: patch }, final);
  const mode = (next: typeof part) => {
    setPart(next);
    if (!text || !l) return;
    if (next === 'all') { if (!plainLetters(l)) set({ letters: { in: 'none', out: 'none', loop: 'none' }, animIn: o.animIn === 'none' ? 'fade' : o.animIn }); return; }
    // Seluruh teks tidak ikut beranimasi supaya gerak hurufnya terlihat jelas.
    if (plainLetters(l)) { set({ animIn: 'none', letters: { by: next, in: 'rise' } }); watch(o.start - 0.2, o.start + l.inTime + 0.6); } else letters({ by: next });
  };
  const shapes = o.type === 'shape' ? [...ANIMS.slice(0, 1), ['draw', 'Digambar'] as [Anim, string], ...ANIMS.slice(1)] : ANIMS;
  return (
    <Section title="Animasi" open={false} aside={active ? undefined : 'tidak ada'}>
      {text && <Segmented label="Yang bergerak" value={part} onChange={mode} options={[{ value: 'all', label: 'Utuh' }, { value: 'letter', label: 'Huruf' }, { value: 'word', label: 'Kata' }, { value: 'line', label: 'Baris' }]} />}
      {small ? <>
        <Choices label="Saat muncul" value={l.in} list={LETTER_ANIMS} onPick={(v) => { letters({ in: v }); if (v !== 'none') watch(o.start - 0.2, o.start + l.inTime + 0.6); }} />
        {l.in !== 'none' && <Slider label="Lama muncul" value={l.inTime} min={0.1} max={Math.max(4, l.inTime)} step={0.05} digits={2} unit=" dtk" onChange={(inTime, f) => letters({ inTime }, f)} />}
        <Choices label="Saat hilang" value={l.out} list={LETTER_ANIMS} first={6} onPick={(v) => { letters({ out: v }); if (v !== 'none') watch(end - l.outTime - 0.6, end + 0.2); }} />
        {l.out !== 'none' && <Slider label="Lama hilang" value={l.outTime} min={0.1} max={Math.max(3, l.outTime)} step={0.05} digits={2} unit=" dtk" onChange={(outTime, f) => letters({ outTime }, f)} />}
        <Choices label="Selama tampil" value={l.loop} list={LETTER_LOOPS} onPick={(v) => { letters({ loop: v }); if (v !== 'none') watch(o.start + l.inTime * (v === 'karaoke' ? 0 : 1), o.start + l.inTime + 3); }} />
        {l.loop !== 'none' && l.loop !== 'karaoke' && <Slider label="Lama satu putaran" value={l.loopTime} min={0.2} max={6} step={0.1} digits={1} unit=" dtk" onChange={(loopTime, f) => letters({ loopTime }, f)} />}
        {(l.loop === 'sweep' || l.loop === 'karaoke') && <ColorField label="Warna sapuan" value={l.color} onChange={(color, f) => letters({ color }, f)} />}
      </> : <>
        <Choices label="Saat muncul" value={o.animIn} list={shapes} first={9} onPick={(animIn) => { set({ animIn }); if (animIn !== 'none') watch(o.start - 0.3, o.start + o.animInTime + 0.6); }} />
        {o.animIn !== 'none' && <Slider label="Lama muncul" value={o.animInTime} min={0.1} max={Math.max(3, o.animInTime)} step={0.05} digits={2} unit=" dtk" onChange={(animInTime, f) => set({ animInTime }, f)} />}
        <Choices label="Saat hilang" value={o.animOut} list={shapes} first={6} onPick={(animOut) => { set({ animOut }); if (animOut !== 'none') watch(end - o.animOutTime - 0.6, end + 0.3); }} />
        {o.animOut !== 'none' && <Slider label="Lama hilang" value={o.animOutTime} min={0.1} max={Math.max(3, o.animOutTime)} step={0.05} digits={2} unit=" dtk" onChange={(animOutTime, f) => set({ animOutTime }, f)} />}
        <Choices label="Selama tampil" value={o.loop} list={LOOPS} onPick={(loop) => { set({ loop }); if (loop !== 'none') watch(o.start + o.animInTime, o.start + o.animInTime + 3); }} />
        {o.loop !== 'none' && <Slider label="Lama satu putaran" value={o.loopTime} min={0.2} max={Math.max(8, o.loopTime)} step={0.1} digits={1} unit=" dtk" onChange={(loopTime, f) => set({ loopTime }, f)} />}
      </>}
    </Section>
  );
}
