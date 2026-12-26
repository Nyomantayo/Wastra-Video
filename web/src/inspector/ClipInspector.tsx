import { ArrowLeft, ArrowRight, Copy, PictureInPicture2, Replace, Scissors, Trash2 } from 'lucide-react';
import { DEFAULT_CAMERA, maxFov, type CameraState } from '../../../shared/camera.ts';
import { clipBox, flatView } from '../../../shared/layers.ts';
import { Fx, TRANSITIONS, VIEW_PRESETS, type Clip, type Media, type ViewPreset } from '../../../shared/project.ts';
import { layoutClips } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { isEmptySlot } from '../../../shared/slot.ts';
import { SlotInspector } from '../features/contoh/Slots.tsx';
import { pickFor } from '../features/contoh/slots.ts';
import { ClipSound } from '../features/audio/ClipSound.tsx';
import { MatteSection } from '../features/matte/MatteSection.tsx';
import { OpticsSection, SteadySection } from '../features/motion/SteadySection.tsx';
import { addVideoOverlay, duplicateSelection, removeSelection, splitAtPlayhead, useCurrentClip } from '../lib/actions.ts';
import { keyText } from '../lib/keymap.ts';
import { cameraMode, keyNear, setCameraOps } from '../lib/camera-edit.ts';
import { clock } from '../lib/format.ts';
import { useMedia } from '../state/app.ts';
import { commit, setDraft, useEditor, type Selection } from '../state/editor.ts';
import { useUi } from '../state/ui.ts';
import { viewAt } from '../preview/look.ts';
import { IconButton, Section, Segmented, Slider, TextField } from '../ui/kit.tsx';
import { MaskSection } from '../features/color/MaskSection.tsx';
import { CensorSection } from './CensorSection.tsx';
import { changeClip } from './change.ts';
import { ApplyAll, ColorSection } from './ColorSection.tsx';
import { ColorPlusSection } from './ColorPlusSection.tsx';
import { MoveSection } from './MoveSection.tsx';
import { SpeedSection } from './SpeedSection.tsx';

