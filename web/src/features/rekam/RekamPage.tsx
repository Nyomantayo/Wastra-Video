import { AppWindow, ChevronLeft, Mic, MonitorPlay, Presentation, RefreshCw, TriangleAlert, UserRound, Video, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FRAME, FRAME_BACKGROUNDS, type Recording } from '../../../../shared/rekam.ts';
import { Offline, TopBar } from '../../home/TopBar.tsx';
import { clock, bytes } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Button, cx, Options, Progress, Section, Segmented, Slider, Spinner, Switch } from '../../ui/kit.tsx';
import { recApi } from './api.ts';
import { Control, Meter } from './Control.tsx';
import type { Codec, Quality } from './encoder.ts';
import { PromptEditor, Prompter } from './Prompter.tsx';
import { loadPrompt } from './prompter.ts';
import { RecordingList, useRecordings } from './RecordingList.tsx';
import {
  begin, bitrates, blocker, bytesPerSecond, closeControl, closeDevices, matchDevices, openCamera, openControl, openMic, pickScreen, refreshDevices, screenSize, setSettings, supported, useRec, uses, whenDone,
  type Device, type Mode, type Settings,
} from './session.ts';
import './rekam.css';

const MODES: { value: Mode; label: string; hint: string; icon: LucideIcon }[] = [
  { value: 'layar-kamera', label: 'Layar + webcam', hint: 'Wajahmu di pojok layar', icon: Presentation },
  { value: 'layar', label: 'Layar saja', hint: 'Layar, jendela, atau tab', icon: MonitorPlay },
  { value: 'kamera', label: 'Webcam saja', hint: 'Bicara ke kamera', icon: UserRound },
  { value: 'suara', label: 'Suara saja', hint: 'Voice over atau podcast', icon: Mic },
];

export default function RekamPage({ projectId }: { projectId: string | null }) {
  const s = useRec(), { settings, phase } = s, want = uses(settings), [saving, setSaving] = useState<Recording | null>(null), [prompt, setPrompt] = useState(loadPrompt), [text, setText] = useState('');
  const { list, reload } = useRecordings(phase), busy = phase !== 'siap', stop = blocker(s), alive = useRef(true), talk = settings.mode === 'kamera' || settings.mode === 'suara';

  const place = async (r: Recording) => {
    const at = await recApi.place(r.id, projectId);
    if (r.noClicks) toast('Tempat klik tidak bisa dicatat, jadi zoom otomatis dilewati. Kamu tetap bisa menambah zoom sendiri lewat Alat pintar.', { ms: 9000 });
    go.project(at.projectId);
  };
  /** Berkasnya sudah di server: tunggu disusun, lalu buka di editor. */
  const settle = async () => {
    const { id } = useRec.getState();
    if (!id) { reload(); return; }
    try {
      for (;;) {
        const r = await recApi.get(id);
        if (!alive.current) return;
        setSaving(r);
        if (r.status === 'siap') { await place(r); return; }
        if (r.status !== 'menyiapkan') throw new Error(r.error ?? 'Rekaman belum bisa disiapkan. Coba lagi dari daftar di bawah.');
        await new Promise((x) => setTimeout(x, 400));
      }
    } catch (e) { toastError(e); setSaving(null); reload(); matchDevices(false); }
  };
  const settled = useRef(settle);
  settled.current = settle;
  useEffect(() => {
    alive.current = true;
    whenDone(() => void settled.current());
    // Perangkat dibuka sendiri hanya bila izinnya sudah pernah diberikan; selain itu menunggu tombol ditekan.
    matchDevices(false);
    void refreshDevices();
    const changed = () => void refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', changed);
    return () => { alive.current = false; whenDone(null); closeControl(); closeDevices(); navigator.mediaDevices?.removeEventListener('devicechange', changed); };
  }, []);
  const start = async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    if (want.screen && settings.control) await openControl();
    await begin(projectId);
  };

  return (
    <div className="home rec-page" data-busy={busy || undefined}>
      <TopBar>{busy || saving ? <span className="brand">Merekam</span> : <Button tone="ghost" icon={ChevronLeft} onClick={() => (projectId ? go.project(projectId) : go.home())}>{projectId ? 'Kembali ke proyek' : 'Beranda'}</Button>}</TopBar>
      <Offline />
      <main>
        {!supported() ? <p className="note bad">Perekam butuh Chrome atau Edge versi terbaru. Buka alamat ini di salah satunya.</p> : <>
          {!busy && !saving && (
            <div className="rec-modes" role="radiogroup" aria-label="Yang direkam">
              {MODES.map((m) => <button key={m.value} type="button" role="radio" aria-checked={settings.mode === m.value} onClick={() => setSettings({ mode: m.value })}><m.icon size={22} strokeWidth={1.6} /><span><b>{m.label}</b><span className="hint">{m.hint}</span></span></button>)}
            </div>
          )}
          <div className="rec-grid">
            <div className="rec-left">
              <Stage settings={settings} prompter={talk && prompt.on ? <Prompter text={text} live={phase === 'rekam'} settings={prompt} /> : null} />
              {saving ? <div className="rec-saving" role="status"><b>Rekaman {clock(saving.seconds, 0)} menit tersimpan</b><span className="hint">Menyiapkannya untuk diedit…</span><Progress value={saving.status === 'siap' ? 1 : saving.progress} /></div>
                : busy ? <><Control />{!s.control && want.screen && phase !== 'simpan' && !!window.documentPictureInPicture && <Button tone="ghost" icon={AppWindow} onClick={() => void openControl()}>Tampilkan jendela kendali kecil</Button>}</>
                : (
                  <div className="rec-go">
                    {want.screen && !s.screen ? <Button size="big" tone="primary" icon={MonitorPlay} busy={s.opening.screen} onClick={() => void pickScreen()}>Pilih layar</Button>
                      : <Button size="big" tone="primary" icon={Video} disabled={!!stop} onClick={() => void start()}>Mulai rekam</Button>}
                    <span className="hint">{stop ?? (list ? <TimeLeft free={list.freeBytes - list.reserve} /> : '')}</span>
                  </div>
                )}
              {!busy && !saving && list && <RecordingList list={list.recordings.filter((r) => r.status !== 'merekam')} reload={reload} place={place} into={projectId ? 'Masukkan ke proyek' : 'Buat proyek'} />}
            </div>
            {!busy && !saving && (
              <div className="rec-side">
                <Sources />
                {want.screen && <Look />}
                {talk && <PromptEditor settings={prompt} onChange={setPrompt} text={text} onText={setText} />}
                <Advanced />
              </div>
            )}
          </div>
        </>}
      </main>
      {s.control && createPortal(<Control win={s.control} small />, s.control.document.body)}
    </div>
  );
}

