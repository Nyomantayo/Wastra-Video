/** Layar penyusun tur virtual. */
import { ArrowDown, ArrowLeft, ArrowUp, CircleAlert, CircleCheck, Compass, ExternalLink, EllipsisVertical, FolderOpen, ImagePlus, Info, MapPin, Monitor, MonitorPlay, Navigation, PackageCheck, Plus, RefreshCw, Smartphone, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { newId } from '../../../../shared/ops.ts';
import { linkPlaces, removePlace, TOUR_PLACES, TOUR_SPOTS, tourNotes, TourPlace, TourSpot, type Tour } from '../../../../shared/tour.ts';
import { api, ApiError } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { useMedia } from '../../state/app.ts';
import { toast, toastError } from '../../state/ui.ts';
import { pickMedia } from '../../state/uploads.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, ColorField, Empty, IconButton, Progress, Section, Segmented, Spinner, Switch } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import type { Look } from '../../viewer/sphere.ts';
import { mediaReady } from '../common/media.ts';
import { Problem, useKeptJob } from '../common/tasks.tsx';
import { photoUrl, ready, tours, viewUrl } from './api.ts';
import { PlacePicker, type Pick360 } from './PlacePicker.tsx';
import { TourStage } from './Stage.tsx';
import './tur.css';

/** Menyimpan sendiri setelah berhenti mengubah. `flush` dipakai sebelum hal yang memerlukan isi terbaru di server. */
function useTour(id: string) {
  const [tour, setTour] = useState<Tour | null>(null), [error, setError] = useState(''), [state, setState] = useState<'saved' | 'dirty' | 'failed'>('saved'), [past, setPast] = useState<Tour[]>([]), [stored, setStored] = useState<Tour | null>(null);
  const now = useRef<Tour | null>(null), rev = useRef(0), dirty = useRef(false), timer = useRef(0), busy = useRef<Promise<void> | null>(null), key = useRef('');
  useEffect(() => { let on = true; tours.get(id).then((t) => { if (!on) return; now.current = t; rev.current = t.rev; setTour(t); setStored(t); }, (e: Error) => { if (on) setError(e.message); }); return () => { on = false; }; }, [id]);
  const flush = async (): Promise<void> => {
    clearTimeout(timer.current);
    // Satu kiriman pada satu waktu, supaya versi yang lebih lama tidak tiba belakangan.
    while (busy.current) await busy.current;
    if (!dirty.current || !now.current) return;
    dirty.current = false;
    const sent = { ...now.current, rev: rev.current }, work = tours.save(sent).then((t) => { rev.current = t.rev; setStored(t); if (!dirty.current) setState('saved'); }, (e: unknown) => { dirty.current = !(e instanceof ApiError && e.status === 409); setState('failed'); throw e; });
    busy.current = work.then(() => {}, () => {}).then(() => { busy.current = null; });
    await work;
  };
  /** Perubahan beruntun pada hal yang sama (`what`) menjadi satu langkah urungkan. */
  const change = (f: (t: Tour) => Tour, what = '') => {
    const before = now.current;
    if (!before) return;
    const next = f(before);
    if (next === before) return;
    if (!what || what !== key.current) setPast((p) => [...p.slice(-59), before]);
    key.current = what; now.current = next; dirty.current = true; setTour(next); setState('dirty');
    clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush().catch(toastError), 600);
  };
  const undo = () => { const t = past.at(-1); if (!t) return; setPast(past.slice(0, -1)); key.current = ''; now.current = t; dirty.current = true; setTour(t); setState('dirty'); clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush().catch(toastError), 600); };
  const last = useRef(flush); last.current = flush;
  useEffect(() => { const leave = (e: BeforeUnloadEvent) => { if (dirty.current) { void last.current().catch(() => {}); e.preventDefault(); } }; addEventListener('beforeunload', leave); return () => { removeEventListener('beforeunload', leave); void last.current().catch(toastError); }; }, []);
  return { tour, stored, error, state, change, peek: () => now.current, undo: past.length ? undo : null, flush };
}

