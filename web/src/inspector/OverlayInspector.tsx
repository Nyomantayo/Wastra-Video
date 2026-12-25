import { AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, Bold, Copy, Diamond, Italic, MapPin, MapPinOff, Rotate3d, Trash2 } from 'lucide-react';
import { type ImageOverlay, type Overlay, type TextOverlay, type VideoOverlay } from '../../../shared/project.ts';
import type { OpInput } from '../../../shared/ops.ts';
import { OVERLAY_MOVES, overlayMove } from '../../../shared/moves.ts';
import { player, usePlayback } from '../engine/player.ts';
import { duplicateSelection, removeSelection, useCurrentClip } from '../lib/actions.ts';
import { pipSource } from '../lib/camera-edit.ts';
import { keyText } from '../lib/keymap.ts';
import { clock } from '../lib/format.ts';
import { addPose, keyHere, poseNow, putPose, removePose, stopMoving } from '../lib/overlay-keys.ts';
import { canCoverBottom, coverBottom, coversBottom, pinOverlay, unpinOverlay } from '../lib/places.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { setUi, useUi } from '../state/ui.ts';
import { Button, ColorField, IconButton, Section, Segmented, Slider, Switch, TextField } from '../ui/kit.tsx';
import { FontPicker } from '../ui/FontPicker.tsx';
import { PipFields } from './PipFields.tsx';
import { OverlayLook, overlayAside } from '../features/color/LookEditor.tsx';

type Anim = Overlay['animIn'];
const ANIMS: { value: Anim; label: string }[] = [{ value: 'none', label: 'Tanpa' }, { value: 'fade', label: 'Pudar' }, { value: 'slide-up', label: 'Naik' }, { value: 'slide-left', label: 'Geser' }, { value: 'pop', label: 'Memantul' }, { value: 'zoom', label: 'Zoom' }];

