import { CircleAlert, Clapperboard, Image as Picture, ImagePlay, ListOrdered, Music } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { LOOP_LIMIT, OUTPUTS, partsOf, sized, SIZES, SPLITS, TARGETS, type OutputFormat, type Split, type TargetId } from '../../../../shared/deliver.ts';
import { withoutEmpty } from '../../../../shared/slot.ts';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { api } from '../../lib/api.ts';
import { bytes, clock } from '../../lib/format.ts';
import { getMedia, putJob, useApp } from '../../state/app.ts';
import { flush, useEditor } from '../../state/editor.ts';
import { EmptyWarning } from '../contoh/Slots.tsx';
import { setUi, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Options, Segmented, Spinner, Switch } from '../../ui/kit.tsx';
import { More } from '../common/bits.tsx';
import { exportApi, type FormatInfo, type Wanted } from './api.ts';
import { Folder, JobProgress, JobResult, JobStopped, Save } from './JobView.tsx';
import { isActive, lasts, usePreview, type Guess } from './state.ts';

type Kind = 'video' | 'audio' | 'loop' | 'still';
type Target = TargetId | 'custom';
const KINDS = [{ value: 'video', label: 'Video', icon: Clapperboard }, { value: 'audio', label: 'Suara saja', icon: Music }, { value: 'loop', label: 'GIF', icon: ImagePlay }, { value: 'still', label: 'Satu gambar', icon: Picture }] as const;
const LIMITS = [10, 16, 25, 100] as const;
const pick = (list: OutputFormat[]) => list.map((value) => ({ value, label: OUTPUTS[value].label, hint: OUTPUTS[value].hint }));

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), jobs = useApp((s) => s.jobs), running = jobs.find((j) => j.type === 'export' && j.projectId === project.id && isActive(j));
  const [jobId, setJobId] = useState<string | null>(running?.id ?? null), job = jobs.find((j) => j.id === jobId);
  if (!job) return <Setup onClose={onClose} onStart={setJobId} waiting={jobs.filter((j) => j.type === 'export' && isActive(j)).length} />;
  const active = isActive(job), done = job.status === 'done' && !!job.output, again = () => setJobId(null), others = jobs.filter((j) => j.type === 'export' && isActive(j) && j.id !== job.id).length;
  return (
    <Dialog title={active ? (job.status === 'queued' ? 'Menunggu giliran' : 'Sedang mengekspor') : done ? 'Selesai' : 'Ekspor berhenti'} onClose={onClose} wide={done} footer={
      active ? <><Button tone="ghost" onClick={() => void api.cancelJob(job.id).catch(toastError)}>Batalkan</Button><Button tone="ghost" icon={ListOrdered} onClick={() => setUi({ dialog: 'queue' })}>{others ? `Antrean (${others + 1})` : 'Antrean'}</Button><Button tone="ghost" onClick={again}>Ekspor jenis lain</Button><Button onClick={onClose}>Lanjut mengedit</Button></>
      : done ? <><Button tone="ghost" onClick={again}>Ekspor lagi</Button><Folder /><Save job={job} /></>
      : <><Button tone="ghost" onClick={onClose}>Tutup</Button><Button tone="primary" onClick={again}>Coba lagi</Button></>
    }>
      {active && <><JobProgress job={job} /><p className="hint" style={{ marginTop: 12 }}>Kamu boleh menutup jendela ini. Ekspor tetap berjalan, dan kemajuannya terlihat di kanan atas.</p></>}
      {done && <JobResult job={job} />}
      {!active && !done && <JobStopped job={job} />}
    </Dialog>
  );
}

const Row = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="stack" style={{ gap: 5 }}><div className="row"><span className="grow">{label}</span>{children}</div>{hint && <p className="hint">{hint}</p>}</div>;

