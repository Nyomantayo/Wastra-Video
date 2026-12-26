/** Menyiapkan foto dan video 360 untuk Google Street View. Yang mengunggah tetap pemakai sendiri. */
import { Camera, CircleAlert, CircleCheck, ExternalLink, FileUp, FolderOpen, MapPinned } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { StreetViewInfo } from '../../../../server/features/streetview.ts';
import { cameraAt } from '../../../../shared/camera.ts';
import type { Job } from '../../../../shared/project.ts';
import { compass, readPlace, type Check } from '../../../../shared/streetview.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { api, ApiError } from '../../lib/api.ts';
import { bytes, clock } from '../../lib/format.ts';
import { putJob, useApp } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { track } from '../../ui/drag.ts';
import { Button, Progress, Segmented, Slider, Spinner } from '../../ui/kit.tsx';
import type { SavedFile } from '../common/api.ts';
import { Problem } from '../common/tasks.tsx';
import { addRouteFile } from '../rute/api.ts';
import './streetview.css';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)), turn = (v: number) => ((v % 360) + 540) % 360 - 180;
async function call<T>(project: string, what: 'check' | 'photo' | 'video', body: object): Promise<T> {
  const res = await fetch(`/api/projects/${encodeURIComponent(project)}/streetview/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), data = await res.json().catch(() => ({ error: 'Server tidak menjawab' }));
  if (!res.ok) throw new ApiError(data.error, res.status);
  return data as T;
}
type Clip360 = NonNullable<ReturnType<typeof currentClip>>;

export function StreetViewDialog({ onClose }: { onClose: () => void }) {
  const [c] = useState(() => { player.pause(); return currentClip(); }), [kind, setKind] = useState<'photo' | 'video'>('photo');
  if (!c?.media || !c.is360) return <Dialog title="Google Street View" onClose={onClose}><p>Street View memerlukan rekaman 360. Letakkan playhead di klip 360 dulu, lalu buka lagi jendela ini.</p></Dialog>;
  return (
    <Dialog wide title="Siapkan untuk Google Street View" onClose={onClose} footer={<span className="grow muted">Tidak ada yang diunggah otomatis. Kamu sendiri yang mengunggahnya nanti.</span>}>
      <div className="stack" style={{ gap: 16 }}>
        {c.media.kind !== 'image' && <Segmented label="Jenis" value={kind} onChange={setKind} options={[{ value: 'photo', label: 'Foto 360 di satu titik' }, { value: 'video', label: 'Video 360 di sepanjang jalan' }]} />}
        {kind === 'photo' ? <PhotoPart c={c} /> : <VideoPart c={c} />}
      </div>
    </Dialog>
  );
}

/** Keterangan jejak dan letak dari server; diminta ulang saat rute proyek berubah. */
function useInfo(body: Record<string, unknown>): { info: StreetViewInfo | null; error: string; again: () => void } {
  const project = useEditor((s) => s.project!), [info, setInfo] = useState<StreetViewInfo | null>(null), [error, setError] = useState(''), [n, setN] = useState(0), key = JSON.stringify(body);
  useEffect(() => {
    let on = true;
    const timer = setTimeout(() => void call<StreetViewInfo>(project.id, 'check', body).then((r) => { if (on) { setInfo(r); setError(''); } }, (e) => { if (on) setError(message(e)); }), 200);
    return () => { on = false; clearTimeout(timer); };
  }, [key, project.routes, project.id, n]);
  return { info, error, again: () => setN(n + 1) };
}
const Checks = ({ list }: { list: readonly Check[] }) => <ul className="checks">{list.map((c) => <li key={c.text}>{c.ok ? <CircleCheck size={16} color="var(--good)" /> : <CircleAlert size={16} color="var(--accent)" />}<span>{c.text}</span></li>)}</ul>;
function AddTrack({ has }: { has: boolean }) {
  const file = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const take = async (f: File) => { setBusy(true); try { await addRouteFile(f); } catch (e) { toastError(e); } finally { setBusy(false); } };
  return <div className="row"><input ref={file} type="file" accept=".gpx,.kml,.kmz,.fit" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f); }} /><Button size="small" icon={FileUp} busy={busy} onClick={() => file.current?.click()}>{has ? 'Pakai jejak lain' : 'Tambah file GPX atau KML'}</Button></div>;
}
const Untimed = ({ info }: { info: StreetViewInfo }) => (!info.sources.length && info.untimed.length ? <p className="note warn">Rute “{info.untimed.at(-1)}” digambar di peta, jadi tidak menyimpan jam. Yang diperlukan adalah jejak yang direkam sambil berjalan.</p> : null);
function Sources({ info, value, onChange }: { info: StreetViewInfo; value: string | null; onChange: (id: string) => void }) {
  return info.sources.length > 1 ? <div className="cat-chips" role="group" aria-label="Jejak GPS">{info.sources.map((s) => <button key={s.id} type="button" aria-pressed={(value ?? info.source) === s.id} onClick={() => onChange(s.id)}>{s.name}</button>)}</div> : null;
}

function PhotoPart({ c }: { c: Clip360 }) {
  const project = useEditor((s) => s.project!), media = c.media!, [source, setSource] = useState<string | null>(null), { info, error } = useInfo({ mediaId: media.id, t: c.source, ...(source && { source }) });
  const [yaw, setYaw] = useState(() => turn(cameraAt(c.clip.camera, c.source).yaw)), [facing, setFacing] = useState<'none' | 'course' | 'own' | null>(null), [own, setOwn] = useState(0), [text, setText] = useState(''), [busy, setBusy] = useState(false), [fail, setFail] = useState(''), [saved, setSaved] = useState<(SavedFile & { checks: Check[] }) | null>(null);
  const way = facing ?? (info?.course != null ? 'course' : 'none'), heading = way === 'course' ? info?.course ?? null : way === 'own' ? own : null, typed = useMemo(() => readPlace(text), [text]), wrong = !!text.trim() && !typed, place = typed ?? info?.place ?? null;
  const picture = `/api/media/${encodeURIComponent(media.id)}/frame?${new URLSearchParams({ t: String(c.source), yaw: '0', pitch: '0', stab: c.clip.stabilization, projection: 'equirect', w: '1920', h: '960' })}`;
  const save = async () => { setBusy(true); setFail(''); try { setSaved(await call(project.id, 'photo', { mediaId: media.id, t: c.source, stab: c.clip.stabilization, yaw, heading, ...(source && { source }), ...(text.trim() && { place: text }) })); } catch (e) { setFail(message(e)); } finally { setBusy(false); } };
  if (saved) return (
    <div className="stack" style={{ gap: 14 }}>
      <Saved files={[saved]} onBack={() => setSaved(null)} back="Ubah fotonya" />
      <Checks list={saved.checks} />
      <HowTo link="https://www.google.com/maps" name="Google Maps">
        <li>Buka Google Maps di komputer, atau aplikasi Google Maps di HP Android, lalu cari nama tempatnya.</li>
        <li>Di halaman tempat itu, tekan <b>Tambahkan foto</b>, lalu pilih <b>{saved.file}</b>.</li>
        <li>Google mengenalinya sebagai foto 360 dari tanda di dalam filenya. Fotonya bisa baru muncul beberapa hari kemudian.</li>
      </HowTo>
    </div>
  );
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="sv-pano" style={{ backgroundImage: `url("${picture}")`, backgroundPositionX: `calc(50% - var(--w) * ${yaw / 360})` }} role="slider" aria-label="Arah tengah foto" aria-valuemin={-180} aria-valuemax={180} aria-valuenow={Math.round(yaw)} tabIndex={0}
        ref={(e) => { if (e) e.style.setProperty('--w', `${e.clientWidth}px`); }}
        onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0; if (d) { e.preventDefault(); setYaw(turn(yaw + d)); } }}
        onPointerDown={(e) => { const w = e.currentTarget.clientWidth; e.currentTarget.style.setProperty('--w', `${w}px`); track(e, (dx) => setYaw(turn(yaw - (dx / w) * 360)), () => {}); }}>
        <span>{heading === null ? 'Tengah foto' : `Tengah foto: ${compass(heading)}`}</span>
      </div>
      <div className="sv-two">
        <div className="stack">
          <h3>Arah kompas</h3>
          <Segmented label="Arah kompas tengah foto" value={way} onChange={setFacing} options={[...(info?.course != null ? [{ value: 'course' as const, label: 'Searah jalan' }] : []), { value: 'own', label: 'Isi sendiri' }, { value: 'none', label: 'Tidak tahu' }]} />
          {way === 'own' && <Slider label="Menghadap" value={own} min={0} max={359} step={1} unit="°" hint="0 = utara, 90 = timur, 180 = selatan, 270 = barat" onChange={setOwn} />}
          <p className="hint">{way === 'course' ? `Menurut jejak GPS, kamu sedang berjalan ke ${compass(info!.course!)}. Geser fotonya sampai jalan di depanmu berada di garis tengah.` : way === 'own' ? 'Geser fotonya sampai sesuatu yang kamu tahu arahnya berada di garis tengah, lalu isi arahnya.' : 'Google Maps memakai arah ini untuk menghadapkan foto ke jalan yang benar. Aplikasi kompas di HP bisa membantu.'}</p>
        </div>
        <div className="stack">
          <h3>Letak</h3>
          {info?.place && !typed && <p className="row"><MapPinned size={16} /><span className="num">{info.place.lat.toFixed(5)}, {info.place.lon.toFixed(5)}</span><span className="muted">dari jejak GPS</span></p>}
          <input className="field" aria-label="Koordinat atau tautan Google Maps" placeholder={info?.place ? 'Ganti dengan koordinat lain' : 'Contoh: -8.4095, 115.1889'} value={text} onChange={(e) => setText(e.target.value)} />
          {wrong ? <p className="note bad" role="status">Letaknya tidak terbaca. Tempel dua angka, atau tautan panjang dari kolom alamat Google Maps.</p> : typed ? <p className="hint"><span className="num">Terbaca: {typed.lat.toFixed(5)}, {typed.lon.toFixed(5)}.</span> <a className="link" href={`https://www.google.com/maps?q=${typed.lat},${typed.lon}`} target="_blank" rel="noreferrer">Periksa di Google Maps</a></p> : <p className="hint">Di Google Maps, klik kanan titiknya lalu klik angka koordinatnya untuk menyalin.</p>}
          {info && !typed && <Untimed info={info} />}
          {info && <Sources info={info} value={source} onChange={setSource} />}
          {info && <AddTrack has={info.sources.length > 0} />}
        </div>
      </div>
      {(error || fail) && <Problem text={error || fail} />}
      <div className="row"><Button tone="primary" size="big" icon={Camera} busy={busy} disabled={wrong} onClick={() => void save()}>Simpan foto Street View</Button><span className="muted">JPG 360{info ? `, ${info.width}×${info.width / 2}` : ''}{place ? '' : ', tanpa letak'}</span></div>
    </div>
  );
}