export function OverlayInspector({ o }: { o: Overlay }) {
  const set = (patch: Partial<Omit<TextOverlay, 'id' | 'type'> & Omit<ImageOverlay, 'id' | 'type'> & Omit<VideoOverlay, 'id' | 'type'>>, final = true) => {
    const ops: OpInput[] = [{ op: 'overlay.update', id: o.id, patch }];
    if (final) commit(ops); else setDraft(ops);
  };
  // Letak, putaran, dan kejelasan mengikuti titik gerak di playhead bila ada.
  usePlayback((s) => (o.keys.length ? s.time : 0));
  const pose = poseNow(o), put = (patch: Partial<typeof pose>, final = true) => putPose(o, patch, final);
  return (
    <>
      <div className="inspector-head">
        <b className="grow">{o.type === 'text' ? 'Teks' : o.type === 'image' ? 'Gambar' : 'Video kecil'}</b>
        <IconButton icon={Copy} tip="Duplikat" keys={keyText('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} />
      </div>
      {o.type === 'text' ? <TextFields o={o} set={set} /> : o.type === 'video' ? <PipFields o={o} set={set} /> : (
        <Section title="Tampilan">
          <Slider label="Ukuran" value={o.width} min={0.05} max={1.5} step={0.005} mul={100} unit="%" onChange={(width, f) => set({ width }, f)} />
          <Slider label="Sudut membulat" value={o.radius} min={0} max={0.5} step={0.005} mul={200} unit="%" onChange={(radius, f) => set({ radius }, f)} />
          <Slider label="Kejelasan" value={pose.opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => put({ opacity }, f)} />
        </Section>
      )}
      {o.type !== 'text' && <Section title="Warna" aside={overlayAside({ grade: o.grade, color: o.tone })} open={false}><OverlayLook look={{ grade: o.grade, color: o.tone }} src={`/api/media/${encodeURIComponent(o.mediaId)}/frame?t=${o.type === 'video' ? pipSource(o, o.start + o.duration / 2).toFixed(2) : 0}&w=192&h=108`} set={set} /></Section>}
      <PlaceSection o={o} />
      <Section title="Posisi" aside={pose.rotation ? `${Math.round(pose.rotation)}°` : undefined}>
        {!o.anchor && <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
          <div className="spots" role="group" aria-label="Posisi siap pakai">
            {[0.12, 0.5, 0.88].flatMap((y) => [0.2, 0.5, 0.8].map((x) => <button key={`${x}${y}`} type="button" aria-label={`${y < 0.5 ? 'Atas' : y > 0.5 ? 'Bawah' : 'Tengah'} ${x < 0.5 ? 'kiri' : x > 0.5 ? 'kanan' : 'tengah'}`} aria-pressed={Math.abs(pose.x - x) < 0.01 && Math.abs(pose.y - y) < 0.01} onClick={() => put({ x, y })} />))}
          </div>
          <p className="hint grow">Atau geser langsung di preview. Garis bantu muncul saat pas di tengah.</p>
        </div>}
        <Slider label="Putar" value={pose.rotation} min={-180} max={180} step={1} unit="°" origin={0} onChange={(rotation, f) => put({ rotation }, f)} />
      </Section>
      <MotionSection o={o} />
      <Section title="Animasi" open={false}>
        <span className="label">Saat muncul</span>
        <Anims value={o.animIn} onPick={(animIn) => { set({ animIn }); if (animIn !== 'none') watch(o.start - 0.3, o.start + 1); }} />
        <span className="label">Saat hilang</span>
        <Anims value={o.animOut} onPick={(animOut) => { set({ animOut }); if (animOut !== 'none') watch(o.start + o.duration - 1, o.start + o.duration + 0.3); }} />
      </Section>
      <Section title="Waktu" aside={`${clock(o.start)} sampai ${clock(o.start + o.duration)}`} open={false}>
        <Slider label="Tampil selama" value={o.duration} min={0.3} max={Math.max(15, o.duration)} step={0.1} digits={1} unit=" dtk" onChange={(duration, f) => set({ duration }, f)} />
      </Section>
    </>
  );
}

/** Titik gerak: letak, ukuran, putaran, dan kejelasan berubah selama overlay tampil. */
function MotionSection({ o }: { o: Overlay }) {
  usePlayback((s) => s.time);
  const key = keyHere(o), n = o.keys.length, pose = poseNow(o), inside = player.time >= o.start && player.time <= o.start + o.duration;
  const preset = (name: string) => { if (commit([{ op: 'overlay.update', id: o.id, patch: { keys: overlayMove(name, pose, o.duration) } }])) watch(o.start, o.start + Math.min(o.duration, 4)); };
  return (
    <Section title="Gerakan" aside={n ? `${n} titik` : undefined} open={n > 0}>
      <div className="chip-grid">{Object.entries(OVERLAY_MOVES).map(([id, m]) => <button key={id} type="button" data-tip={m.hint} onClick={() => preset(id)}>{m.label}</button>)}</div>
      <div className="row">
        <Button size="small" icon={Diamond} tone={key ? 'primary' : undefined} disabled={!inside} onClick={() => { player.pause(); if (key) removePose(o, key); else addPose(o); }}>{key ? 'Hapus titik ini' : 'Tandai titik di sini'}</Button>
        <span className="grow" />
        {n > 0 && <Button size="small" tone="ghost" onClick={() => stopMoving(o)}>Hentikan</Button>}
      </div>
      <p className="hint">{!inside ? 'Pindahkan playhead ke saat ini tampil untuk menandai titik.' : n ? 'Pindahkan playhead, lalu geser, perbesar, atau putar di preview. Titik baru dibuat otomatis.' : 'Pilih gerakan siap pakai, atau tandai titik awal lalu pindahkan di waktu lain.'}</p>
      {n > 0 && <>
        <Slider label="Pembesaran" value={pose.scale} min={0.1} max={4} step={0.01} mul={100} unit="%" origin={1} onChange={(scale, f) => putPose(o, { scale }, f)} />
        {key && o.keys.indexOf(key) < n - 1 && <Segmented label="Gerakan ke titik berikutnya" value={key.ease} onChange={(ease) => commit([{ op: 'overlay.update', id: o.id, patch: { keys: o.keys.map((k) => (k === key ? { ...k, ease } : k)) } }])} options={[{ value: 'smooth', label: 'Halus' }, { value: 'ease', label: 'Pelan' }, { value: 'linear', label: 'Rata' }, { value: 'hold', label: 'Lompat' }]} />}
      </>}
    </Section>
  );
}

const Anims = ({ value, onPick }: { value: Anim; onPick: (a: Anim) => void }) => (
  <div className="chip-grid">{ANIMS.map((a) => <button key={a.value} type="button" aria-pressed={a.value === value} onClick={() => onPick(a.value)}>{a.label}</button>)}</div>
);
/** Putar sebentar supaya animasinya langsung terlihat. */
function watch(from: number, to: number) {
  player.pause();
  player.seek(Math.max(0, from));
  player.play(Math.min(to, player.duration));
}

/** Menempel di layar, atau menempel pada tempat di dalam video. */
function PlaceSection({ o }: { o: Overlay }) {
  const c = useCurrentClip(), many = (o.anchor?.keys.length ?? 0) > 1, is360 = useEditor((s) => s.project!.output === '360');
  return (
    <Section title={is360 ? 'Letak di video 360' : 'Tempel di lokasi'} aside={o.anchor ? (many ? 'ikut objek' : 'menempel') : undefined} open={is360 || o.anchor !== null || (o.type === 'image' && canCoverBottom())}>
      {o.anchor
        ? <><p className="hint">{coversBottom(o) ? 'Menutup bagian tepat di bawah kamera sepanjang video. Atur ukurannya di Tampilan.' : many ? 'Bergerak mengikuti objek yang dilacak. Geser di preview untuk mengatur jaraknya dari objek.' : 'Tetap di tempat itu walau kamera menoleh. Geser di preview untuk memindahkannya.'}</p><Button size="small" icon={MapPinOff} onClick={() => unpinOverlay(o)}>Lepas dari lokasi</Button></>
        : is360 ? <p className="hint">Diam di arah depan. Saat penonton menoleh, {o.type === 'text' ? 'teks' : o.type === 'image' ? 'gambar' : 'video kecil'} ini tertinggal dan hilang dari layar, lalu terlihat lagi saat mereka kembali.</p>
        : <><p className="hint">Seolah benar-benar ada di sana, misalnya nama tempat di atas bangunan. Taruh dulu di posisi yang pas di preview.</p><Button size="small" icon={MapPin} disabled={!c?.media} onClick={() => pinOverlay(o)}>Tempel di lokasi ini</Button></>}
      {is360 && !coversBottom(o) && <Button size="small" icon={Rotate3d} onClick={() => setUi({ dialog: 'viewer' })}>Coba sebagai penonton atau pilih arah</Button>}
      {o.type === 'image' && !coversBottom(o) && canCoverBottom() && <><p className="hint">Untuk menyembunyikan tangan, tongsis, atau tripod, pasang logomu tepat di bawah kamera.</p><Button size="small" icon={ArrowDownToLine} onClick={() => coverBottom(o)}>Tutup bagian bawah kamera</Button></>}
    </Section>
  );
}

function TextFields({ o, set }: { o: TextOverlay; set: (p: Partial<Omit<TextOverlay, 'id' | 'type'>>, final?: boolean) => void }) {
  const focusKey = useUi((s) => s.focusText);
  return (
    <>
      <div style={{ padding: '0 12px 14px' }}>
        <TextField label="Isi teks" multiline rows={3} max={2000} focusKey={focusKey} value={o.text} onDraft={(text) => { if (text.trim()) set({ text }, false); }} onCommit={(text) => { if (text.trim()) set({ text }); }} />
      </div>
      <Section title="Huruf">
        <FontPicker value={o.font} onChange={(font) => { if (font) set({ font }); }} />
        <div className="row">
          <div className="grow"><Segmented label="Perataan" value={o.align} onChange={(align) => set({ align })} options={[{ value: 'left', icon: AlignLeft, tip: 'Rata kiri' }, { value: 'center', icon: AlignCenter, tip: 'Rata tengah' }, { value: 'right', icon: AlignRight, tip: 'Rata kanan' }]} /></div>
          <IconButton icon={Bold} tip="Tebal" on={o.bold} onClick={() => set({ bold: !o.bold })} />
          <IconButton icon={Italic} tip="Miring" on={o.italic} onClick={() => set({ italic: !o.italic })} />
        </div>
        <Slider label="Ukuran" value={o.size} min={0.015} max={0.3} step={0.001} mul={100} digits={1} onChange={(size, f) => set({ size }, f)} />
        <Slider label="Lebar baris" hint="Teks pindah baris bila melewati lebar ini" value={o.maxWidth} min={0.1} max={1} mul={100} unit="%" onChange={(maxWidth, f) => set({ maxWidth }, f)} />
        <ColorField label="Warna teks" value={o.color} onChange={(color, f) => set({ color }, f)} />
      </Section>
      <Section title="Supaya mudah dibaca">
        <Switch label="Bayangan" checked={o.shadow} onChange={(shadow) => set({ shadow })} />
        <Switch label="Kotak di belakang teks" checked={o.boxColor !== null} onChange={(v) => set({ boxColor: v ? '#101314' : null })} />
        {o.boxColor !== null && <><ColorField label="Warna kotak" value={o.boxColor} onChange={(boxColor, f) => set({ boxColor }, f)} /><Slider label="Kepekatan kotak" value={o.boxOpacity} min={0} max={1} mul={100} unit="%" onChange={(boxOpacity, f) => set({ boxOpacity }, f)} /></>}
        <Switch label="Garis tepi huruf" checked={o.outline !== null} onChange={(v) => set({ outline: v ? '#101314' : null })} />
        {o.outline !== null && <ColorField label="Warna garis" value={o.outline} onChange={(outline, f) => set({ outline }, f)} />}
        <Slider label="Kejelasan" value={poseNow(o).opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => putPose(o, { opacity }, f)} />
      </Section>
    </>
  );
}