export default function TurPage({ id }: { id: string }) {
  const { tour, stored, error, state, change, peek, undo, flush } = useTour(id), [at, setAt] = useState<string | null>(null), [spot, setSpot] = useState<string | null>(null), [open, setOpen] = useState<'pick' | 'swap' | 'view' | 'export' | null>(null), [reset, setReset] = useState(0), look = useRef<Look>({ yaw: 0, pitch: 0, fov: 90 });
  useEffect(() => { const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !(e.target as HTMLElement).closest('input, textarea') && !open) { e.preventDefault(); undo?.(); } }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, [undo, open]);
  const notes = useMemo(() => (tour ? tourNotes(tour) : []), [tour]);
  if (error) return <div className="page-wait"><div className="stack"><p>{error}</p><Button onClick={go.home}>Kembali ke beranda</Button></div></div>;
  if (!tour) return <div className="page-wait"><Spinner size={22} /></div>;
  const place = tour.places.find((p) => p.id === at) ?? tour.places[0], index = place ? tour.places.indexOf(place) : -1, chosen = place?.spots.find((s) => s.id === spot) ?? null;
  const edit = (patch: Partial<TourPlace>, what = '') => change((t) => ({ ...t, places: t.places.map((p) => (p.id === place!.id ? { ...p, ...patch } : p)) }), what && `${place!.id} ${what}`);
  const editSpot = (sid: string, patch: Partial<TourSpot>, what = '') => change((t) => ({ ...t, places: t.places.map((p) => (p.id === place!.id ? { ...p, spots: p.spots.map((s) => (s.id === sid ? { ...s, ...patch } : s)) } : p)) }), what && `${sid} ${what}`);
  const show = (pid: string) => { setAt(pid); setSpot(null); };
  const add = (list: Pick360[]) => {
    const fresh = list.map(({ media, t }) => TourPlace.parse({ id: newId('tempat'), mediaId: media.id, t, stab: media.kind === 'image' ? 'off' : 'lock', name: '' }));
    change((t) => ({ ...t, places: [...t.places, ...fresh].slice(0, TOUR_PLACES) })); setOpen(null); show(fresh[0]!.id);
    void flush().catch(toastError);
  };
  const swap = ([x]: Pick360[]) => { edit({ mediaId: x!.media.id, t: x!.t, stab: x!.media.kind === 'image' ? 'off' : 'lock' }); setOpen(null); void flush().catch(toastError); };
  const move = (i: number, d: number) => change((t) => { const p = [...t.places]; p.splice(i + d, 0, ...p.splice(i, 1)); return { ...t, places: p }; });
  const full = !!place && place.spots.length >= TOUR_SPOTS, here = () => ({ yaw: look.current.yaw, pitch: Math.max(-60, Math.min(60, look.current.pitch)) });
  const addInfo = () => { const s = TourSpot.parse({ id: newId('titik'), kind: 'info', ...here() }); edit({ spots: [...place!.spots, s] }); setSpot(s.id); };
  const addGo = (to: string) => { const sid = newId('titik'); change((t) => linkPlaces(t, place!.id, to, here(), true, sid)); setSpot(sid); };
  const others = tour.places.filter((p) => p.id !== place?.id), nameOf = (p: TourPlace) => p.name || `Tempat ${tour.places.indexOf(p) + 1}`;
  const remove = (p: TourPlace) => {
    change((t) => removePlace(t, p.id));
    if (p.id === place?.id) { setAt(null); setSpot(null); }
    // Tombol di pesan ini tidak boleh mengurungkan hal lain yang dikerjakan sesudahnya.
    const after = peek(), undone = () => (peek() === after ? document.getElementById('tur-undo')?.click() : toast('Turnya sudah berubah lagi setelah itu. Tekan Ctrl Z beberapa kali untuk mundur satu per satu.', { ms: 7000 }));
    toast(`“${nameOf(p)}” dihapus dari tur.`, { action: { label: 'Urungkan', run: undone } });
  };
  return (
    <div className="tur">
      <header className="home-bar">
        <IconButton icon={ArrowLeft} tip="Kembali ke beranda" onClick={() => void flush().then(go.home, (e) => { toastError(e); go.home(); })} />
        <input className="tur-name" aria-label="Nama tur" maxLength={100} value={tour.name} onChange={(e) => change((t) => ({ ...t, name: e.target.value || ' ' }), 'nama')} onBlur={() => { const name = tour.name.trim() || 'Tur virtual'; if (name !== tour.name) change((t) => ({ ...t, name }), 'nama'); }} />
        <IconButton id="tur-undo" icon={Undo2} tip="Urungkan" disabled={!undo} onClick={() => undo?.()} />
        <span className="hint" role="status">{state === 'saved' ? 'Tersimpan' : state === 'dirty' ? 'Menyimpan' : 'Belum tersimpan'}</span>
        <span className="grow" />
        <Button icon={MonitorPlay} disabled={!tour.places.length} onClick={() => void flush().then(() => ready(tour.id)).then(() => setOpen('view'), toastError)}>Pratinjau</Button>
        <Button tone="primary" icon={PackageCheck} disabled={!tour.places.length} onClick={() => void flush().then(() => setOpen('export'), toastError)}>Buat file tur</Button>
      </header>
      {!place ? (
        <main className="tur-start"><Empty icon={Compass} title="Mulai dari foto 360 pertama"><p>Satu foto untuk satu tempat, misalnya gerbang desa, balai, lalu air terjun. Sesudah itu hubungkan dengan titik panah.</p><Button tone="primary" size="big" icon={Plus} onClick={() => setOpen('pick')}>Tambah tempat</Button></Empty></main>
      ) : (
        <main>
          <aside className="tur-list" aria-label="Tempat di tur ini">
            <ol>{tour.places.map((p, i) => (
              <li key={p.id}>
                <button type="button" aria-current={p === place || undefined} onClick={() => show(p.id)} onContextMenu={(e) => placeMenu(e, p, i)}>
                  <span className="face">{stored?.places.some((x) => x.id === p.id) ? <img src={photoUrl(tour.id, p, true)} alt="" loading="lazy" draggable={false} /> : <Spinner size={16} />}<b className="num">{i + 1}</b></span>
                  <span className="grow"><span className="ellipsis">{nameOf(p)}</span>{notes.some((n) => n.place === p.id) && <span className="hint">Perlu dilengkapi</span>}</span>
                </button>
                <IconButton icon={EllipsisVertical} size={14} tip="Pilihan tempat" onClick={(e) => placeMenu(e, p, i)} />
              </li>
            ))}</ol>
            <Button block icon={Plus} disabled={tour.places.length >= TOUR_PLACES} onClick={() => setOpen('pick')}>Tambah tempat</Button>
            {tour.places.length > 1 && <p className="hint">Tur dibuka dari tempat nomor 1.</p>}
          </aside>
          <section className="tur-mid">
            <TourStage tour={tour} place={place} saved={!!stored?.places.some((p) => p.id === place.id && p.mediaId === place.mediaId && p.t === place.t && p.stab === place.stab)} chosen={spot} reset={reset} onChoose={setSpot} onLook={(l) => { look.current = l; }} onMove={(sid, to) => editSpot(sid, to, 'letak')} />
            <div className="tur-tools">
              <Button icon={Navigation} disabled={!others.length || full} data-tip={others.length ? undefined : 'Tambah tempat kedua dulu'} onClick={(e) => openMenu(e, others.map((p) => ({ label: `Ke ${nameOf(p)}`, icon: Navigation, run: () => addGo(p.id) })))}>Titik ke tempat lain</Button>
              <Button icon={Info} disabled={full} onClick={addInfo}>Titik keterangan</Button>
              <Button tone="ghost" icon={Compass} onClick={() => { edit({ look: { ...look.current } }); toast('Tempat ini sekarang dibuka dengan arah pandang ini.', { tone: 'success' }); }}>Jadikan arah awal</Button>
              <span className="grow" /><span className="hint">Titik baru muncul di tengah gambar, lalu seret ke tempatnya.</span>
            </div>
          </section>
          <aside className="tur-side">
            {chosen ? <SpotPart key={chosen.id} s={chosen} others={others} nameOf={nameOf} onEdit={(p, w) => editSpot(chosen.id, p, w)} onRemove={() => { edit({ spots: place.spots.filter((s) => s.id !== chosen.id) }); setSpot(null); }} onBack={() => setSpot(null)} onGo={(to) => show(to)} /> : (
              <Section title={`Tempat ${index + 1}`}>
                <label className="stack"><span className="label">Nama tempat</span><input className="field" maxLength={80} placeholder="Contoh: Gerbang desa" value={place.name} onChange={(e) => edit({ name: e.target.value }, 'nama')} /></label>
                <label className="stack"><span className="label">Keterangan</span><textarea className="field" rows={4} maxLength={800} placeholder="Boleh kosong. Pengunjung membukanya dengan tombol i di samping judul." value={place.text} onChange={(e) => edit({ text: e.target.value }, 'teks')} /></label>
                <div className="row"><Button size="small" icon={RefreshCw} onClick={() => setOpen('swap')}>Ganti foto</Button><Button size="small" tone="ghost" icon={Compass} onClick={() => setReset(reset + 1)}>Lihat arah awal</Button></div>
                {place.spots.length > 0 && <ul className="tur-spots">{place.spots.map((s) => <li key={s.id}><button type="button" onClick={() => setSpot(s.id)}>{s.kind === 'go' ? <Navigation size={14} /> : <Info size={14} />}<span className="ellipsis">{s.label || (s.kind === 'go' ? nameOf(tour.places.find((p) => p.id === s.to) ?? place) : 'Keterangan')}</span></button></li>)}</ul>}
              </Section>
            )}
            {notes.length > 0 && <Section title="Yang perlu dilengkapi" aside={notes.length}><ul className="checks">{notes.slice(0, 8).map((n) => <li key={n.text}><CircleAlert size={16} color="var(--accent)" />{n.place && n.place !== place.id ? <button type="button" className="link" onClick={() => show(n.place!)}>{n.text}</button> : <span>{n.text}</span>}</li>)}</ul></Section>}
            <Section title="Seluruh tur" open={false}>
              <label className="stack"><span className="label">Kalimat pembuka</span><textarea className="field" rows={3} maxLength={800} placeholder="Contoh: Selamat datang di desa kami." value={tour.text} onChange={(e) => change((t) => ({ ...t, text: e.target.value }), 'pembuka')} /></label>
              <ColorField label="Warna tombol" value={tour.accent} onChange={(accent) => change((t) => ({ ...t, accent }), 'warna')} />
              <div className="stack"><span className="label">Bahasa tombol di halaman hasil</span><Segmented label="Bahasa tombol" value={tour.lang} onChange={(lang) => change((t) => ({ ...t, lang }))} options={[{ value: 'id', label: 'Indonesia' }, { value: 'en', label: 'Inggris' }]} /><p className="hint">Nama dan keterangan tetap seperti yang kamu tulis.</p></div>
              <Switch label="Sertakan foto 8K" hint="Lebih tajam saat diperbesar di layar besar, tetapi filenya sekitar tiga kali lebih berat. HP tetap memakai yang ringan." checked={tour.sharp} onChange={(sharp) => change((t) => ({ ...t, sharp }))} />
            </Section>
          </aside>
        </main>
      )}
      {(open === 'pick' || open === 'swap') && <PlacePicker one={open === 'swap'} room={open === 'swap' ? 1 : TOUR_PLACES - tour.places.length} onClose={() => setOpen(null)} onPick={open === 'swap' ? swap : add} />}
      {open === 'view' && stored && <ViewDialog tour={stored} place={index + 1} onClose={() => setOpen(null)} />}
      {open === 'export' && stored && <ExportTour tour={stored} notes={notes.length} onClose={() => setOpen(null)} />}
    </div>
  );
  function placeMenu(e: React.MouseEvent, p: TourPlace, i: number) {
    openMenu(e, [
      { label: 'Naikkan', icon: ArrowUp, disabled: i === 0, run: () => move(i, -1) }, { label: 'Turunkan', icon: ArrowDown, disabled: i === tour!.places.length - 1, run: () => move(i, 1) }, 'line',
      { label: 'Hapus dari tur', icon: Trash2, danger: true, run: () => remove(p) },
    ]);
  }
}

