import { Hand, Pipette, RectangleHorizontal, RectangleVertical, Circle, Square } from 'lucide-react';
import { cameraAt, maxFov, type CameraState } from '../../../shared/camera.ts';
import { VIEW_PRESETS, type Media, type VideoOverlay, type ViewPreset } from '../../../shared/project.ts';
import { player, usePlayback } from '../engine/player.ts';
import { SoundTools, TrackFields, VolumeFields, type Heard, type Put } from '../features/audio/SoundTools.tsx';
import { More } from '../features/common/bits.tsx';
import { PipMatteSection } from '../features/matte/MatteSection.tsx';
import { SteadyFields } from '../features/motion/SteadySection.tsx';
import { CutFields } from '../features/titles/ShapeFields.tsx';
import type { SetOverlay } from '../features/titles/fields.ts';
import { pipCamera, pipSource } from '../lib/camera-edit.ts';
import { poseNow, putPose } from '../lib/overlay-keys.ts';
import { useMedia } from '../state/app.ts';
import { setUi, useUi } from '../state/ui.ts';
import { Button, ColorField, Section, Segmented, Slider, Switch } from '../ui/kit.tsx';

type Set = SetOverlay;
const SHAPES = [
  { id: 'wide', label: 'Lebar', icon: RectangleHorizontal, aspect: 16 / 9, radius: 0.08 },
  { id: 'square', label: 'Kotak', icon: Square, aspect: 1, radius: 0.08 },
  { id: 'tall', label: 'Tegak', icon: RectangleVertical, aspect: 9 / 16, radius: 0.08 },
  { id: 'round', label: 'Bulat', icon: Circle, aspect: 1, radius: 0.5 },
] as const;
const VIEWS: ViewPreset[] = ['normal', 'wide', 'closeup', 'tiny-planet'];

/** Warna rata-rata di pojok-pojok bingkai: hampir selalu latarnya. */
async function cornerColor(o: VideoOverlay): Promise<string | null> {
  const res = await fetch(`/api/media/${encodeURIComponent(o.mediaId)}/frame?t=${pipSource(o, player.time).toFixed(3)}&w=320&h=180`);
  if (!res.ok) return null;
  const image = await createImageBitmap(await res.blob()), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  c.canvas.width = 16; c.canvas.height = 9;
  c.drawImage(image, 0, 0, 16, 9);
  const px = c.getImageData(0, 0, 16, 9).data, spots = [0, 1, 14, 15, 16, 31, 16 * 4, 16 * 4 + 15].map((i) => [px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!]);
  // Nilai tengah tiap saluran, supaya satu pojok yang tertutup objek tidak mengacaukan hasilnya.
  return `#${[0, 1, 2].map((k) => spots.map((s) => s[k]!).sort((a, b) => a - b)[4]!.toString(16).padStart(2, '0')).join('')}`;
}
function KeySection({ o, set }: { o: VideoOverlay; set: Set }) {
  const c = o.chroma, pick = async () => { const color = await cornerColor(o).catch(() => null); if (color) set({ chroma: { similarity: 0.16, blend: 0.06, spill: 0.8, ...c, color } }); };
  return (
    <Section title="Layar hijau" aside={c ? 'aktif' : undefined} open={c !== null}>
      <Switch label="Hilangkan latar satu warna" hint="Untuk rekaman atau animasi berlatar hijau atau biru" checked={c !== null} onChange={(v) => { if (v) void pick(); else set({ chroma: null }); }} />
      {c && <>
        <ColorField label="Warna latar" value={c.color} swatches={['#00d000', '#00b140', '#0047bb']} onChange={(color, f) => set({ chroma: { ...c, color } }, f)} />
        <Button size="small" icon={Pipette} onClick={() => void pick()}>Ambil warna dari pojok video</Button>
        <Slider label="Jangkauan" hint="Naikkan kalau latarnya masih tersisa" value={c.similarity} min={0.01} max={0.5} step={0.005} mul={200} onChange={(similarity, f) => set({ chroma: { ...c, similarity } }, f)} />
        <Slider label="Kelembutan tepi" value={c.blend} min={0} max={0.3} step={0.005} mul={333} onChange={(blend, f) => set({ chroma: { ...c, blend } }, f)} />
        <Slider label="Bersihkan pantulan" hint="Mengurangi semburat hijau di tepi objek" value={c.spill} min={0} max={1} mul={100} unit="%" onChange={(spill, f) => set({ chroma: { ...c, spill } }, f)} />
      </>}
    </Section>
  );
}

/** Video kecil biasanya hanya gambar, jadi alat suaranya baru muncul setelah suaranya dinyalakan. */
function PipSound({ o, set, media }: { o: VideoOverlay; set: Set; media: Media }) {
  const at = usePlayback((s) => (s.time >= o.start && s.time <= o.start + o.duration ? Math.round(pipSource(o, s.time) * 1000) / 1000 : null));
  const h: Heard = { volume: o.volume, volumeKeys: o.volumeKeys, audioFx: o.audioFx, enhance: o.audioEnhance, audioMix: o.audioMix };
  const put: Put = ({ enhance, ...patch }, f) => set({ ...patch, ...(enhance ? { audioEnhance: enhance } : {}) } as Parameters<Set>[0], f);
  return (
    <Section title="Suara" aside={o.volume > 0 ? undefined : 'bisu'} open={o.volume > 0}>
      {o.volume > 0 ? <><VolumeFields h={h} put={put} at={at} /><TrackFields h={h} put={put} media={media} /><SoundTools h={h} put={put} /></> : <Switch label="Bunyikan video kecil ini" checked={false} onChange={() => set({ volume: 1 })} />}
    </Section>
  );
}