function VideoPart({ c }: { c: Clip360 }) {
  const project = useEditor((s) => s.project!), media = c.media!, [part, setPart] = useState<'clip' | 'all' | 'own'>(c.clip.out - c.clip.in >= 120 ? 'clip' : 'all'), [range, setRange] = useState({ from: c.clip.in, to: c.clip.out }), [source, setSource] = useState<string | null>(null), [width, setWidth] = useState(0), [fps, setFps] = useState<'auto' | 'own'>('auto');
  const from = part === 'all' ? 0 : part === 'clip' ? c.clip.in : range.from, to = part === 'all' ? media.duration : part === 'clip' ? c.clip.out : range.to, { info, error, again } = useInfo({ mediaId: media.id, t: from, from, to, ...(source && { source }), ...(width && { width }) });
  const [id, setId] = useState<string | null>(null), [fail, setFail] = useState(''), job = useApp((s) => s.jobs.find((j) => j.id === id)) as Job | undefined, active = job?.status === 'running' || job?.status === 'queued', done = job?.status === 'done' ? (job.result as { gpx: SavedFile; checks: Check[] } | undefined) : undefined;
  const w = width || info?.width || 3840, usable = !!info?.video.track && info.video.track.covered >= 0.02;
  const start = async () => { setFail(''); try { const j = await call<Job>(project.id, 'video', { mediaId: media.id, from, to, width: w, fps, stab: c.clip.stabilization, ...(source && { source }) }); putJob(j); setId(j.id); } catch (e) { setFail(message(e)); } };
  if (done && job?.output) return (
    <div className="stack" style={{ gap: 14 }}>
      <Saved files={[job.output as SavedFile, done.gpx]} onBack={() => setId(null)} back="Buat lagi" />
      <Checks list={done.checks} />
      <HowTo link="https://streetviewstudio.maps.google.com/" name="Street View Studio">
        <li>Buka Street View Studio, masuk dengan akun Google, lalu tekan <b>Upload</b> dan pilih <b>{job.output.file}</b>.</li>
        <li>Tekan <b>More</b> (Lainnya) di kanan bawah, pilih <b>Upload GPX file</b>, lalu pilih <b>{done.gpx.file}</b>.</li>
        <li>Tekan <b>OK</b> dan periksa apakah garis di peta mengikuti jalan yang kamu lewati.</li>
        <li>Google memprosesnya beberapa hari. Kalau halamannya tertutup saat mengunggah, pilih lagi file yang sama untuk melanjutkan.</li>
      </HowTo>
    </div>
  );
  return (
    <div className="sv-two">
      <div className="stack">
        <h3>Bagian yang dipakai</h3>
        <Segmented label="Bagian rekaman" value={part} onChange={(v) => { if (v === 'own') setRange({ from, to }); setPart(v); }} options={[{ value: 'all', label: 'Seluruh rekaman' }, { value: 'clip', label: 'Klip ini' }, { value: 'own', label: 'Pilih sendiri' }]} />
        {part === 'own' && <><Slider label="Mulai" value={range.from} min={0} max={media.duration} step={1} unit=" dtk" onChange={(v) => setRange((r) => ({ from: Math.min(v, media.duration - 2), to: Math.max(r.to, Math.min(v, media.duration - 2) + 2) }))} /><Slider label="Selesai" value={range.to} min={0} max={media.duration} step={1} unit=" dtk" onChange={(v) => setRange((r) => ({ from: Math.min(r.from, Math.max(2, v) - 2), to: Math.max(2, v) }))} /></>}
        <p className="hint">Diambil dari rekaman aslinya ({clock(to - from)}), tanpa potongan, teks, atau perubahan kecepatan di timeline. Google mencocokkan setiap gambar dengan jam GPS, jadi urutannya harus asli.</p>
        <h3>Ukuran</h3>
        {(info?.width ?? 0) > 3840 && <Segmented label="Ukuran video" value={String(w)} onChange={(v) => setWidth(Number(v))} options={[...new Set([info!.width, 5760, 3840])].filter((x) => x <= info!.width).map((x) => ({ value: String(x), label: x >= 7680 ? '8K' : x >= 5600 ? '5.7K' : '4K' }))} />}
        <Segmented label="Gambar per detik" value={fps} onChange={setFps} options={[{ value: 'auto', label: `Ringkas, ${info?.video.fps ?? 5} per detik` }, { value: 'own', label: 'Seperti aslinya' }]} />
        <p className="hint">Street View hanya memakai beberapa gambar tiap detik. Pilihan ringkas membuat filenya jauh lebih kecil, jadi mengunggahnya lebih cepat. Suaranya tidak ikut disimpan.</p>
      </div>
      <div className="stack">
        <h3>Pemeriksaan</h3>
        {error ? <Problem text={error} onRetry={again} /> : !info ? <div className="row muted"><Spinner />Memeriksa rekaman</div> : <><Checks list={info.video.checks} />{!info.sources.length && <p className="hint">Rekaman 360 biasanya tidak menyimpan GPS. Nyalakan aplikasi perekam jalan di HP atau jam tangan (Strava, Garmin, Komoot, GPS Logger) selama merekam, lalu ekspor jejaknya sebagai GPX.</p>}<Untimed info={info} /><Sources info={info} value={source} onChange={setSource} /><AddTrack has={info.sources.length > 0} /></>}
        <p className="hint">Paling baik direkam di luar ruangan. Mulai dan akhiri di tempat yang langitnya terbuka supaya GPS-nya tepat.</p>
        {fail && <Problem text={fail} />}
        {active && job ? <div className="stack"><Progress value={job.progress} /><div className="row between"><span className="muted">{job.status === 'queued' ? 'Menunggu pekerjaan lain selesai' : job.message || 'Menyiapkan'}</span><b className="num">{Math.round(job.progress * 100)}%</b></div><Button size="small" tone="ghost" onClick={() => void api.cancelJob(job.id).catch(toastError)}>Batalkan</Button></div> : <>
          {job?.status === 'error' && <Problem text={job.error ?? 'Videonya tidak jadi dibuat.'} />}
          <Button tone="primary" size="big" disabled={!usable} onClick={() => void start()}>Buat video dan file GPX</Button>
        </>}
      </div>
    </div>
  );
}

function Saved({ files, onBack, back }: { files: SavedFile[]; onBack: () => void; back: string }) {
  return <>{files.map((f) => <div key={f.file} className="row"><CircleCheck size={18} color="var(--good)" /><b className="grow ellipsis" style={{ userSelect: 'text' }}>{f.file}</b><span className="muted num">{bytes(f.size)}</span></div>)}<div className="row"><Button tone="primary" icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder hasil</Button><Button tone="ghost" onClick={onBack}>{back}</Button></div></>;
}
const HowTo = ({ link, name, children }: { link: string; name: string; children: ReactNode }) => <div className="howto"><div className="row between"><h3>Cara mengunggah</h3><a className="btn small" href={link} target="_blank" rel="noreferrer"><ExternalLink size={14} />Buka {name}</a></div><ol>{children}</ol></div>;
