import { Camera, Check, ChevronLeft, Crosshair, EyeOff, ImagePlus, Type, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { shown } from '../../../../shared/slot.ts';
import { layoutClips, toTimelineTime } from '../../../../shared/timeline.ts';
import { useCurrentClip } from '../../lib/actions.ts';
import { clock } from '../../lib/format.ts';
import { useApp, whenReady } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { toastError } from '../../state/ui.ts';
import { pickFiles, uploadAll } from '../../state/uploads.ts';
import { Button, Segmented, Switch } from '../../ui/kit.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { More, Tool } from '../common/bits.tsx';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { applyCamera, applyCensor, applySticker, forget, retry, startPicking, stillUsed, stopPicking, trackable, useFollow, type Tracked, type Used } from './follow.ts';
import type { Feel } from './path.ts';

export function FollowObject() {
  const picking = useFollow((s) => s.picking), id = useEditor((s) => s.project!.id), result = useFollow((s) => (s.result?.projectId === id ? s.result : null)), fromHere = useFollow((s) => s.fromHere);
  const { task } = useTask('track'), c = useCurrentClip(), ok = trackable(c);
  return (
    <Tool main icon={Crosshair} title="Ikuti objek" text="Tunjuk orang atau benda di video. Kamera, sensor, atau teks lalu mengikutinya.">
      {task ? <TaskStatus of="track" onRetry={retry} note="Jangan tutup jendela hitam Wastra Video. Kamu boleh lanjut mengedit." />
        : picking ? <div className="stack"><p className="note">Klik objeknya di preview, atau tarik kotak di sekelilingnya.</p><Button block onClick={stopPicking}>Batal</Button></div>
        : result ? <Apply r={result} is360={!!c?.is360} />
        : <>
          <Button block tone="primary" icon={Crosshair} disabled={!ok} onClick={startPicking}>Pilih objek di preview</Button>
          {!ok && <p className="hint">{c ? 'Klip di bawah playhead adalah gambar. Pilih klip video.' : 'Masukkan video ke timeline dulu.'}</p>}
          {ok && <More><Switch label="Mulai dari playhead" hint="Bagian klip sebelum playhead tidak berubah." checked={fromHere} onChange={(v) => useFollow.setState({ fromHere: v })} /></More>}
        </>}
    </Tool>
  );
}

function Apply({ r, is360 }: { r: Tracked; is360: boolean }) {
  const [images, setImages] = useState(false), feel = useFollow((s) => s.feel), first = r.keys[0]!.t, end = r.keys.at(-1)!.t, part = first > r.from + 0.4 || end < r.to - 0.4;
  const project = useEditor((s) => s.project!), placed = layoutClips(project.clips).find((x) => x.clip.id === r.clipId), at = (t: number) => clock(Math.max(0, placed ? toTimelineTime(placed, t) : t));
  const used = (Object.keys(r.used) as Used[]).filter((u) => stillUsed(r, u, project));
  if (images) return <PickImage onBack={() => setImages(false)} />;
  return (
    <div className="stack" style={{ gap: 12 }}>
      <p className="note">{part ? <span className="warn">Objek hanya terlihat dari {at(first)} sampai {at(end)}. </span> : 'Objek terlacak sampai habis. '}{r.gaps.length > 0 && <span className="warn">Sempat hilang di {r.gaps.slice(0, 2).map(([a, b]) => `${at(a)} sampai ${at(b)}`).join(' dan ')}{r.gaps.length > 2 && ` serta ${r.gaps.length - 2} bagian lain`}. </span>}Putar video: lingkaran kuning harus tetap di objeknya.</p>
      <div className="uses">
        <Use icon={Camera} label={is360 ? 'Kamera mengikuti' : 'Bingkai mengikuti'} used={used} of="camera" tip={is360 ? 'Kamera menoleh pelan supaya objek tetap di tengah. Gerakan kamera lama di klip ini diganti.' : 'Bagian yang terlihat bergeser mengikuti objek. Pas untuk membuat video tegak dari video mendatar.'} onClick={applyCamera} />
        <Use icon={EyeOff} label="Tutup dengan sensor" used={used} of="censor" tip="Kotak-kotak buram yang ikut bergerak, misalnya untuk wajah atau plat nomor" onClick={() => applyCensor()} />
        <Use icon={Type} label="Tempel teks" used={used} of="text" tip="Teks melayang di atas objek" onClick={() => applySticker({ type: 'text' })} />
        <Use icon={ImagePlus} label="Tempel gambar" used={used} of="image" tip="Gambar atau stiker di atas objek" onClick={() => setImages(true)} />
      </div>
      {(is360 || used.includes('camera')) && <div className="stack" style={{ gap: 7 }}>
        <span className="label">{is360 ? 'Gerakan kamera' : 'Gerakan bingkai'}</span>
        <Segmented<Feel> label="Gerakan" value={feel} onChange={(v) => { useFollow.setState({ feel: v }); if (used.includes('camera')) applyCamera(); }} options={[{ value: 'santai', label: 'Santai', tip: 'Paling halus, objek boleh sedikit bergeser dari tengah' }, { value: 'normal', label: 'Normal' }, { value: 'rapat', label: 'Rapat', tip: 'Objek hampir selalu tepat di tengah' }]} />
      </div>}
      <div className="row"><Button className="grow" onClick={() => { forget(); startPicking(); }}>Pilih objek lain</Button><Button className="grow" onClick={forget}>Selesai</Button></div>
    </div>
  );
}

function Use({ icon: Icon, label, tip, used, of, disabled, onClick }: { icon: LucideIcon; label: string; tip: string; used: Used[]; of: Used; disabled?: boolean; onClick: () => void }) {
  const done = used.includes(of);
  return <button type="button" className="use" data-tip={tip} disabled={disabled} data-done={done || undefined} onClick={onClick}><Icon size={18} strokeWidth={1.8} /><span>{label}</span>{done && <Check size={14} className="tick" />}</button>;
}

function PickImage({ onBack }: { onBack: () => void }) {
  const media = useApp((s) => s.media), images = shown(media).filter((m) => m.kind === 'image' && m.status === 'ready' && !m.is360), [busy, setBusy] = useState(false);
  const use = (mediaId: string) => { applySticker({ type: 'image', mediaId }); onBack(); };
  const upload = async () => {
    const files = await pickFiles('.png,.jpg,.jpeg,.webp', false);
    if (!files.length) return;
    setBusy(true);
    try { const [m] = await uploadAll(files); if (m) use((await whenReady(m.id)).id); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div className="row"><Button size="small" tone="ghost" icon={ChevronLeft} onClick={onBack}>Kembali</Button><span className="label">Pilih gambar</span></div>
      {images.length > 0 && <div className="sticker-grid">{images.map((m) => <button key={m.id} type="button" data-tip={m.name} aria-label={`Tempel ${m.name}`} onClick={() => use(m.id)}><Thumb media={m} /></button>)}</div>}
      <Button block icon={ImagePlus} busy={busy} onClick={() => void upload()}>Ambil dari komputer</Button>
    </div>
  );
}