export function PipFields({ o, set }: { o: VideoOverlay; set: Set }) {
  const media = useMedia(o.mediaId), aim = useUi((s) => s.aim === o.id), shape = SHAPES.find((s) => Math.abs(s.aspect - o.aspect) < 0.02 && (s.radius === 0.5) === (o.radius > 0.45) && o.mask === 'none');
  usePlayback((s) => s.time);
  const src = pipSource(o, player.time), view = cameraAt(o.camera, src), look = (patch: Partial<CameraState>, f = true) => set({ camera: pipCamera(o, src, patch) }, f);
  return (
    <>
      <Section title="Bentuk">
        <div className="chip-grid four">{SHAPES.map((s) => <button key={s.id} type="button" aria-pressed={s === shape} onClick={() => set({ aspect: s.aspect, radius: s.radius, mask: 'none' })}><s.icon size={13} />{s.label}</button>)}</div>
        <Slider label="Ukuran" value={o.width} min={0.05} max={1} step={0.005} mul={100} unit="%" onChange={(width, f) => set({ width }, f)} />
        <Switch label="Garis tepi" checked={o.border !== null} onChange={(v) => set({ border: v ? { color: '#ffffff', width: 0.025 } : null })} />
        {o.border && <><ColorField label="Warna garis" value={o.border.color} onChange={(color, f) => set({ border: { ...o.border!, color } }, f)} /><Slider label="Tebal garis" value={o.border.width} min={0.005} max={0.1} step={0.005} mul={1000} onChange={(width, f) => set({ border: { ...o.border!, width } }, f)} /></>}
        <CutFields o={o} set={set} />
      </Section>
      {media?.is360 && <Section title="Arah pandang">
        <Button size="small" icon={Hand} tone={aim ? 'primary' : undefined} aria-pressed={aim} onClick={() => setUi({ aim: aim ? null : o.id })}>{aim ? 'Selesai mengarahkan' : 'Arahkan dengan menggeser'}</Button>
        {aim && <p className="hint">Geser di dalam video kecil untuk menoleh. Tekan lagi kalau sudah pas.</p>}
        <div className="chip-grid four">{VIEWS.map((id) => { const v = VIEW_PRESETS[id]; return <button key={id} type="button" aria-pressed={Math.abs(v.fov - view.fov) < 1 && Math.abs(v.lens - view.lens) < 0.02} onClick={() => look({ fov: v.fov, lens: v.lens, pitch: 'pitch' in v ? v.pitch : Math.abs(view.pitch) > 80 ? 0 : view.pitch })}>{id === 'tiny-planet' ? 'Planet' : v.label}</button>; })}</div>
        <Slider label="Zoom" value={view.fov} min={10} max={maxFov(view.lens)} step={1} unit="°" onChange={(fov, f) => look({ fov }, f)} />
        <Slider label="Arah kiri/kanan" value={view.yaw} min={-180} max={180} step={0.5} unit="°" origin={0} onChange={(yaw, f) => look({ yaw }, f)} />
        <Slider label="Tengadah/tunduk" value={view.pitch} min={-90} max={90} step={0.5} unit="°" origin={0} onChange={(pitch, f) => look({ pitch }, f)} />
      </Section>}
      {media && !media.is360 && <Section title="Haluskan goyangan" aside={o.steady.mode === 'off' ? undefined : o.steady.mode === 'smooth' ? 'halus' : 'diam'} open={o.steady.mode !== 'off'}>
        <SteadyFields steady={o.steady} media={media} set={(p, f) => set({ steady: { ...o.steady, ...p } }, f)} />
      </Section>}
      {media && !media.is360 && <PipMatteSection o={o} media={media} set={set} />}
      {!o.matte && <KeySection o={o} set={set} />}
      <Section title="Isi video">
        {!!media?.duration && <Slider label="Mulai dari detik ke" value={o.in} min={0} max={Math.max(0.1, media.duration - 0.2)} step={0.1} digits={1} unit=" dtk" onChange={(v, f) => set({ in: v }, f)} />}

        <More>
          <Slider label="Kecepatan" value={Math.log2(o.speed)} min={-3} max={4} step={0.01} origin={0} format={{ show: (v) => `${(2 ** v).toFixed(2).replace('.', ',')}×`, parse: (n) => Math.log2(Math.max(0.1, n)) }} onChange={(v, f) => set({ speed: Math.round(Math.min(16, Math.max(0.1, 2 ** v)) * 100) / 100 }, f)} />
          <Slider label="Sudut membulat" value={o.radius} min={0} max={0.5} step={0.005} mul={200} unit="%" onChange={(radius, f) => set({ radius }, f)} />
          {!o.chroma && !o.matte && <Slider label="Tepi lembut" value={o.softness} min={0} max={1} mul={100} unit="%" onChange={(softness, f) => set({ softness }, f)} />}
          <Slider label="Kejelasan" value={poseNow(o).opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => putPose(o, { opacity }, f)} />
          {media?.is360 && media.hasMotion && <><span className="label">Stabilisasi</span><Segmented label="Stabilisasi" value={o.stabilization} onChange={(stabilization) => set({ stabilization })} options={[{ value: 'lock', label: 'Terkunci' }, { value: 'follow', label: 'Ikuti' }, { value: 'off', label: 'Mati' }]} /></>}
        </More>
      </Section>
      {media?.hasAudio && <PipSound o={o} set={set} media={media} />}
    </>
  );
}
