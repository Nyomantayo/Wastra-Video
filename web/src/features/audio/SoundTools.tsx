/** Pengatur suara yang sama untuk klip, musik, voice over, dan video kecil: volume, titik volume, preset, dan pengaturan lanjutan. */
import { AudioLines, Trash2 } from 'lucide-react';
import { SOUND_PRESETS } from '../../../../shared/dsp.ts';
import { AudioFx, type Clip, type Media, type VolumeKey } from '../../../../shared/project.ts';
import { keyNear, keyVolume, withKey } from '../../../../shared/sound.ts';
import { Button, Segmented, Slider } from '../../ui/kit.tsx';
import { More } from '../common/bits.tsx';
import { useTracks } from './sound.ts';

export interface Heard { volume: number; volumeKeys: VolumeKey[]; audioFx: AudioFx; enhance: Clip['audioEnhance']; audioMix: number[] }
export type Put = (patch: Partial<Omit<Heard, 'audioFx'>> & { audioFx?: Partial<AudioFx> }, final?: boolean) => void;

const PLAIN = AudioFx.parse({});
const comma = (v: number) => v.toFixed(1).replace('.', ',');
/** Preset yang sedang terpasang. Arah kiri-kanan tidak termasuk, supaya mengganti preset tidak memindahkan suaranya. */
const presetOf = (h: Heard) => Object.entries(SOUND_PRESETS).find(([, p]) => (p.enhance ?? 'none') === h.enhance && (Object.keys(PLAIN) as (keyof AudioFx)[]).every((k) => k === 'pan' || Math.abs(h.audioFx[k] - (p.fx[k] ?? PLAIN[k])) < 1e-6))?.[0];
/** Hz dengan langkah yang terasa rata di telinga; 0 di ujung = mati. */
const pitchScale = (off: 'low' | 'high') => ({
  to: (hz: number) => (hz <= 0 ? (off === 'low' ? 0 : 1) : Math.log(hz / 20) / Math.log(1000)),
  from: (x: number) => (off === 'low' ? x < 0.02 : x > 0.98) ? 0 : Math.round(20 * 1000 ** x),
});
const LOW = pitchScale('low'), HIGH = pitchScale('high');

/** `at` = detik sumber di playhead; null = playhead di luar item ini. */
export function VolumeFields({ h, put, at }: { h: Heard; put: Put; at: number | null }) {
  const keys = h.volumeKeys, here = at === null ? undefined : keyNear(keys, at), now = at === null ? 1 : keyVolume(keys, at);
  return (
    <>
      <Slider label={keys.length ? 'Volume seluruhnya' : 'Volume'} value={h.volume} min={0} max={3} mul={100} unit="%" origin={1} hint="Klik dua kali untuk kembali ke 100%" onChange={(volume, f) => put({ volume }, f)} />
      {keys.length > 0 && at !== null && <Slider label="Volume di playhead" value={now} min={0} max={2} mul={100} unit="%" origin={1} hint="Menggeser ini memasang titik di posisi playhead" onChange={(v, f) => put({ volumeKeys: withKey(keys, at, v) }, f)} />}
      <div className="row between">
        <span className="hint">{keys.length ? `${keys.length} titik volume` : 'Volume bisa naik turun lewat titik.'}</span>
        {here ? <Button size="small" icon={Trash2} onClick={() => put({ volumeKeys: keys.filter((k) => k !== here) })}>Hapus titik ini</Button>
          : <Button size="small" icon={AudioLines} disabled={at === null} data-tip={at === null ? 'Taruh playhead di item ini dulu' : 'Atau klik garis volume di timeline'} onClick={() => put({ volumeKeys: withKey(keys, at!, now) })}>Tambah titik</Button>}
      </div>
      {keys.length > 1 && <button type="button" className="link" onClick={() => put({ volumeKeys: [] })}>Hapus semua titik</button>}
    </>
  );
}