function SpotPart({ s, others, nameOf, onEdit, onRemove, onBack, onGo }: { s: TourSpot; others: TourPlace[]; nameOf: (p: TourPlace) => string; onEdit: (p: Partial<TourSpot>, what?: string) => void; onRemove: () => void; onBack: () => void; onGo: (id: string) => void }) {
  const picture = useMedia(s.image), [busy, setBusy] = useState(false), to = others.find((p) => p.id === s.to);
  const choose = async () => { setBusy(true); try { const [m] = await pickMedia(); if (m) { const r = await mediaReady(m); if (r.kind === 'image') onEdit({ image: r.id }); else toast('Pilih file gambar, misalnya JPG atau PNG.', { tone: 'error' }); } } catch (e) { toastError(e); } finally { setBusy(false); } };
  return (
    <Section title={s.kind === 'go' ? 'Titik ke tempat lain' : 'Titik keterangan'}>
      {s.kind === 'go' ? <>
        <label className="stack"><span className="label">Menuju</span><select className="field" value={s.to ?? ''} onChange={(e) => onEdit({ to: e.target.value })}>{others.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}</select></label>
        <label className="stack"><span className="label">Tulisan di bawah panah</span><input className="field" maxLength={60} placeholder={to ? nameOf(to) : ''} value={s.label} onChange={(e) => onEdit({ label: e.target.value }, 'label')} /></label>
        {to && <Button size="small" icon={MapPin} onClick={() => onGo(to.id)}>Buka {nameOf(to)}</Button>}
        <p className="hint">Titik kembali dibuat otomatis di sana. Periksa letaknya, lalu seret ke arah jalan pulangnya.</p>
      </> : <>
        <label className="stack"><span className="label">Judul</span><input className="field" autoFocus maxLength={60} placeholder="Contoh: Bale banjar" value={s.label} onChange={(e) => onEdit({ label: e.target.value }, 'label')} /></label>
        <label className="stack"><span className="label">Keterangan</span><textarea className="field" rows={5} maxLength={800} value={s.text} onChange={(e) => onEdit({ text: e.target.value }, 'teks')} /></label>
        {picture && <div className="tur-image"><Thumb media={picture} /></div>}
        <div className="row"><Button size="small" icon={ImagePlus} busy={busy} onClick={() => void choose()}>{s.image ? 'Ganti gambar' : 'Tambah gambar'}</Button>{s.image && <Button size="small" tone="ghost" onClick={() => onEdit({ image: null })}>Lepas gambar</Button>}</div>
      </>}
      <div className="row between"><Button size="small" tone="ghost" icon={ArrowLeft} onClick={onBack}>Selesai</Button><Button size="small" tone="danger" icon={Trash2} onClick={onRemove}>Hapus titik</Button></div>
    </Section>
  );
}

