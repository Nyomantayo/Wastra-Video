import { ArrowRightToLine, Pause, Play, SkipBack, SkipForward, Star, TextCursorInput, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { insertOps, overwriteOps } from '../../../../shared/insert.ts';
import { clamp } from '../../../../shared/math.ts';
import { newId, type OpInput } from '../../../../shared/ops.ts';
import type { Media } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { addAudio, IMAGE_SECONDS } from '../../lib/actions.ts';
import { mediaUrl } from '../../lib/api.ts';
import { clock, mediaDetail } from '../../lib/format.ts';
import { useMedia } from '../../state/app.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { track } from '../../ui/drag.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, IconButton } from '../../ui/kit.tsx';
import { openMediaDialog, organize } from './state.ts';

/** Bagian yang akan dipakai: yang ditandai, atau seluruhnya. */
export const partOf = (m: Media): { in: number; out: number } => (m.kind === 'image' ? { in: 0, out: IMAGE_SECONDS } : m.mark ? { in: m.mark.from, out: Math.min(m.mark.to, m.duration) } : { in: 0, out: m.duration });
/** Taruh rekaman di playhead. */
export function placeAt(m: Media, how: 'insert' | 'overwrite' | 'end') {
  const p = useEditor.getState().project;
  if (!p) return false;
  const part = partOf(m), t = player.time;
  if (m.kind === 'audio') return !!addAudio(m, 'music', t, { in: part.in, duration: part.out - part.in });
  const id = newId('clip'), clip = { mediaId: m.id, ...part }, ops: OpInput[] = how === 'end' ? [{ op: 'clip.add', clip: { ...clip, id } }] : how === 'insert' ? insertOps(p, t, clip, id) : overwriteOps(p, t, clip, id);
  if (!commit(ops)) return false;
  select({ kind: 'clip', id });
  const placed = player.layout.find((x) => x.clip.id === id);
  if (placed && !player.playing) player.seek(placed.start);
  return true;
}

