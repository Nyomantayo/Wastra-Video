import { Check, Clapperboard, CircleCheck } from 'lucide-react';
import { useState } from 'react';
import type { Media } from '../../../../shared/project.ts';
import { layoutClips } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { clock } from '../../lib/format.ts';
import { isVoice } from '../../panels/MusicPanel.tsx';
import { getMedia, useApp } from '../../state/app.ts';
import { select, undo, useEditor } from '../../state/editor.ts';
import { toastError, useUi } from '../../state/ui.ts';
import { done } from '../common/done.ts';
import { ACCEPT_AUDIO, pickFiles, uploadAll } from '../../state/uploads.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, cx, Empty, Options, Segmented, Slider } from '../../ui/kit.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { v2, type AutoEditResult, type EditStyle } from '../common/api.ts';
import { runTask, TaskStatus, useTask } from '../common/tasks.tsx';

const LENGTHS = ['30', '60', '120', '300'] as const;
const usable = (m: Media) => m.status === 'ready' && m.kind !== 'audio' && !m.hidden;

export function AutoEditDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), media = useApp((s) => s.media).filter(usable), songs = useApp((s) => s.media).filter((m) => m.kind === 'audio' && m.status === 'ready' && !isVoice(m) && m.duration > 8);
  const [chosen, setChosen] = useState<string[]>(() => { const used = [...new Set(project.clips.map((c) => c.mediaId))].filter((id) => { const m = getMedia(id); return m && usable(m); }); return used.length ? used : media.filter((m) => m.is360).slice(0, 6).map((m) => m.id); });
  const [duration, setDuration] = useState(60), [style, setStyle] = useState<EditStyle>('santai'), [musicId, setMusic] = useState(''), [result, setResult] = useState<AutoEditResult | null>(null), { task } = useTask('autoedit');
  const total = chosen.reduce((s, id) => s + (getMedia(id)?.kind === 'image' ? 5 : getMedia(id)?.duration ?? 0), 0);
  const start = async () => {
    player.pause();
    const out = await runTask('autoedit', 'Menonton rekamanmu', async (x) => (await x.job(() => v2.autoEdit(project.id, { mediaIds: chosen, duration: Math.min(duration, Math.max(5, total)), style, ...(musicId && { musicId }) }))).result as AutoEditResult);
    if (!out) return;
    setResult(out);
    player.seek(0);
    if (useUi.getState().dialog !== 'autoedit') done('Video otomatis sudah tersusun di timeline. Putar untuk melihatnya.', 12000);
  };
  if (result) return <Result r={result} onClose={onClose} />;
  if (task && !task.error) return <Dialog title="Menyusun video" onClose={onClose} footer={<Button onClick={onClose}>Lanjut di belakang</Button>}><TaskStatus of="autoedit" note="Setiap rekaman ditonton untuk mencari bagian yang menarik. Biasanya butuh beberapa menit, dan jendela ini boleh ditutup." /></Dialog>;
  return (
    <Dialog wide title="Edit otomatis" onClose={onClose} footer={<>
      <span className="grow hint">{project.clips.length || project.audio.length || project.overlays.length ? 'Klip, teks, dan suara di timeline sekarang akan diganti. Bisa dikembalikan dengan Ctrl Z.' : ''}</span>
      <Button tone="primary" size="big" icon={Clapperboard} disabled={!chosen.length} onClick={() => void start()}>Susun video</Button>
    </>}>
      <div className="stack" style={{ gap: 18 }}>
        <TaskStatus of="autoedit" onRetry={() => void start()} />
        <div className="stack">
          <div className="row between"><h3>Rekaman yang dipakai</h3>{media.length > 0 && <span className="hint num">{chosen.length} dipilih, {clock(total, 0)}</span>}</div>
          {!media.length ? <Empty icon={Clapperboard} title="Belum ada rekaman"><p>Masukkan video lewat panel Media dulu.</p></Empty> : (
            <div className="pick-grid">
              {media.map((m) => {
                const on = chosen.includes(m.id);
                return (
                  <button key={m.id} type="button" aria-pressed={on} className={cx('pick-card', on && 'on')} onClick={() => setChosen(on ? chosen.filter((x) => x !== m.id) : [...chosen, m.id])} title={m.name}>
                    <span className="pic"><Thumb media={m} />{on && <i><Check size={13} strokeWidth={3} /></i>}{m.is360 && <span className="badge-360">360°</span>}</span><span className="ellipsis">{m.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="export-grid">
          <div className="stack">
            <h3>Lama video</h3>
            <Segmented label="Lama video" value={(LENGTHS as readonly string[]).includes(String(duration)) ? (String(duration) as (typeof LENGTHS)[number]) : null} onChange={(v) => setDuration(Number(v))} options={[{ value: '30', label: '30 dtk' }, { value: '60', label: '1 mnt' }, { value: '120', label: '2 mnt' }, { value: '300', label: '5 mnt' }]} />
            <Slider label="Atur sendiri" value={duration} min={10} max={600} step={5} unit=" dtk" onChange={setDuration} />
            {chosen.length > 0 && duration > total && <p className="hint">Rekaman yang dipilih hanya {clock(total, 0)}, jadi videonya paling lama segitu.</p>}
            <h3 style={{ marginTop: 6 }}>Musik</h3>
            <div className="row">
              <select className="field" aria-label="Musik" value={musicId} onChange={(e) => setMusic(e.target.value)}><option value="">Tanpa musik</option>{songs.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
              <Button onClick={() => void pickFiles(ACCEPT_AUDIO, false).then(uploadAll).then(([m]) => { if (m) setMusic(m.id); }).catch(toastError)}>Tambah lagu</Button>
            </div>
            <p className="hint">Dengan musik, pergantian gambar mengikuti ketukannya.</p>
          </div>
          <div className="stack">
            <h3>Gaya</h3>
            <Options<EditStyle> label="Gaya" value={style} onChange={setStyle} options={[
              { value: 'santai', label: 'Santai', hint: 'Potongan panjang, cocok untuk vlog dan jalan-jalan' },
              { value: 'energik', label: 'Energik', hint: 'Potongan cepat, cocok untuk olahraga dan ringkasan' },
              { value: 'sinematik', label: 'Sinematik', hint: 'Gerakan kamera pelan, cocok untuk pemandangan' },
            ]} />
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function Result({ r, onClose }: { r: AutoEditResult; onClose: () => void }) {
  const clips = useEditor((s) => s.project!.clips), layout = layoutClips(clips);
  const scenes = r.scenes.flatMap((s) => { const p = layout.find((x) => x.clip.id === s.clipId); return p ? [{ ...s, p }] : []; });
  return (
    <Dialog title="Video sudah disusun" onClose={onClose} footer={<><Button tone="ghost" onClick={() => { undo(); onClose(); }}>Kembalikan yang lama</Button><Button tone="primary" onClick={() => { onClose(); player.seek(0); player.play(); }}>Tonton hasilnya</Button></>}>
      <div className="stack">
        <div className="row" style={{ alignItems: 'flex-start' }}><CircleCheck size={18} color="var(--good)" style={{ flex: 'none', marginTop: 1 }} /><p>{r.summary}</p></div>
        <ul className="rows scene-list">
          {scenes.map(({ p, reason }) => <li key={p.clip.id}><button type="button" onClick={() => { select({ kind: 'clip', id: p.clip.id }); player.seek(p.start + 0.05); onClose(); }}><span className="hint num">{clock(p.start, 0)}</span><span className="grow">{reason}</span></button></li>)}
        </ul>
        <p className="hint">Semua potongan tetap bisa diubah seperti biasa di timeline.</p>
      </div>
    </Dialog>
  );
}