function ViewDialog({ tour, place, onClose }: { tour: Tour; place: number; onClose: () => void }) {
  const [size, setSize] = useState<'wide' | 'phone'>('wide'), box = useRef<HTMLDivElement>(null), [scale, setScale] = useState(0.7);
  // Halamannya tetap diberi layar 390x844 lalu diperkecil, jadi tata letaknya sama dengan di HP sungguhan.
  useEffect(() => { const watch = new ResizeObserver(([e]) => setScale(Math.min(1, e!.contentRect.height / 844))); watch.observe(box.current!); return () => watch.disconnect(); }, []);
  return (
    <Dialog wide title="Pratinjau tur" onClose={onClose} footer={<><Segmented label="Ukuran layar" value={size} onChange={setSize} options={[{ value: 'wide', label: 'Komputer', icon: Monitor }, { value: 'phone', label: 'HP', icon: Smartphone }]} /><span className="grow" /><a className="btn" href={viewUrl(tour.id, tour.rev)} target="_blank" rel="noreferrer"><ExternalLink size={16} />Buka di tab baru</a></>}>
      <div ref={box} className={`tur-view ${size === 'phone' ? 'hp' : ''}`} style={{ ['--k' as string]: scale }}><iframe key={tour.rev} src={viewUrl(tour.id, tour.rev, place > 1 ? place : 0)} title={`Pratinjau ${tour.name}`} allow="fullscreen" /></div>
    </Dialog>
  );
}