function Setup({ onClose, onStart, waiting }: { onClose: () => void; onStart: (id: string) => void; waiting: number }) {
  const project = useEditor((s) => s.project!), { width: W, height: H, fps } = project.canvas, has360 = useMemo(() => project.clips.some((c) => getMedia(c.mediaId)?.is360), [project.clips]), whole = projectDuration(withoutEmpty(project, getMedia).project), here = player.time;
  const marked = project.range && project.range.from < whole ? { from: project.range.from, to: Math.min(whole, project.range.to) } : null, tall = H > W, long = whole > LOOP_LIMIT;
  const [kind, setKind] = useState<Kind>('video'), [mode, setMode] = useState<'flat' | '360'>(has360 ? project.output : 'flat'), [target, setTarget] = useState<Target>(tall ? 'vertical' : 'youtube'), [o, setO] = useState<Wanted>(TARGETS[tall ? 'vertical' : 'youtube'].options);
  const [audio, setAudio] = useState<OutputFormat>('mp3'), [loop, setLoop] = useState<Wanted>({ format: 'gif', size: 360, fps: 15 }), [still, setStill] = useState<OutputFormat>('png'), [part, setPart] = useState<'all' | 'marked'>('all'), [split, setSplit] = useState<Split | null>(null), [busy, setBusy] = useState(false), [formats, setFormats] = useState<FormatInfo[] | null>(null);
  useEffect(() => { void exportApi.formats().then(setFormats).catch(() => setFormats([])); }, []);
  const able = (f: OutputFormat) => formats?.find((x) => x.id === f)?.ready !== false, slow = (f: OutputFormat) => !!formats?.find((x) => x.id === f)?.slow;
  const only = marked && (part === 'marked' || (kind === 'loop' && long)), at360 = mode === '360' && (kind === 'video' || kind === 'still'), parts = useMemo(() => Object.fromEntries((Object.keys(SPLITS) as Split[]).map((s) => [s, partsOf(project, s).length])) as Record<Split, number>, [project]);
  const range = only ? { range: 'marked' as const } : {}, flat = { mode: 'flat' as const };
  const wanted: Wanted = kind === 'audio' ? { format: audio, ...flat, ...range, ...(split && { split }) } : kind === 'loop' ? { ...loop, ...flat, ...range } : kind === 'still' ? { format: still, mode, t: player.frameTime }
    : { ...o, mode, ...range, ...(split && !o.targetBytes && { split }), ...(at360 && { size: undefined, targetBytes: undefined }) };
  const guess = usePreview(project.id, project.rev, wanted), quality = o.quality ?? 'high', format = o.format ?? 'mp4';
  const custom = (patch: Wanted) => { setO({ ...o, targetBytes: undefined, ...patch }); setTarget('custom'); };
  const choose = (t: Target) => { setTarget(t); if (t !== 'custom') setO(TARGETS[t].options); };
  const start = async () => {
    setBusy(true);
    player.pause();
    try { await flush(); const j = await exportApi.start(project.id, wanted); putJob(j); onStart(j.id); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const targets = (Object.keys(TARGETS) as TargetId[]).filter((t) => !at360 || t === 'youtube' || t === 'archive').map((value) => ({ value: value as Target, label: TARGETS[value].label, hint: TARGETS[value].hint as string }));
  const biggest = Math.min(W, H);
  return (
    <Dialog title="Ekspor" onClose={onClose} wide footer={<>
      <Summary guess={guess} fps={kind === 'video' || kind === 'loop'} silent={kind === 'still'} audio={kind === 'audio'} />
      {waiting > 0 && <Button tone="ghost" icon={ListOrdered} onClick={() => setUi({ dialog: 'queue' })}>Antrean ({waiting})</Button>}
      <Button tone="primary" size="big" busy={busy} disabled={!!guess.error} onClick={() => void start()}>{waiting ? 'Masukkan antrean' : 'Ekspor'}</Button>
    </>}>
      <div className="stack" style={{ gap: 16 }}>
        <EmptyWarning />
        <Segmented label="Jenis hasil" value={kind} options={KINDS} onChange={(k) => { setKind(k); setSplit(null); }} />
        {kind === 'video' && <div className="export-grid">
          <div className="stack">
            {has360 && <Segmented label="Jenis video" value={mode} onChange={(m) => { setMode(m); if (m === '360') choose('youtube'); }} options={[{ value: 'flat', label: 'Video biasa', tip: 'Persis seperti yang terlihat di preview' }, { value: '360', label: 'Video 360', tip: 'Penonton memutar pandangan sendiri. Gerakan kamera dan bingkai tidak dipakai' }]} />}
            <h3>Untuk apa</h3>
            <Options label="Untuk apa" value={target} onChange={choose} options={[...targets, ...(target === 'custom' ? [{ value: 'custom' as const, label: 'Atur sendiri', hint: 'Sesuai pilihan lanjutan' }] : [])]} />
            {target === 'vertical' && !tall && <p className="hint">Proyek ini mendatar, jadi di HP tampil kecil. <button type="button" className="link" onClick={() => setUi({ dialog: 'shorts' })}>Salin menjadi video tegak</button> dulu supaya memenuhi layar.</p>}
            {at360 && target === 'youtube' && <p className="hint">Sampul, judul, dan petunjuk mengunggahnya ada di <button type="button" className="link" onClick={() => setUi({ dialog: 'youtube' })}>Siapkan untuk YouTube</button>. Untuk Google Maps, pakai <button type="button" className="link" onClick={() => setUi({ dialog: 'streetview' })}>Siapkan untuk Street View</button>.</p>}
          </div>
          <div className="stack">
            {target === 'whatsapp' ? <>
              <h3>Ukuran file paling besar</h3>
              <Segmented label="Ukuran file paling besar" value={String((o.targetBytes ?? 16e6) / 1e6)} options={LIMITS.map((n) => ({ value: String(n), label: `${n} MB` }))} onChange={(v) => setO({ ...o, targetBytes: Number(v) * 1e6 })} />
              <p className="hint">WhatsApp menerima video sampai 16 MB, email biasanya 25 MB. Gambarnya dikecilkan seperlunya supaya tetap enak dilihat.</p>
            </> : target === 'archive' ? <>
              <h3>Jenis file</h3>
              <Options label="Jenis file" value={format} onChange={(f) => setO({ ...o, format: f })} options={pick(able('prores') ? ['master', 'prores'] : ['master'])} />
              {guess.data?.deep && format === 'master' && <p className="hint">Sebagian rekamanmu 10-bit. ProRes menyimpannya utuh, H.264 meringkasnya ke 8-bit.</p>}
            </> : <>
              <h3>Kualitas</h3>
              <Options label="Kualitas" value={quality} onChange={(q) => setO({ ...o, quality: q })} options={[{ value: 'high', label: 'Tinggi', hint: 'Paling tajam' }, { value: 'medium', label: 'Sedang', hint: 'File setengahnya, cukup untuk media sosial' }, { value: 'small', label: 'Kecil', hint: 'Seperempatnya, untuk contoh atau pratinjau' }]} />
              {at360 && <><h3>Ukuran</h3><Segmented label="Lebar panorama" value={String(o.width ?? 3840)} onChange={(v) => setO({ ...o, width: Number(v) as 3840 })} options={[{ value: '3840', label: '4K' }, { value: '5760', label: '5,7K' }, { value: '7680', label: '8K' }]} /><p className="hint">Di YouTube, 8K terlihat jauh lebih tajam karena penonton hanya melihat sebagian gambarnya.</p></>}
            </>}
            <Parts marked={marked} only={!!only} whole={whole} onChange={setPart} />
            <More label="Pilihan lanjutan">
              {target !== 'archive' && target !== 'whatsapp' && <Row label="Jenis file" hint={`${OUTPUTS[format].hint}.${slow(format) ? ' Di komputer ini membuatnya lama, karena kartu grafisnya belum mendukung.' : ''}`}>
                <select className="field" aria-label="Jenis file" value={format} onChange={(e) => custom({ format: e.target.value as OutputFormat })}>{(['mp4', 'hevc', 'av1', 'master', 'prores'] as const).filter((f) => able(f) || f === format).map((f) => <option key={f} value={f}>{OUTPUTS[f].label}</option>)}</select>
              </Row>}
              {!at360 && target !== 'whatsapp' && <Row label="Ukuran gambar" hint={o.size && o.size > biggest ? 'Lebih besar dari proyekmu, jadi gambarnya diperbesar. YouTube memberi mutu lebih baik untuk 4K.' : undefined}>
                <select className="field" aria-label="Ukuran gambar" value={o.size && o.size !== biggest ? o.size : ''} onChange={(e) => custom({ size: Number(e.target.value) || undefined })}><option value="">Sama dengan proyek</option>{SIZES.filter((s) => s >= 480 && s !== biggest).map((s) => { const r = sized(W, H, s); return <option key={s} value={s}>{s === 2160 ? '4K' : `${s}p`} ({r.width}×{r.height})</option>; })}</select>
              </Row>}
              <Row label="Gambar per detik">
                <select className="field" aria-label="Gambar per detik" value={o.fps && o.fps !== fps ? o.fps : ''} onChange={(e) => { const v = { fps: Number(e.target.value) || undefined }; if (target === 'whatsapp') setO({ ...o, ...v }); else custom(v); }}><option value="">Sama dengan proyek ({String(fps).replace('.', ',')})</option>{[24, 25, 30, 50, 60].filter((f) => f !== fps).map((f) => <option key={f} value={f}>{f}</option>)}</select>
              </Row>
              {(format === 'mp4' || format === 'hevc' || format === 'av1') && target !== 'whatsapp' && <Switch label="Warna 10-bit" hint={`${guess.data?.deep ? 'Rekamanmu ada yang 10-bit. ' : ''}Peralihan langit lebih halus.${format === 'mp4' ? ' File menjadi H.265.' : ''} Beberapa HP dan aplikasi lama tidak bisa memutarnya.`} checked={o.depth === 10} onChange={(v) => custom({ depth: v ? 10 : undefined })} />}
              {!o.targetBytes && <Splits split={split} parts={parts} onChange={setSplit} />}
            </More>
          </div>
        </div>}
        {kind === 'audio' && <div className="export-grid">
          <div className="stack"><h3>Jenis file</h3><Options label="Jenis file" value={audio} onChange={setAudio} options={pick(able('mp3') ? ['mp3', 'm4a', 'wav'] : ['m4a', 'wav'])} /></div>
          <div className="stack"><Parts marked={marked} only={!!only} whole={whole} onChange={setPart} always /><More label="Pilihan lanjutan"><Splits split={split} parts={parts} onChange={setSplit} /></More></div>
        </div>}
        {kind === 'loop' && <div className="export-grid">
          <div className="stack"><h3>Jenis file</h3><Options label="Jenis file" value={loop.format!} onChange={(f) => setLoop({ ...loop, format: f })} options={pick(able('webp') ? ['gif', 'webp'] : ['gif'])} />
            {long && !marked ? <p className="hint">Paling panjang {LOOP_LIMIT} detik. Tandai bagian yang mau dipakai di timeline: tekan I di awalnya dan O di akhirnya, lalu buka jendela ini lagi.</p> : <Parts marked={marked} only={!!only} whole={whole} onChange={setPart} locked={long} />}</div>
          <div className="stack"><h3>Ukuran</h3><Segmented label="Ukuran" value={String(loop.size)} onChange={(v) => setLoop({ ...loop, size: Number(v) })} options={[{ value: '360', label: 'Kecil' }, { value: '480', label: 'Sedang' }, { value: '720', label: 'Besar' }]} />
            <h3>Kehalusan gerak</h3><Segmented label="Kehalusan gerak" value={String(loop.fps)} onChange={(v) => setLoop({ ...loop, fps: Number(v) })} options={[{ value: '10', label: 'Hemat' }, { value: '15', label: 'Cukup' }, { value: '24', label: 'Halus' }]} />
            <p className="hint">Makin besar dan halus, filenya cepat sekali membengkak. GIF tidak punya suara.</p></div>
        </div>}
        {kind === 'still' && <div className="export-grid">
          <div className="stack"><img className="result" src={`/api/projects/${encodeURIComponent(project.id)}/frame?t=${player.frameTime.toFixed(4)}&w=640&mode=${mode}&rev=${project.rev}`} alt="Gambar yang akan disimpan" /><p className="hint">Gambar di {clock(here)}. Untuk gambar lain, tutup jendela ini dan geser playhead.</p></div>
          <div className="stack"><h3>Jenis file</h3><Options label="Jenis file" value={still} onChange={setStill} options={pick(['png', 'jpg'])} />{has360 && <Segmented label="Bentuk gambar" value={mode} onChange={setMode} options={[{ value: 'flat', label: 'Seperti preview' }, { value: '360', label: 'Panorama 360' }]} />}</div>
        </div>}
        {guess.error && <p className="note warn row"><CircleAlert size={16} style={{ flex: 'none' }} /><span>{guess.error}</span></p>}
      </div>
    </Dialog>
  );
}

function Parts({ marked, only, whole, onChange, locked, always }: { marked: { from: number; to: number } | null; only: boolean; whole: number; onChange: (v: 'all' | 'marked') => void; /** seluruh video terlalu panjang untuk jenis file ini */ locked?: boolean; always?: boolean }) {
  if (!marked) return always ? <><h3>Bagian</h3><p className="hint">Seluruh video, {clock(whole, 0)}. Untuk sebagian saja, tandai awalnya dengan I dan akhirnya dengan O di timeline.</p></> : null;
  return <><h3>Bagian</h3><Options label="Bagian yang diekspor" value={only ? 'marked' : 'all'} onChange={onChange} options={[{ value: 'all', label: 'Seluruh video', hint: locked ? 'Terlalu panjang untuk jenis file ini' : clock(whole, 0), disabled: locked }, { value: 'marked', label: 'Hanya yang ditandai', hint: `${clock(marked.from)} sampai ${clock(marked.to)}` }]} /></>;
}
function Splits({ split, parts, onChange }: { split: Split | null; parts: Record<Split, number>; onChange: (s: Split | null) => void }) {
  return (
    <Row label="Pisah menjadi beberapa file" hint={split ? `Menjadi ${parts[split]} file, masing-masing diberi nama sesuai bagiannya.` : parts.chapters || parts.markers ? undefined : 'Untuk memisah per bab, tekan M di awal tiap bagian pada timeline.'}>
      <select className="field" aria-label="Pisah menjadi beberapa file" value={split ?? ''} onChange={(e) => onChange((e.target.value || null) as Split | null)}><option value="">Tidak</option>{(Object.keys(SPLITS) as Split[]).filter((s) => parts[s] > 0).map((s) => <option key={s} value={s}>{SPLITS[s]} ({parts[s]})</option>)}</select>
    </Row>
  );
}
function Summary({ guess: { data: d, loading, error }, fps, silent, audio }: { guess: Guess; fps: boolean; silent: boolean; audio: boolean }) {
  if (error || !d) return <span className="grow muted">{loading && <Spinner />}</span>;
  const e = d.estimate;
  return (
    <span className="grow summary-line num">
      <span>{[silent ? null : clock(d.duration, 0), audio ? null : `${d.width}×${d.height}`, fps ? `${String(Math.round(d.fps * 100) / 100).replace('.', ',')} fps` : null, d.files > 1 ? `${d.files} file` : null].filter(Boolean).join(' · ')}</span>
      {!silent && <span className="muted">{loading ? <><Spinner size={12} /> Mengukur ukuran dan waktunya</> : e ? `Kira-kira ${bytes(e.bytes ?? 0)}, jadi dalam ${lasts(e.seconds)}` : 'Ukurannya bisa diperkirakan setelah ekspor yang berjalan selesai'}</span>}
    </span>
  );
}
