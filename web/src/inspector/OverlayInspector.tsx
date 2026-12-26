import { ArrowDownToLine, Copy, Diamond, MapPin, MapPinOff, Rotate3d, Trash2 } from 'lucide-react';
import { animSeconds } from '../../../shared/anim.ts';
import type { ImageOverlay, Overlay } from '../../../shared/project.ts';
import { groupOf, groupSpan } from '../../../shared/groups.ts';
import type { OpInput } from '../../../shared/ops.ts';
import { OVERLAY_MOVES, overlayMove } from '../../../shared/moves.ts';
import { SHAPE_LABELS } from '../../../shared/shapes.ts';
import { player, usePlayback } from '../engine/player.ts';
import { duplicateSelection, removeSelection, useCurrentClip } from '../lib/actions.ts';
import { pipSource } from '../lib/camera-edit.ts';
import { keyText } from '../lib/keymap.ts';
import { clock } from '../lib/format.ts';
import { addPose, keyHere, poseNow, putPose, removePose, stopMoving } from '../lib/overlay-keys.ts';
import { canCoverBottom, coverBottom, coversBottom, pinOverlay, unpinOverlay } from '../lib/places.ts';
import { commit, setDraft, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { AnimSection, watch } from '../features/titles/AnimFields.tsx';
import type { SetOverlay } from '../features/titles/fields.ts';
import { PartOf } from '../features/titles/GroupInspector.tsx';
import { BlendSection, CutFields, ShapeFields } from '../features/titles/ShapeFields.tsx';
import { TextFields } from '../features/titles/TextFields.tsx';
import { useMedia } from '../state/app.ts';
import { Button, IconButton, Section, Segmented, Slider, Switch } from '../ui/kit.tsx';
import { PipFields } from './PipFields.tsx';
import { OverlayLook, overlayAside } from '../features/color/LookEditor.tsx';

export function OverlayInspector({ o }: { o: Overlay }) {
  const set: SetOverlay = (patch, final = true) => {
    const ops: OpInput[] = [{ op: 'overlay.update', id: o.id, patch }];
    if (final) commit(ops); else setDraft(ops);
  };
  // Letak, putaran, dan kejelasan mengikuti titik gerak di playhead bila ada.
  usePlayback((s) => (o.keys.length ? s.time : 0));
  const members = useEditor((s) => s.project!.overlays), part = o.group && groupOf(members, o.group).length > 1 ? groupSpan(groupOf(members, o.group)) : null;
  const pose = poseNow(o), put = (patch: Partial<typeof pose>, final = true) => putPose(o, patch, final);
  return (
    <>
      <div className="inspector-head">
        <b className="grow">{o.type === 'text' ? 'Teks' : o.type === 'shape' ? SHAPE_LABELS[o.shape] : o.type === 'image' ? 'Gambar' : 'Video kecil'}</b>
        <IconButton icon={Copy} tip="Duplikat" keys={keyText('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} />
      </div>
      <PartOf o={o} />
      {o.type === 'text' ? <TextFields o={o} set={set} /> : o.type === 'shape' ? <ShapeFields o={o} set={set} /> : o.type === 'video' ? <PipFields o={o} set={set} /> : (
        <Section title="Tampilan">
          <Slider label="Ukuran" value={o.width} min={0.05} max={1.5} step={0.005} mul={100} unit="%" onChange={(width, f) => set({ width }, f)} />
          <Slider label="Sudut membulat" value={o.radius} min={0} max={0.5} step={0.005} mul={200} unit="%" onChange={(radius, f) => set({ radius }, f)} />
          <Slider label="Kejelasan" value={pose.opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => put({ opacity }, f)} />
          <CutFields o={o} set={set} />
        </Section>
      )}
      {o.type === 'image' && <MovingPicture o={o} set={set} />}
      {o.type !== 'text' && o.type !== 'shape' && <Section title="Warna" aside={overlayAside({ grade: o.grade, color: o.tone })} open={false}><OverlayLook look={{ grade: o.grade, color: o.tone }} src={`/api/media/${encodeURIComponent(o.mediaId)}/frame?t=${o.type === 'video' ? pipSource(o, o.start + o.duration / 2).toFixed(2) : 0}&w=192&h=108`} set={set} /></Section>}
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
      <AnimSection o={o} set={set} />
      <BlendSection o={o} set={set} />
      <Section title="Waktu" aside={`${clock(o.start)} sampai ${clock(o.start + o.duration)}`} open={false}>
        <Slider label="Tampil selama" value={o.duration} min={0.3} max={Math.max(15, o.duration)} step={0.1} digits={1} unit=" dtk" onChange={(duration, f) => set({ duration }, f)} />
        {part && <Slider label="Muncul setelah" hint="Dihitung dari awal grupnya" value={o.start - part.start} min={0} max={Math.max(0.1, part.duration - 0.2)} step={0.05} digits={2} unit=" dtk" onChange={(after, f) => { const start = part.start + after; set({ start, duration: Math.max(0.2, o.start + o.duration - start) }, f); }} />}
      </Section>
    </>
  );
}

/** Kecepatan dan pengulangan gambar bergerak (GIF, WebP, APNG). */
function MovingPicture({ o, set }: { o: ImageOverlay; set: SetOverlay }) {
  const anim = useMedia(o.mediaId)?.anim;
  if (!anim) return null;
  const once = animSeconds(anim) / o.speed;
  return (
    <Section title="Gambar bergerak" aside={`${once.toFixed(1).replace('.', ',')} dtk sekali putar`}>
      <Slider label="Kecepatan" value={o.speed} min={0.25} max={4} step={0.05} digits={2} unit="x" origin={1} onChange={(speed, f) => set({ speed }, f)} />
      <Switch label="Ulangi terus" hint="Bila mati, geraknya sekali lalu berhenti di gambar terakhir" checked={o.repeat} onChange={(repeat) => set({ repeat })} />
      {Math.abs(o.duration - once) > 0.05 && <Button size="small" onClick={() => set({ duration: Math.max(0.3, once) })}>Tampilkan tepat satu putaran</Button>}
    </Section>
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

/** Menempel di layar, atau menempel pada tempat di dalam video. */
function PlaceSection({ o }: { o: Overlay }) {
  const c = useCurrentClip(), many = (o.anchor?.keys.length ?? 0) > 1, is360 = useEditor((s) => s.project!.output === '360');
  return (
    <Section title={is360 ? 'Letak di video 360' : 'Tempel di lokasi'} aside={o.anchor ? (many ? 'ikut objek' : 'menempel') : undefined} open={is360 || o.anchor !== null || (o.type === 'image' && canCoverBottom())}>
      {o.anchor
        ? <><p className="hint">{coversBottom(o) ? 'Menutup bagian tepat di bawah kamera sepanjang video. Atur ukurannya di Tampilan.' : many ? 'Bergerak mengikuti objek yang dilacak. Geser di preview untuk mengatur jaraknya dari objek.' : 'Tetap di tempat itu walau kamera menoleh. Geser di preview untuk memindahkannya.'}</p><Button size="small" icon={MapPinOff} onClick={() => unpinOverlay(o)}>Lepas dari lokasi</Button></>
        : is360 ? <p className="hint">Diam di arah depan. Saat penonton menoleh, {o.type === 'text' ? 'teks' : o.type === 'shape' ? 'bentuk' : o.type === 'image' ? 'gambar' : 'video kecil'} ini tertinggal dan hilang dari layar, lalu terlihat lagi saat mereka kembali.</p>
        : <><p className="hint">Seolah benar-benar ada di sana, misalnya nama tempat di atas bangunan. Taruh dulu di posisi yang pas di preview.</p><Button size="small" icon={MapPin} disabled={!c?.media} onClick={() => pinOverlay(o)}>Tempel di lokasi ini</Button></>}
      {is360 && !coversBottom(o) && <Button size="small" icon={Rotate3d} onClick={() => setUi({ dialog: 'viewer' })}>Coba sebagai penonton atau pilih arah</Button>}
      {o.type === 'image' && !coversBottom(o) && canCoverBottom() && <><p className="hint">Untuk menyembunyikan tangan, tongsis, atau tripod, pasang logomu tepat di bawah kamera.</p><Button size="small" icon={ArrowDownToLine} onClick={() => coverBottom(o)}>Tutup bagian bawah kamera</Button></>}
    </Section>
  );
}