function ExportTour({ tour, notes, onClose }: { tour: Tour; notes: number; onClose: () => void }) {
  const { id, job, follow } = useKeptJob(`tur ${tour.id}`), [error, setError] = useState(''), active = !!id && (!job || job.status === 'running' || job.status === 'queued');
  const start = async () => { setError(''); try { follow(await tours.export(tour.id)); } catch (e) { setError((e as Error).message); } };
  if (job?.status === 'done' && job.output) return (
    <Dialog title="Tur sudah jadi" onClose={onClose} footer={<><span className="grow" /><Button tone="primary" icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder hasil</Button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="row"><CircleCheck size={18} color="var(--good)" /><b className="grow ellipsis" style={{ userSelect: 'text' }}>{job.output.file}</b><span className="muted num">{bytes(job.output.size)}</span></div>
        <div className="howto"><h3>Cara memakainya</h3><ol>
          <li>Di komputer ini: buka folder dengan nama yang sama, lalu klik dua kali <b>index.html</b>. Tidak perlu internet.</li>
          <li>Untuk dikirim: bagikan file ZIP-nya. Penerimanya perlu mengekstrak semuanya dulu.</li>
          <li>Untuk website: unggah seluruh isi foldernya, atau minta pengelola website menaruhnya. Petunjuk lengkapnya ada di <b>BACA-DULU.txt</b>.</li>
        </ol></div>
      </div>
    </Dialog>
  );
  return (
    <Dialog title="Buat file tur" onClose={onClose} footer={active ? <><span className="grow" /><Button tone="ghost" disabled={!job} onClick={() => void api.cancelJob(id!).catch(toastError)}>Batalkan</Button></> : <><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" icon={PackageCheck} onClick={() => void start()}>Buat</Button></>}>
      <div className="stack">
        <p>Hasilnya satu folder dan satu file ZIP berisi halaman web yang bisa dibuka tanpa internet, di komputer maupun HP.</p>
        <p className="hint">Yang ikut hanya foto, tulisan, dan gambar yang kamu pasang. Nama file rekaman, letak GPS, dan data lain dari komputermu tidak ikut.</p>
        {notes > 0 && <p className="note warn">Ada {notes} hal yang belum dilengkapi. Turnya tetap bisa dibuat.</p>}
        {active && <div className="stack"><Progress value={job?.progress ?? 0} /><span className="muted">{job?.message || 'Menyiapkan'}</span></div>}
        {(error || job?.status === 'error') && <Problem text={error || job?.error || 'Tur tidak jadi dibuat.'} />}
      </div>
    </Dialog>
  );
}