export function SoundTools({ h, put }: { h: Heard; put: Put }) {
  const fx = h.audioFx, chosen = presetOf(h), set = (patch: Partial<AudioFx>, f?: boolean) => put({ audioFx: patch }, f);
  return (
    <>
      <div className="chip-grid" role="group" aria-label="Gaya suara">
        {Object.entries(SOUND_PRESETS).map(([id, p]) => <button key={id} type="button" data-tip={p.hint} aria-pressed={chosen === id} onClick={() => put({ enhance: p.enhance ?? 'none', audioFx: { ...PLAIN, ...p.fx, pan: fx.pan } })}>{p.label}</button>)}
      </div>
      <Segmented label="Derau di rekaman" value={h.enhance} onChange={(enhance) => put({ enhance })} options={[{ value: 'none', label: 'Biarkan', tip: 'Derau tidak dibersihkan' }, { value: 'voice', label: 'Jernihkan', tip: 'Desis dan dengung berkurang, suara orang lebih jelas' }, { value: 'wind', label: 'Kurangi angin', tip: 'Gemuruh angin diredam' }]} />
      <More label={chosen ? 'Atur sendiri' : 'Atur sendiri (sudah diubah)'}>
        <Slider label="Bass" value={fx.bass} min={-15} max={15} step={0.5} digits={1} unit=" dB" origin={0} onChange={(bass, f) => set({ bass }, f)} />
        <Slider label="Nada tengah" value={fx.mid} min={-15} max={15} step={0.5} digits={1} unit=" dB" origin={0} onChange={(mid, f) => set({ mid }, f)} />
        <Slider label="Nada tinggi" value={fx.treble} min={-15} max={15} step={0.5} digits={1} unit=" dB" origin={0} onChange={(treble, f) => set({ treble }, f)} />
        <Slider label="Buang nada rendah" hint="Menghilangkan gemuruh di bawah batas ini" value={LOW.to(fx.lowCut)} min={0} max={0.56} step={0.01} origin={0} format={{ show: (x) => (LOW.from(x) ? `${LOW.from(x)} Hz` : 'mati'), parse: (n) => LOW.to(n) }} onChange={(x, f) => set({ lowCut: Math.min(1000, LOW.from(x)) }, f)} />
        <Slider label="Buang nada tinggi" hint="Menghilangkan bunyi di atas batas ini" value={HIGH.to(fx.highCut)} min={0.4} max={1} step={0.01} origin={1} format={{ show: (x) => (HIGH.from(x) ? `${HIGH.from(x)} Hz` : 'mati'), parse: (n) => HIGH.to(n) }} onChange={(x, f) => set({ highCut: HIGH.from(x) }, f)} />
        <Slider label="Ratakan keras-pelan" hint="Bagian pelan dikeraskan, bagian keras ditahan" value={fx.compress} min={0} max={1} mul={100} unit="%" origin={0} onChange={(compress, f) => set({ compress }, f)} />
        <Slider label="Senyapkan jeda" hint="Suara latar di antara ucapan dikecilkan" value={fx.gate} min={0} max={1} mul={100} unit="%" origin={0} onChange={(gate, f) => set({ gate }, f)} />
        <Slider label="Lembutkan desis S" value={fx.deess} min={0} max={1} mul={100} unit="%" origin={0} onChange={(deess, f) => set({ deess }, f)} />
        <Slider label="Tinggi nada" hint="Kecepatannya tidak berubah" value={fx.pitch} min={-12} max={12} step={0.5} digits={1} origin={0} onChange={(pitch, f) => set({ pitch }, f)} />
        <Slider label="Kiri atau kanan" value={fx.pan} min={-1} max={1} step={0.05} mul={100} origin={0} onChange={(pan, f) => set({ pan }, f)} />
        <Slider label="Gaung ruangan" value={fx.room} min={0} max={1} mul={100} unit="%" origin={0} onChange={(room, f) => set({ room }, f)} />
        {fx.room > 0 && <Slider label="Besar ruangan" value={fx.roomSize} min={0} max={1} mul={100} unit="%" onChange={(roomSize, f) => set({ roomSize }, f)} />}
        <Slider label="Gema berulang" value={fx.echo} min={0} max={1} mul={100} unit="%" origin={0} onChange={(echo, f) => set({ echo }, f)} />
        <Slider label="Serak" value={fx.drive} min={0} max={1} mul={100} unit="%" origin={0} onChange={(drive, f) => set({ drive }, f)} />
      </More>
    </>
  );
}

/** Rekaman layar sering punya beberapa jalur suara, misalnya mikrofon dan game. */
export function TrackFields({ h, put, media }: { h: Heard; put: Put; media: Media | undefined }) {
  const tracks = useTracks(media);
  if (tracks.length < 2) return null;
  const mix = tracks.map((_, i) => (h.audioMix.length ? h.audioMix[i] ?? 0 : i ? 0 : 1)), only = mix.filter((v) => v > 0).length === 1 ? mix.findIndex((v) => v > 0) : -1;
  const set = (i: number, v: number, f?: boolean) => put({ audioMix: mix.map((x, k) => (k === i ? v : x)) }, f);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="label">Jalur suara di rekaman ini</span>
      <div className="chip-grid two">{tracks.map((t, i) => <button key={i} type="button" aria-pressed={only === i} data-tip={`Hanya ${t.name}`} onClick={() => put({ audioMix: tracks.map((_, k) => (k === i ? 1 : 0)) })}>{t.name}</button>)}</div>
      {tracks.map((t, i) => <Slider key={i} label={t.name} value={mix[i]!} min={0} max={2} mul={100} unit="%" origin={1} onChange={(v, f) => set(i, v, f)} />)}
    </div>
  );
}
export const lufsText = (v: number) => (v < -60 ? 'sunyi' : `${comma(v).replace('-', '−')} LUFS`);
