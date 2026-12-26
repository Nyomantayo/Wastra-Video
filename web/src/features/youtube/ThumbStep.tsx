import { Download, Images, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cameraAt } from '../../../../shared/camera.ts';
import { clamp } from '../../../../shared/math.ts';
import { ThumbDesign, thumbNotes, type ThumbText } from '../../../../shared/thumb.ts';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { cleanCamera } from '../../lib/camera-edit.ts';
import { bytes, clock } from '../../lib/format.ts';
import { useEditor } from '../../state/editor.ts';
import { toastError } from '../../state/ui.ts';
import { Button, Slider } from '../../ui/kit.tsx';
import { thumbUrl, v2, type ThumbBase, type ThumbPick } from '../common/api.ts';
import { Problem } from '../common/tasks.tsx';
import { setDraftOf, useDraft } from './draft.ts';
import { ThumbPanel } from './ThumbPanel.tsx';
import { ThumbStage, usePictures, type View } from './ThumbStage.tsx';
import './thumb.css';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ThumbStep() {
  const [draft, set] = useDraft(), project = useEditor((s) => s.project!), total = projectDuration(project), end = Math.max(0, total - 0.05), [first] = useState(() => ThumbDesign.parse({ t: clamp(player.time, 0, end) })), saved = draft.design ?? first, d = saved.t > end ? { ...saved, t: end } : saved;
  const c = currentClip(d.t, player.layout), camera = c?.is360 ? cleanCamera({ ...cameraAt(c.clip.camera, c.source), ...d.view }) : null, look: View | null = camera && { yaw: camera.yaw, pitch: camera.pitch, fov: camera.fov, lens: camera.lens };
  const [base, setBase] = useState<ThumbBase | null>(null), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState(''), [erasing, setErasing] = useState(false), [words, setWords] = useState<ThumbText | null>(null), [stamp, setStamp] = useState(0), [again, setAgain] = useState(0), pictures = usePictures(base);
  const latest = useRef(d), unsaved = useRef(false), writing = useRef(Promise.resolve()), change = (patch: Partial<ThumbDesign>) => { latest.current = { ...latest.current, ...patch }; unsaved.current = true; set({ design: latest.current }); };
  latest.current = d;
  // Satu tulisan pada satu waktu, supaya sampul yang lama tidak menimpa yang baru.
  const write = (design: ThumbDesign) => { unsaved.current = false; const done = writing.current.then(async () => setDraftOf(project.id, { thumb: await v2.thumbnail(project.id, design) })); writing.current = done.catch(() => {}); return done; };
  // Yang langsung menekan Lanjut atau menutup jendela tetap mendapat file sampul yang terbaru.
  useEffect(() => () => { if (unsaved.current) void write(latest.current).catch(toastError); }, []);

  // Bahan gambarnya hanya diminta ulang bila sumbernya berubah; tulisan dan letak digambar di sini juga.
  const source = JSON.stringify([Math.round(d.t * 100) / 100, d.view, d.erase, d.subject?.model ?? null, project.rev]), seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current, timer = setTimeout(async () => {
      setBusy(d.subject && !base?.subject ? 'Memisahkan dari latar, beberapa detik' : 'Mengambil gambar');
      setError('');
      try { const b = await v2.thumbBase(project.id, d); if (n === seq.current) setBase(b); } catch (e) { if (n === seq.current) setError(message(e)); } finally { if (n === seq.current) setBusy(null); }
    }, base ? 250 : 0);
    return () => clearTimeout(timer);
  }, [source, again]);
  // Berkasnya ditulis server sesaat setelah pilihan berhenti berubah.
  const full = JSON.stringify(d), wrote = useRef('');
  useEffect(() => {
    if (!base || busy || error || wrote.current === full) return;
    const timer = setTimeout(async () => { try { await write(d); wrote.current = full; setStamp(Date.now()); } catch (e) { setError(message(e)); } }, 900);
    return () => clearTimeout(timer);
  }, [full, base, busy, error]);

  const phone = useRef<HTMLCanvasElement>(null), side = useRef<HTMLCanvasElement>(null);
  const drawn = (from: HTMLCanvasElement, w: ThumbText | null) => { setWords(w); for (const to of [phone.current, side.current]) { const x = to?.getContext('2d'); if (!x || !to) continue; x.imageSmoothingQuality = 'high'; x.drawImage(from, 0, 0, to.width, to.height); } };
  const viewUrl = (l: View) => `/api/media/${encodeURIComponent(c!.media!.id)}/frame?${new URLSearchParams({ t: String(c!.source), yaw: String(l.yaw), pitch: String(l.pitch), fov: String(l.fov), lens: String(l.lens), stab: c!.clip.stabilization, w: '640', h: '360' })}`;
  const title = draft.title || project.name, long = clock(total).replace(/^0(?=\d:)/, ''), notes = thumbNotes(d, words);
  return (
    <div className="thumb-maker">
      <div className="stack">
        <ThumbStage design={d} pictures={pictures} busy={busy} erasing={erasing} look={look} viewUrl={viewUrl} onChange={change} onErased={() => setErasing(false)} onDrawn={drawn} />
        {error && <Problem text={error} onRetry={() => { setError(''); setAgain(again + 1); }} />}
        {notes.map((n) => <p key={n} className="note bad" role="status">{n}</p>)}
        <Slider label="Ambil dari detik ke" value={d.t} min={0} max={Math.max(0.1, total)} step={0.1} digits={1} onChange={(t) => change({ t: Math.min(end, t), view: null, erase: [] })} />
        <Picks project={project.id} rev={project.rev} t={d.t} onPick={(t) => change({ t, view: null, erase: [] })} />
        <div className="thumb-small" aria-label="Tampilan di YouTube">
          <figure><div><canvas ref={phone} width={480} height={270} /><b>{long}</b></div><figcaption><i /><span>{title}<small>Di beranda HP</small></span></figcaption></figure>
          <figure className="side"><div><canvas ref={side} width={336} height={189} /><b>{long}</b></div><figcaption><span>{title}<small>Di daftar samping</small></span></figcaption></figure>
        </div>
      </div>
      <div className="stack">
        <ThumbPanel d={d} look={look} erasing={erasing} onErase={setErasing} onChange={change} />
        {draft.thumb && stamp > 0 && !error && <>
          <a className="btn block" href={`${draft.thumb.url}?v=${stamp}`} download={draft.thumb.file}><Download size={16} />Unduh sampul</a>
          <p className="hint"><Images size={12} style={{ verticalAlign: -2 }} /> Sudah tersimpan di folder hasil sebagai {draft.thumb.file} ({bytes(draft.thumb.size)}).</p>
        </>}
      </div>
    </div>
  );
}