/** Jendela putar kecil: lihat rekaman sebelum dipakai, tandai bagian terbaiknya, lalu taruh ke timeline. */
export function SourceDialog({ id }: { id: string }) {
  const m = useMedia(id), video = useRef<HTMLVideoElement>(null), bar = useRef<HTMLDivElement>(null), [t, setT] = useState(m?.mark?.from ?? 0), [playing, setPlaying] = useState(false), [mark, setMark] = useState(m?.mark ?? null), close = () => openMediaDialog(null);
  useEffect(() => { player.pause(); }, []);
  // Posisi putar mengikuti gambar yang tampil, bukan kabar "timeupdate" yang hanya datang empat kali per detik.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => { if (video.current) setT(video.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  if (!m) return null;
  const still = m.kind === 'image', total = m.duration, step = 1 / (m.fps || 10), seek = (v: number) => { const x = clamp(v, 0, Math.max(0, total - step / 2)); setT(x); if (video.current) video.current.currentTime = x; };
  const save = (next: typeof mark) => { setMark(next); void organize([m.id], { mark: next }); };
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) { if (mark && (t >= mark.to - 0.05 || t < mark.from)) seek(mark.from); void v.play().catch(() => {}); } else v.pause(); };
  const setIn = () => save({ from: t, to: mark && mark.to > t + 0.05 ? mark.to : total }), setOut = () => { if (t > 0.05) save({ from: mark && mark.from < t - 0.05 ? mark.from : 0, to: t }); };
  const place = (how: 'insert' | 'overwrite' | 'end') => { if (placeAt({ ...m, ...(mark ? { mark } : {}) }, how)) close(); };
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const act = { ' ': toggle, i: setIn, o: setOut, ArrowLeft: () => seek(t - (e.shiftKey ? 1 : step)), ArrowRight: () => seek(t + (e.shiftKey ? 1 : step)), Home: () => seek(0), End: () => seek(total) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!act || still || (e.key === ' ' && (e.target as HTMLElement).closest('button'))) return;
    e.preventDefault(); e.stopPropagation(); act();
  };
  const at = (e: { clientX: number }) => { const r = bar.current!.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * total; };
  const scrub = (e: PointerEvent<HTMLDivElement>) => { video.current?.pause(); seek(at(e)); track(e, (_x, _y, ev) => seek(at(ev)), () => {}); };
  const edge = (side: 'from' | 'to') => (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    video.current?.pause();
    let next = mark!;
    track(e, (_x, _y, ev) => { const v = at(ev); next = side === 'from' ? { ...mark!, from: Math.min(v, mark!.to - 0.1) } : { ...mark!, to: Math.max(v, mark!.from + 0.1) }; setMark(next); seek(next[side]); }, () => save(next));
  };
  const pos = (v: number) => `${(v / Math.max(0.001, total)) * 100}%`, length = still ? IMAGE_SECONDS : mark ? mark.to - mark.from : total;
  return (
    <Dialog title={m.name} onClose={close} wide footer={<>
      <span className="grow hint num">{still ? `Foto, tampil ${IMAGE_SECONDS} detik` : mark ? `Bagian terpilih ${clock(length)}` : `Seluruhnya ${clock(length)}`}</span>
      {m.kind === 'audio' ? <Button tone="primary" icon={TextCursorInput} onClick={() => place('insert')}>Tambah di playhead</Button> : <>
        <Button tone="ghost" icon={ArrowRightToLine} data-tip="Setelah klip terakhir" onClick={() => place('end')}>Taruh di akhir</Button>
        <Button data-tip="Menutupi klip yang ada mulai dari playhead. Panjang video tidak berubah." onClick={() => place('overwrite')}>Timpa di playhead</Button>
        <Button tone="primary" icon={TextCursorInput} data-tip="Klip sesudahnya mundur" onClick={() => place('insert')}>Sisipkan di playhead</Button>
      </>}
    </>}>
      <div className="source-view" onKeyDown={keys}>
        <div className="screen-box" data-kind={m.kind}>
          {still ? <img src={mediaUrl.proxy(m.id)} alt="" /> : <video ref={video} src={mediaUrl.proxy(m.id)} onClick={toggle} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onLoadedMetadata={() => seek(t)} onTimeUpdate={(e) => { if (mark && !e.currentTarget.paused && e.currentTarget.currentTime >= mark.to) { e.currentTarget.pause(); seek(mark.to); } }} />}
          {m.is360 && <span className="badge-360">360°</span>}
        </div>
        {!still && <>
          <div className="scrub" ref={bar} role="slider" tabIndex={0} aria-label="Posisi putar" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(t)} aria-valuetext={clock(t)} onPointerDown={scrub}>
            {mark && <><i className="part" style={{ left: pos(mark.from), width: pos(mark.to - mark.from) }} /><i className="edge" style={{ left: pos(mark.from) }} onPointerDown={edge('from')} /><i className="edge end" style={{ left: pos(mark.to) }} onPointerDown={edge('to')} /></>}
            <i className="head" style={{ left: pos(t) }} />
          </div>
          <div className="row source-tools">
            <IconButton icon={SkipBack} tip="Satu frame mundur" keys="←" onClick={() => seek(t - step)} />
            <IconButton icon={playing ? Pause : Play} tip={playing ? 'Berhenti' : 'Putar'} keys="Spasi" size={18} onClick={toggle} />
            <IconButton icon={SkipForward} tip="Satu frame maju" keys="→" onClick={() => seek(t + step)} />
            <span className="num muted">{clock(t)} / {clock(total)}</span>
            <span className="grow" />
            <Button size="small" data-tip="Bagian terbaik mulai di sini" data-keys="I" onClick={setIn}>Tandai awal</Button>
            <Button size="small" data-tip="Bagian terbaik selesai di sini" data-keys="O" onClick={setOut}>Tandai akhir</Button>
            {mark && <IconButton icon={X} tip="Hapus tanda" onClick={() => save(null)} />}
            <IconButton icon={Star} tip={m.favorite ? 'Hapus dari favorit' : 'Jadikan favorit'} on={!!m.favorite} onClick={() => void organize([m.id], { favorite: !m.favorite })} />
          </div>
        </>}
        <p className="hint">{mediaDetail(m)}{m.is360 && '. Rekaman 360 tampil sebagai panorama; arah kameranya diatur setelah ada di timeline.'}</p>
      </div>
    </Dialog>
  );
}