export function ClipInspector({ clip, focus }: { clip: Clip; focus: NonNullable<Selection>['kind'] }) {
  const media = useMedia(clip.mediaId), project = useEditor((s) => s.project!), placed = layoutClips(project.clips).find((p) => p.clip.id === clip.id), set = changeClip(clip.id);
  if (!placed) return null;
  if (isEmptySlot(clip)) return <><SlotInspector clip={clip} index={placed.index} />{placed.index > 0 && <TransitionSection clip={clip} closed={focus !== 'transition'} />}</>;
  const image = media?.kind === 'image';
  return (
    <>
      <div className="inspector-head">
        <b className="grow ellipsis">{clip.name || `Scene ${placed.index + 1}`}</b>
        {media?.is360 && !image && <IconButton icon={PictureInPicture2} tip="Tampilkan sudut lain sebagai video kecil" onClick={() => addVideoOverlay(media)} />}
        <IconButton icon={Replace} tip="Ganti rekaman. Panjang, judul, dan warnanya tetap." onClick={() => void pickFor(clip.id)} />
        <IconButton icon={Scissors} tip="Potong di playhead" keys={keyText('split')} onClick={splitAtPlayhead} />
        <IconButton icon={Copy} tip="Duplikat" keys={keyText('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} />
      </div>
      {focus === 'transition' && placed.index > 0 && <TransitionSection clip={clip} />}
      {media?.is360 ? <CameraSections clip={clip} hasMotion={media.hasMotion} /> : media && <ZoomSections clip={clip} media={media} />}
      {image
        ? <Section title="Durasi" aside={clock(placed.duration)}><Slider label="Tampil selama" value={clip.out - clip.in} min={0.5} max={30} step={0.1} digits={1} unit=" dtk" onChange={(v, final) => set({ out: clip.in + v, speed: 1, speedCurve: [] }, final)} /></Section>
        : <SpeedSection p={placed} media={media} />}
      {!image && <ClipSound p={placed} media={media} />}
      {media && !media.is360 && !image && <SteadySection clip={clip} media={media} />}
      {media && !media.is360 && <OpticsSection clip={clip} />}
      {media && !media.is360 && !image && <MatteSection clip={clip} media={media} />}
      <ColorSection clip={clip} media={media} />
      <MaskSection p={placed} />
      <ColorPlusSection clip={clip} />
      <FxSection clip={clip} />
      <CensorSection p={placed} is360={!!media?.is360} />
      <FrameSection clip={clip} is360={!!media?.is360} />
      {focus !== 'transition' && placed.index > 0 && <TransitionSection clip={clip} closed />}
      <Section title="Nama dan catatan" aside={clip.note ? 'ada catatan' : undefined} open={false}>
        <TextField label="Nama scene" placeholder={`Scene ${placed.index + 1}`} value={clip.name} max={200} onCommit={(name) => set({ name })} />
        <TextField label="Catatan scene" placeholder="Catatan untuk scene ini (tidak tampil di video)" multiline rows={2} max={2000} value={clip.note} onCommit={(note) => set({ note })} />
      </Section>
    </>
  );
}

// ---------- kamera 360 ----------
/** Kerucut pandang: makin lebar kipasnya, makin luas yang terlihat. */
function ViewIcon({ id }: { id: ViewPreset }) {
  const line = { width: 26, height: 20, viewBox: '0 0 26 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true } as const;
  if (id === 'tiny-planet') return <svg {...line}><circle cx="13" cy="11" r="6" fill="currentColor" fillOpacity=".25" /><path d="M13 5V1.5M8.8 6.8 6.4 4.4M17.2 6.8l2.4-2.4M7 11H3.6M19 11h3.4" /></svg>;
  if (id === 'rabbit-hole') return <svg {...line}><circle cx="13" cy="10" r="8.5" fill="currentColor" fillOpacity=".25" /><circle cx="13" cy="10" r="3.4" fill="var(--bg)" /></svg>;
  const half = ({ closeup: 16, normal: 34, wide: 52, ultrawide: 76 }[id] * Math.PI) / 180, r = 14, x = Math.sin(half) * r * 0.86, y = 18 - Math.cos(half) * r;
  return <svg {...line}><path d={`M13 18 ${13 - x} ${y}Q13 ${y - 6 * Math.sin(half)} ${13 + x} ${y}Z`} fill="currentColor" fillOpacity=".25" /></svg>;
}

function CameraSections({ clip, hasMotion }: { clip: Clip; hasMotion: boolean }) {
  const armed = useUi((s) => s.armed), here = useCurrentClip(), visible = here?.clip.id === clip.id;
  // Bila playhead di luar klip ini, slider mengatur pandangan di awal klip.
  const c = visible && here ? here : null, source = c?.source ?? clip.in;
  const view: CameraState = c ? viewAt(c) : clip.camera[0] ?? DEFAULT_CAMERA;
  const mode = cameraMode(clip, armed), key = mode === 'static' ? undefined : keyNear(clip, source), set = changeClip(clip.id);
  const put = (patch: Partial<CameraState>, final: boolean) => { player.pause(); const ops = setCameraOps(clip, source, patch); if (final) commit(ops); else setDraft(ops); };
  const preset = (id: ViewPreset) => {
    const { label: _, ...p } = VIEW_PRESETS[id];
    // Keluar dari tiny planet: kembalikan pandangan ke cakrawala.
    put({ pitch: Math.abs(view.pitch) > 75 ? 0 : view.pitch, ...p }, true);
  };
  const active = (id: ViewPreset) => { const p = VIEW_PRESETS[id]; return Math.abs(p.fov - view.fov) < 1 && Math.abs(p.lens - view.lens) < 0.02 && (!('pitch' in p) || Math.abs(p.pitch - view.pitch) < 2); };
  return (
    <>
      <MoveSection clip={clip} view={view} source={source} />
      <Section title="Pandangan" aside={mode === 'static' ? 'tetap' : key ? `keyframe ${clip.camera.indexOf(key) + 1} dari ${clip.camera.length}` : 'bergerak'}>
        <div className="view-grid">
          {(Object.keys(VIEW_PRESETS) as ViewPreset[]).map((id) => <button key={id} type="button" aria-pressed={active(id)} onClick={() => preset(id)}><ViewIcon id={id} />{VIEW_PRESETS[id].label}</button>)}
        </div>
        <Slider label="Zoom" hint="Kecil = dekat, besar = luas" value={view.fov} min={10} max={Math.floor(maxFov(view.lens))} step={1} unit="°" onChange={(fov, f) => put({ fov }, f)} />
        <Slider label="Arah kiri/kanan" value={view.yaw} min={Math.min(-180, view.yaw)} max={Math.max(180, view.yaw)} step={0.5} unit="°" origin={0} onChange={(yaw, f) => put({ yaw }, f)} />
        <Slider label="Tengadah/tunduk" value={view.pitch} min={-90} max={90} step={0.5} unit="°" origin={0} onChange={(pitch, f) => put({ pitch }, f)} />
        <Slider label="Miring" value={view.roll} min={-180} max={180} step={0.5} unit="°" origin={0} onChange={(roll, f) => put({ roll }, f)} />
        <Slider label="Lengkung lensa" hint="0 = lurus seperti kamera biasa, 100 = melengkung seperti bola" value={view.lens} min={0} max={1} mul={100} unit="%" origin={0} onChange={(lens, f) => put({ lens }, f)} />
        {!visible && <p className="hint">Geser playhead ke klip ini untuk melihat perubahannya.</p>}
      </Section>
      <Section title="Stabilisasi" aside={clip.stabilization === 'lock' ? 'terkunci' : clip.stabilization === 'follow' ? 'ikuti kamera' : 'mati'} open={false}>
        <Segmented label="Stabilisasi" value={clip.stabilization} onChange={(stabilization) => set({ stabilization })} options={[{ value: 'lock', label: 'Terkunci' }, { value: 'follow', label: 'Ikuti' }, { value: 'off', label: 'Mati' }]} />
        <p className="hint">{!hasMotion ? 'Rekaman ini tidak punya data gyro, jadi stabilisasi tidak berpengaruh.' : { lock: 'Horizon rata dan arah pandang diam, walau kamera berputar. Paling aman.', follow: 'Horizon rata, arah ikut menoleh bersama kamera dengan halus. Cocok saat jalan atau berkendara.', off: 'Gambar mentah mengikuti semua goyangan kamera.' }[clip.stabilization]}</p>
        {hasMotion && clip.stabilization !== 'off' && <>
          <Slider label="Redam langkah" value={clip.stepDamping} min={0} max={1} mul={100} unit="%" onChange={(stepDamping, f) => set({ stepDamping }, f)} />
          <p className="hint">Mengurangi ayunan naik-turun saat berjalan. Kecilkan bila merekam dari kendaraan atau pemandangannya sangat jauh.</p>
        </>}
      </Section>
    </>
  );
}

/** Zoom dan geser untuk video dan foto biasa, memakai keyframe yang sama dengan kamera 360. */
function ZoomSections({ clip, media }: { clip: Clip; media: Media }) {
  const armed = useUi((s) => s.armed), here = useCurrentClip(), canvas = useEditor((s) => s.project!.canvas), visible = here?.clip.id === clip.id, c = visible && here ? here : null, source = c?.source ?? clip.in;
  const cam: CameraState = c ? viewAt(c) : clip.camera[0] ?? DEFAULT_CAMERA, mode = cameraMode(clip, armed), key = mode === 'static' ? undefined : keyNear(clip, source);
  const v = flatView(cam, clipBox(clip, media, canvas.width, canvas.height).crop, media), tall = media.height / media.width, c1 = Math.abs(v.cos), s1 = Math.abs(v.sin);
  /** seberapa jauh gambar masih bisa digeser, persen dari tengah */
  const rx = Math.max(0, 50 * (1 - v.w * c1 - v.h * s1)), ry = Math.max(0, 50 * (1 - (v.w * s1 + v.h * c1) / tall));
  const put = (patch: Partial<CameraState>, final: boolean) => { player.pause(); const ops = setCameraOps(clip, source, patch); if (final) commit(ops); else setDraft(ops); };
  return (
    <>
      <MoveSection clip={clip} view={cam} source={source} flat />
      <Section title="Zoom dan geser" aside={mode === 'static' ? (cam.fov < 99.5 ? `${(100 / cam.fov).toFixed(1).replace('.', ',')}×` : undefined) : key ? `keyframe ${clip.camera.indexOf(key) + 1} dari ${clip.camera.length}` : 'bergerak'}>
        <Slider label="Zoom" value={100 / Math.min(100, cam.fov)} min={1} max={8} step={0.01} digits={2} unit="×" onChange={(z, f) => put({ fov: 100 / z }, f)} />
        <Slider label="Geser mendatar" disabled={rx < 0.5} value={v.x * 100} min={-Math.max(1, rx)} max={Math.max(1, rx)} step={0.1} origin={0} onChange={(yaw, f) => put({ yaw }, f)} />
        <Slider label="Geser tegak" disabled={ry < 0.5} value={(-v.y / tall) * 100} min={-Math.max(1, ry)} max={Math.max(1, ry)} step={0.1} origin={0} onChange={(pitch, f) => put({ pitch }, f)} />
        <Slider label="Luruskan" hint="Memutar gambar yang miring; tepinya otomatis diperbesar supaya tidak ada sudut kosong" value={cam.roll} min={-45} max={45} step={0.1} digits={1} unit="°" origin={0} onChange={(roll, f) => put({ roll }, f)} />
        <p className="hint">{visible ? 'Atau putar roda mouse dan geser langsung di preview.' : 'Geser playhead ke klip ini untuk melihat perubahannya.'}</p>
      </Section>
    </>
  );
}

// ---------- efek ----------
const FX: { key: keyof Fx; label: string; hint: string }[] = [
  { key: 'glow', label: 'Bercahaya', hint: 'Bagian terang berpendar lembut, kesannya seperti mimpi' },
  { key: 'grain', label: 'Butiran film', hint: 'Bintik halus seperti film lama' },
  { key: 'split', label: 'Warna terbelah', hint: 'Merah dan biru sedikit bergeser di tepi benda' },
  { key: 'glitch', label: 'Gangguan sinyal', hint: 'Gambar tersentak sesekali' },
  { key: 'shake', label: 'Getar', hint: 'Seperti kamera dipegang tangan. Tidak dipakai di hasil 360 supaya penonton tidak pusing' },
  { key: 'blur', label: 'Buram', hint: 'Cocok sebagai latar tulisan' },
];
function FxSection({ clip }: { clip: Clip }) {
  const set = changeClip(clip.id), used = FX.filter((f) => clip.fx[f.key] > 0);
  return (
    <Section title="Efek" aside={used.length ? (used.length > 1 ? `${used.length} efek` : used[0]!.label) : undefined} open={false}>
      {FX.map((f) => <Slider key={f.key} label={f.label} hint={f.hint} value={clip.fx[f.key]} min={0} max={1} mul={100} unit="%" origin={0} onChange={(v, final) => set({ fx: { [f.key]: v } }, final)} />)}
      {used.length > 0 && <ApplyAll label="Pakai efek ini di semua klip" patch={{ fx: clip.fx }} />}
    </Section>
  );
}

// ---------- bingkai ----------
function FrameSection({ clip, is360 }: { clip: Clip; is360: boolean }) {
  const set = changeClip(clip.id), small = clip.scale < 0.995 || clip.radius > 0;
  return (
    <Section title="Bingkai" aside={small ? `${Math.round(clip.scale * 100)}%` : undefined} open={false}>
      {!is360 && <Segmented label="Cara mengisi layar" value={clip.fit} onChange={(fit) => set({ fit })} options={[{ value: 'cover', label: 'Penuhi layar', tip: 'Tepi yang lebih akan terpotong' }, { value: 'contain', label: 'Tampil utuh', tip: 'Sisanya diisi latar' }]} />}
      <Slider label="Ukuran" value={clip.scale} min={0.1} max={1} mul={100} unit="%" onChange={(scale, f) => set({ scale }, f)} />
      <Slider label="Sudut membulat" value={clip.radius} min={0} max={0.5} step={0.005} mul={200} unit="%" onChange={(radius, f) => set({ radius }, f)} />
      {small && <Slider label="Bayangan" value={clip.shadow} min={0} max={1} step={0.05} origin={0} mul={100} unit="%" onChange={(shadow, f) => set({ shadow }, f)} />}
      <Slider label="Geser mendatar" value={clip.x} min={-0.5} max={0.5} step={0.005} mul={100} unit="%" origin={0} onChange={(x, f) => set({ x }, f)} />
      <Slider label="Geser tegak" value={clip.y} min={-0.5} max={0.5} step={0.005} mul={100} unit="%" origin={0} onChange={(y, f) => set({ y }, f)} />
      <p className="hint">Ruang di sekeliling bingkai diisi latar. Atur di panel Latar.</p>
    </Section>
  );
}

// ---------- transisi ----------
export const TRANSITION_LABELS: Record<(typeof TRANSITIONS)[number], string> = { none: 'Potong', dissolve: 'Larut', fadeblack: 'Lewat hitam', fadewhite: 'Lewat putih', wipeleft: 'Sapu kiri', wiperight: 'Sapu kanan', slideleft: 'Geser kiri', slideright: 'Geser kanan', circleopen: 'Lingkaran', zoomin: 'Zoom', blur: 'Buram', whipleft: 'Sentak kiri', whipright: 'Sentak kanan', spin: 'Putar', zoomblur: 'Zoom kilat', glitch: 'Glitch', lightleak: 'Cahaya',
  pushleft: 'Dorong kiri', pushright: 'Dorong kanan', pushup: 'Dorong ke atas', pushdown: 'Dorong ke bawah', swirl: 'Pusaran', flash: 'Kilat', page: 'Balik halaman', blocks: 'Kotak-kotak', diagonal: 'Garis miring', ink: 'Tinta', ripple: 'Riak air', burn: 'Terbakar', blinds: 'Kerai', pixelate: 'Mozaik', weave: 'Tenun', star: 'Bintang' };
/** Kelompok supaya puluhan transisi mudah dicari; yang paling sering dipakai di atas. */
const TRANSITION_GROUPS: [string, (typeof TRANSITIONS)[number][]][] = [
  ['Dasar', ['none', 'dissolve', 'fadeblack', 'fadewhite', 'blur', 'flash']],
  ['Bergeser', ['pushleft', 'pushright', 'pushup', 'pushdown', 'slideleft', 'slideright', 'wipeleft', 'wiperight', 'page']],
  ['Kamera cepat', ['whipleft', 'whipright', 'zoomin', 'zoomblur', 'spin', 'swirl', 'glitch']],
  ['Bentuk', ['circleopen', 'star', 'diagonal', 'blinds', 'blocks', 'pixelate', 'weave']],
  ['Cahaya dan alam', ['lightleak', 'burn', 'ink', 'ripple']],
];
function TransitionSection({ clip, closed }: { clip: Clip; closed?: boolean }) {
  const set = changeClip(clip.id), t = clip.transition;
  const play = () => {
    // Contoh langsung: putar sesaat di sekitar sambungan.
    const p = player.layout.find((x) => x.clip.id === clip.id);
    if (!p) return;
    player.pause();
    player.seek(Math.max(0, p.start - 0.5));
    player.play(p.start + p.transition + 0.5);
  };
  return (
    <Section title="Transisi masuk" aside={TRANSITION_LABELS[t.type]} open={!closed}>
      {TRANSITION_GROUPS.map(([name, types]) => (
        <div key={name} className="stack" style={{ gap: 5 }}>
          <span className="label">{name}</span>
          <div className="chip-grid">{types.map((type) => <button key={type} type="button" aria-pressed={t.type === type} onClick={() => { set({ transition: { type } }); if (type !== 'none') play(); }}>{type === 'wipeleft' || type === 'slideleft' || type === 'whipleft' ? <ArrowLeft size={12} /> : type === 'wiperight' || type === 'slideright' || type === 'whipright' ? <ArrowRight size={12} /> : null}{TRANSITION_LABELS[type].replace(/ (kiri|kanan)$/, '')}</button>)}</div>
        </div>
      ))}
      {t.type !== 'none' && <Slider label="Lama" value={t.duration} min={0.1} max={3} step={0.05} digits={2} unit=" dtk" onChange={(duration, f) => set({ transition: { duration } }, f)} />}
      <p className="hint">Perpindahan dari klip sebelumnya ke klip ini.</p>
    </Section>
  );
}