const found = new Map<string, ThumbPick[]>();
/** Gambar yang tajam, terang, dan berwarna dari seluruh video. */
function Picks({ project, rev, t, onPick }: { project: string; rev: number; t: number; onPick: (t: number) => void }) {
  const key = `${project} ${rev}`, [list, setList] = useState(found.get(key) ?? null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const find = async () => { setBusy(true); setError(''); try { const { picks } = await v2.thumbPicks(project); found.set(key, picks); setList(picks); } catch (e) { setError(message(e)); } finally { setBusy(false); } };
  if (!list) return <div className="stack" style={{ gap: 6 }}><div className="row"><Button size="small" icon={Sparkles} busy={busy} onClick={() => void find()}>{busy ? 'Melihat seluruh video' : 'Carikan gambar terbaik'}</Button></div>{error && <p className="note bad">{error}</p>}</div>;
  return <div className="thumb-picks" role="group" aria-label="Gambar pilihan">{list.map((p) => <button key={p.t} type="button" aria-pressed={Math.abs(p.t - t) < 0.06} aria-label={`Gambar di ${clock(p.t)}`} onClick={() => onPick(p.t)}><img src={thumbUrl(p.file)} alt="" draggable={false} /><span className="num">{clock(p.t)}</span></button>)}</div>;
}