/** Ruang disk dibagi dua karena berkasnya dibungkus ulang sekali setelah selesai. */
function TimeLeft({ free }: { free: number }) {
  const s = useRec(), rate = bytesPerSecond(s), hours = Math.max(0, free) / 2 / rate / 3600;
  return <>Ruang disk cukup untuk {hours < 1 ? `${Math.floor(hours * 60)} menit` : hours > 48 ? 'lebih dari 48 jam' : `sekitar ${Math.floor(hours)} jam`}. Satu jam paling banyak {bytes(rate * 3600)}.</>;
}

// ---------- pratinjau ----------
function Live({ stream, mirror, label, onSize }: { stream: MediaStream; mirror?: boolean; label: string; onSize?: (width: number, height: number) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { ref.current!.srcObject = stream; }, [stream]);
  return <video ref={ref} autoPlay muted playsInline aria-label={label} data-mirror={mirror || undefined} onResize={(e) => onSize?.(e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />;
}
function Stage({ settings, prompter }: { settings: Settings; prompter: React.ReactNode }) {
  const { screen, camera, mic, opening, problems, count, phase } = useRec(), want = uses(settings), bg = FRAME_BACKGROUNDS[0]!.bg, framed = want.screen && settings.frame && !!screen;
  return (
    <div className="rec-stage" data-voice={settings.mode === 'suara' || undefined} style={framed && bg.type === 'gradient' ? { background: `linear-gradient(${bg.angle}deg, ${bg.from}, ${bg.to})` } : undefined}>
      {want.screen && (screen ? <div className="rec-screen" style={framed ? { inset: `${(1 - FRAME.scale) * 50}%` } : undefined} data-framed={framed || undefined}><Live stream={screen.stream} label="Layar yang direkam" onSize={screenSize} /></div>
        : <div className="empty"><MonitorPlay size={30} strokeWidth={1.4} /><b>Pilih yang mau direkam</b><p>Seluruh layar, satu jendela, atau satu tab. Rekaman baru mulai setelah kamu menekan “Mulai rekam”.</p></div>)}
      {want.camera && camera && <div className={cx(want.screen ? 'rec-bubble' : 'rec-camera')} data-shape={settings.shape}><Live stream={camera} mirror label="Webcam" /></div>}
      {settings.mode === 'kamera' && !camera && <div className="empty">{opening.camera ? <Spinner size={22} /> : <><UserRound size={30} strokeWidth={1.4} /><b>Webcam belum menyala</b>{!problems.camera && <Button onClick={() => void openCamera()}>Nyalakan webcam</Button>}</>}</div>}
      {settings.mode === 'suara' && !prompter && <div className="empty"><Mic size={30} strokeWidth={1.4} /><b>{mic ? 'Mikrofon siap' : 'Mikrofon belum menyala'}</b>{mic && <p>Coba bicara. Batangnya harus bergerak.</p>}</div>}
      {settings.mode === 'suara' && mic && <Meter />}
      {prompter}
      {phase === 'hitung' && count > 0 && <strong className="rec-count num" key={count} aria-hidden>{count}</strong>}
    </div>
  );
}

// ---------- sumber ----------
function Trouble({ of, retry }: { of: Device; retry: () => Promise<void> }) {
  const p = useRec((s) => s.problems[of]);
  return p ? <div className="problem-box" role="alert"><TriangleAlert size={16} /><p><b>{p.text}</b> {p.steps}</p><div className="row"><Button size="small" icon={RefreshCw} onClick={() => void retry()}>Coba lagi</Button></div></div> : null;
}
function Sources() {
  const { settings, screen, camera, mic, devices, opening, problems } = useRec(), want = uses(settings);
  const pick = (kind: MediaDeviceKind, value: string, key: 'cameraId' | 'micId', label: string) => {
    const found = devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'communications');
    return found.length > 1 ? <select className="field" aria-label={label} value={found.some((d) => d.deviceId === value) ? value : found[0]!.deviceId} onChange={(e) => setSettings({ [key]: e.target.value })}>{found.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || label}</option>)}</select> : null;
  };
  return (
    <div className="stack">
      {want.screen && <>
        {screen && <div className="row"><span className="grow"><b>{screen.surface === 'monitor' ? 'Seluruh layar' : screen.surface === 'window' ? 'Satu jendela' : 'Satu tab'}</b> <span className="hint num">{screen.width}×{screen.height}</span></span><Button size="small" busy={opening.screen} onClick={() => void pickScreen()}>Ganti</Button></div>}
        <Trouble of="screen" retry={pickScreen} />
        <Switch label="Suara komputer" hint={screen && settings.sound && !screen.sound ? undefined : 'Musik, video, atau aplikasi yang berbunyi.'} checked={settings.sound} onChange={(sound) => setSettings({ sound })} />
        {screen && settings.sound !== screen.sound && <p className="note">{settings.sound ? 'Layar ini dipilih tanpa suara. Tekan Ganti, lalu nyalakan pilihan suara di jendela Chrome. Untuk satu jendela saja, suaranya sering tidak tersedia; pilih seluruh layar atau tab.' : 'Tekan Ganti dan pilih lagi supaya suaranya tidak ikut.'}</p>}
      </>}
      {want.camera && <>
        {pick('videoinput', settings.cameraId, 'cameraId', 'Webcam')}
        {!camera && !opening.camera && !problems.camera && <Button onClick={() => void openCamera()}>Nyalakan webcam</Button>}
        <Trouble of="camera" retry={openCamera} />
      </>}
      {settings.mode !== 'suara' && <Switch label="Mikrofon" checked={settings.mic} onChange={(on) => setSettings({ mic: on })} />}
      {want.mic && <>
        {pick('audioinput', settings.micId, 'micId', 'Mikrofon')}
        {mic ? <Meter /> : !opening.mic && !problems.mic && <Button onClick={() => void openMic()}>Nyalakan mikrofon</Button>}
        <Trouble of="mic" retry={openMic} />
        {mic && want.screen && settings.sound && !settings.echo && <p className="hint">Pakai headset, supaya suara komputer tidak terekam dua kali lewat mikrofon.</p>}
      </>}
    </div>
  );
}
function Look() {
  const { settings, screen } = useRec(), tab = screen?.surface === 'browser';
  return (
    <div className="stack">
      <Switch label="Bingkai dan latar" hint="Layar sedikit diperkecil di atas latar berwarna. Bisa diubah lagi saat mengedit." checked={settings.frame} onChange={(frame) => setSettings({ frame })} />
      {settings.mode === 'layar-kamera' && <Segmented label="Bentuk webcam" value={settings.shape} onChange={(shape) => setSettings({ shape })} options={[{ value: 'bulat', label: 'Bulat' }, { value: 'kotak', label: 'Kotak' }]} />}
      <Switch label="Zoom otomatis ke tempat klik" checked={settings.zoom} onChange={(zoom) => setSettings({ zoom })}
        hint="Selama merekam, aplikasi mencatat letak klik mouse (bukan keyboard) dan menyimpannya hanya di komputer ini. Hasilnya zoom biasa yang bisa diubah atau dihapus." />
      {settings.zoom && tab && <p className="note">Letak klik di dalam tab tidak bisa dibaca. Pilih jendela atau seluruh layar, atau tambahkan zoom sendiri saat mengedit.</p>}
    </div>
  );
}
function Advanced() {
  const s = useRec(), { settings } = s, want = uses(settings), rate = bitrates(s), video = want.screen || want.camera;
  return (
    <Section title="Pengaturan lanjutan" open={false}>
      <div className="stack">
        {video && <>
          <Segmented label="Frame per detik" value={String(settings.fps) as '30' | '60'} onChange={(v) => setSettings({ fps: v === '60' ? 60 : 30 })} options={[{ value: '30', label: '30 fps' }, { value: '60', label: '60 fps', tip: 'Untuk game dan gerakan cepat' }]} />
          <Options<Quality> label="Kualitas" value={settings.quality} onChange={(quality) => setSettings({ quality })} options={[
            { value: 'hemat', label: 'Hemat', hint: 'File kecil, cukup untuk dokumen dan rapat' }, { value: 'bagus', label: 'Bagus', hint: 'Untuk YouTube' }, { value: 'terbaik', label: 'Terbaik', hint: 'Game dan gambar yang ramai; file besar' }, { value: 'sendiri', label: 'Atur sendiri', hint: 'Tentukan Mbps-nya' }]} />
          {settings.quality === 'sendiri' ? <Slider label="Bitrate" value={settings.mbps} min={2} max={100} step={1} unit=" Mbps" onChange={(mbps) => setSettings({ mbps })} /> : <p className="hint num">Paling banyak {((rate.screen + rate.camera) / 1e6).toFixed(0)} Mbps. Layar yang jarang bergerak jauh lebih kecil.</p>}
          <label className="row"><span className="grow">Format video</span><select className="field" style={{ width: 150 }} value={settings.codec} onChange={(e) => setSettings({ codec: e.target.value as Codec })}><option value="auto">Otomatis</option><option value="h264">H.264</option><option value="av1">AV1</option><option value="vp9">VP9 (berat)</option></select></label>
        </>}
        {want.camera && <label className="row"><span className="grow">Resolusi webcam</span><select className="field" style={{ width: 150 }} value={settings.camera} onChange={(e) => setSettings({ camera: e.target.value as Settings['camera'] })}><option value="720">720p</option><option value="1080">1080p</option><option value="2160">4K</option></select></label>}
        {want.mic && <>
          <Switch label="Kurangi bising" hint="Matikan untuk mikrofon bagus di ruangan sepi, atau saat merekam musik." checked={settings.noise} onChange={(noise) => setSettings({ noise })} />
          <Switch label="Hilangkan gema" hint="Nyalakan bila memakai speaker, bukan headset." checked={settings.echo} onChange={(echo) => setSettings({ echo })} />
          <Switch label="Atur keras suara otomatis" checked={settings.gain} onChange={(gain) => setSettings({ gain })} />
        </>}
        <label className="row"><span className="grow">Hitung mundur</span><select className="field" style={{ width: 150 }} value={settings.countdown} onChange={(e) => setSettings({ countdown: Number(e.target.value) as Settings['countdown'] })}><option value={0}>Langsung mulai</option><option value={3}>3 detik</option><option value={5}>5 detik</option><option value={10}>10 detik</option></select></label>
        {want.screen && <Switch label="Jendela kendali kecil" hint="Waktu dan tombol selesai yang selalu terlihat. Bila kamu merekam seluruh layar, jendela ini ikut terekam; geser ke layar lain atau matikan." checked={settings.control} onChange={(control) => setSettings({ control })} />}
      </div>
    </Section>
  );
}
