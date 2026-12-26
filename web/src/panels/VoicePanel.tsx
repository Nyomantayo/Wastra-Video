import { AudioLines, Mic, Pause, Play, RotateCcw, Square, TypeOutline, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Media } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { extensionOf, micError, Recorder } from '../engine/recorder.ts';
import { NeedsExtra } from '../features/setup/ExtraCard.tsx';
import { addAudio } from '../lib/actions.ts';
import { api, type Voices } from '../lib/api.ts';
import { clock } from '../lib/format.ts';
import { putMedia, useApp, whenReady } from '../state/app.ts';
import { commit, select, useEditor } from '../state/editor.ts';
import { setUi, toast, toastError, useUi } from '../state/ui.ts';
import { ACCEPT_AUDIO, pickFiles, uploadAll, uploadFile, useUploads } from '../state/uploads.ts';
import { Button, Progress, Segmented, Slider, Spinner, Switch } from '../ui/kit.tsx';
import { AudioRow, listen, stopListening, useListen } from './AudioRow.tsx';
import { Ducking } from './Ducking.tsx';
import { isVoice, VOICE_NAME } from './MusicPanel.tsx';

export function VoicePanel() {
  const mode = useUi((s) => s.voiceMode), media = useApp((s) => s.media), voices = media.filter(isVoice);
  useEffect(() => stopListening, []);
  const add = (m: Media) => { stopListening(); addAudio(m, 'voice'); };
  return (
    <div className="panel">
      <div className="panel-head"><h2>Voice over</h2></div>
      <div className="panel-body">
        <Segmented label="Cara membuat suara" value={mode} onChange={(voiceMode) => setUi({ voiceMode })} options={[{ value: 'record', label: 'Rekam', icon: Mic }, { value: 'type', label: 'Ketik', icon: TypeOutline }, { value: 'file', label: 'File', icon: Upload }]} />
        {mode === 'record' && <RecordVoice />}
        {mode === 'type' && <TypeVoice />}
        {mode === 'file' && <FileVoice />}
        <Ducking />
        {voices.length > 0 && <><h3 className="sub">Suara tersimpan</h3><ul className="rows">{voices.map((m) => <AudioRow key={m.id} m={m} note={m.transcript} addLabel="Tambah di playhead" onAdd={() => add(m)} />)}</ul></>}
      </div>
    </div>
  );
}

// ---------- rekam ----------
type Phase = 'off' | 'opening' | 'ready' | 'countdown' | 'recording' | 'saving' | 'done';

function RecordVoice() {
  const rec = useRef<Recorder>(null), run = useRef({ start: 0, moved: 0, cancelled: false });
  const [phase, setPhase] = useState<Phase>('off'), [error, setError] = useState(''), [devices, setDevices] = useState<MediaDeviceInfo[]>([]), [device, setDevice] = useState<string | null>(() => localStorage.getItem('editor360.mic'));
  const [count, setCount] = useState(3), [elapsed, setElapsed] = useState(0), [listen, setListen] = useState(false), [placed, setPlaced] = useState<{ id: string; start: number } | null>(null);
  const meter = useRef<HTMLElement>(null), hasVideo = useEditor((s) => s.project!.clips.length > 0);
  const busy = phase === 'countdown' || phase === 'recording';
  rec.current ??= new Recorder();

  const quiet = (on: boolean) => { player.mixer.silent = on; player.keepAlive = on; player.mixer.applyLevel(); };
  useEffect(() => () => { run.current.cancelled = true; rec.current?.close(); player.mixer.silent = false; player.keepAlive = false; player.mixer.applyLevel(); }, []);
  // Meter digambar langsung ke DOM supaya panel tidak dirender ulang tiap frame.
  useEffect(() => {
    if (phase === 'off' || phase === 'opening') return;
    let raf = 0, held = 0;
    const draw = () => {
      held = Math.max(rec.current!.level(), held * 0.93);
      if (meter.current) { meter.current.style.width = `${held * 100}%`; meter.current.dataset.hot = held > 0.93 ? '1' : ''; }
      if (phase === 'recording') setElapsed(Math.floor((performance.now() - rec.current!.startedAt) / 100) / 10);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const open = async (id: string | null) => {
    setPhase('opening');
    setError('');
    try {
      let list: MediaDeviceInfo[];
      try { list = await rec.current!.connect(id); } catch (e) {
        // Mikrofon yang tersimpan mungkin sudah dicabut: pakai yang bawaan.
        if (!id || (e as DOMException).name !== 'OverconstrainedError') throw e;
        list = await rec.current!.connect(null);
        setDevice(null);
      }
      setDevices(list);
      setPhase('ready');
    } catch (e) { setError(micError(e)); setPhase('off'); }
  };
  const start = async (at: number) => {
    const r = run.current;
    r.cancelled = false;
    r.start = at;
    r.moved = 0;
    stopListening();
    player.pause();
    player.seek(at);
    player.mixer.start();
    setPhase('countdown');
    for (let n = 3; n > 0; n--) {
      setCount(n);
      await new Promise((ok) => setTimeout(ok, 800));
      if (r.cancelled) return;
    }
    try { await rec.current!.start(); } catch (e) { toastError(e); setPhase('ready'); return; }
    if (r.cancelled) { rec.current!.cancel(); return; }
    setElapsed(0);
    setPhase('recording');
    quiet(!listen);
    player.keepAlive = true;
    // Video butuh sesaat untuk mulai bergerak; selisihnya dicatat supaya suara jatuh tepat di gambar yang dilihat saat bicara.
    const off = player.onTime((t) => { if (t > at + 0.001 && !r.moved) { r.moved = performance.now() - (t - at) * 1000; queueMicrotask(() => off()); } });
    if (at < player.duration - 0.05) player.play();
  };
  const cancel = () => {
    run.current.cancelled = true;
    rec.current!.cancel();
    player.pause();
    quiet(false);
    player.seek(run.current.start);
    setPhase('ready');
  };
  const finish = async () => {
    const { start: at, moved } = run.current, lead = moved ? Math.max(0, (moved - rec.current!.startedAt) / 1000) : 0;
    const take = await rec.current!.stop();
    player.pause();
    quiet(false);
    if (take.seconds - lead < 0.3) { toast('Rekamannya terlalu pendek. Coba lagi.'); setPhase('ready'); return; }
    setPhase('saving');
    try {
      const n = useApp.getState().media.filter((m) => m.name.startsWith(VOICE_NAME)).length + 1;
      const media = await whenReady((await uploadFile(take.blob, `${VOICE_NAME} ${n}.${extensionOf(take.blob)}`)).id);
      const id = addAudio(media, 'voice', at, { in: lead, duration: Math.max(0.1, (media.duration || take.seconds) - lead) });
      player.seek(at);
      setPlaced(id ? { id, start: at } : null);
      setPhase('done');
    } catch (e) { toastError(e); setPhase('ready'); }
  };
  const retake = () => {
    if (!placed) return;
    if (useEditor.getState().project?.audio.some((a) => a.id === placed.id)) commit([{ op: 'audio.remove', id: placed.id }]);
    void start(placed.start);
  };

  if (phase === 'off' || phase === 'opening') return (
    <div className="stack">
      <p className="hint">Rekam suaramu sambil menonton videonya. Browser akan meminta izin mikrofon.</p>
      <Button tone="primary" size="big" block icon={Mic} busy={phase === 'opening'} onClick={() => void open(device)}>Siapkan mikrofon</Button>
      {error && <p className="problem">{error}</p>}
    </div>
  );
  return (
    <div className="stack">
      <select className="field" aria-label="Mikrofon" disabled={busy || phase === 'saving'} value={device ?? devices[0]?.deviceId ?? ''} onChange={(e) => { setDevice(e.target.value); localStorage.setItem('editor360.mic', e.target.value); void open(e.target.value); }}>
        {devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Mikrofon'}</option>)}
      </select>
      <div className="meter" role="img" aria-label="Kekuatan suara"><i ref={meter} /></div>
      {phase === 'ready' && <>
        <p className="hint">Coba bicara: batang di atas harus bergerak. Suara direkam mulai dari posisi playhead.</p>
        {hasVideo && <Switch checked={listen} label="Dengarkan video saat merekam" hint="Pakai headset supaya suara video tidak ikut terekam." onChange={setListen} />}
        <Button tone="primary" size="big" block icon={Mic} onClick={() => void start(player.time)}>Mulai rekam</Button>
      </>}
      {phase === 'countdown' && <div className="rec"><strong className="count num" key={count} aria-live="assertive">{count}</strong><span className="muted">Siap-siap bicara</span><Button tone="ghost" onClick={cancel}>Batal</Button></div>}
      {phase === 'recording' && <div className="rec live"><strong className="num"><i />{clock(elapsed)}</strong><span className="muted">Sedang merekam</span><div className="row"><Button tone="primary" icon={Square} onClick={() => void finish()}>Selesai</Button><Button tone="ghost" onClick={cancel}>Batal</Button></div></div>}
      {phase === 'saving' && <div className="rec"><Spinner size={20} /><span className="muted">Menyimpan rekaman</span></div>}
      {phase === 'done' && <div className="stack">
        <p><b>Suara sudah terpasang di {clock(placed?.start ?? 0)}.</b> Putar videonya untuk mengecek.</p>
        <div className="row"><Button className="grow" onClick={() => { if (placed) { player.pause(); player.seek(placed.start); select({ kind: 'audio', id: placed.id }); player.play(); } }}>Putar</Button><Button className="grow" icon={RotateCcw} onClick={retake}>Rekam ulang</Button></div>
        <Button tone="ghost" block onClick={() => setPhase('ready')}>Rekam bagian lain</Button>
      </div>}
    </div>
  );
}

// ---------- ketik naskah ----------
let voicesCache: Voices | null = null;
const WORDS_PER_SECOND = 2.3;
/** Boleh tidaknya untuk video berbayar ditulis di daftar pilihannya, supaya terlihat sebelum suaranya dipakai. */
const PAID: { paid: boolean | null; title: string; note: string }[] = [
  { paid: true, title: 'Boleh untuk video berbayar', note: 'Boleh untuk video yang menghasilkan uang.' },
  { paid: false, title: 'Hanya untuk video non-komersial', note: 'Hanya untuk video yang tidak menghasilkan uang. Jangan dipakai di iklan atau video bermonetisasi.' },
  { paid: null, title: 'Lisensi belum diketahui', note: 'Cek dulu lisensi suara ini di tempat kamu mengunduhnya.' },
];
const LANGS: Record<string, string> = { id: 'Indonesia', en: 'Inggris' };
const speaks = (lang: string) => lang.split(',').map((l) => LANGS[l.trim().slice(0, 2)] ?? l.trim()).join(' dan ');

function TypeVoice() {
  const script = useUi((s) => s.script), [voices, setVoices] = useState(voicesCache), [voice, setVoice] = useState(() => localStorage.getItem('editor360.voice') ?? ''), [speed, setSpeed] = useState(1), [busy, setBusy] = useState(false);
  const load = () => void api.voices().then((v) => { voicesCache = v; setVoices(v); }).catch(toastError);
  useEffect(() => { if (!voicesCache?.ready) load(); }, []);
  const now = voices?.voices.find((v) => v.id === voice) ?? voices?.voices[0], playing = useListen((s) => !!now && s.id === now.id), [loading, setLoading] = useState(false);
  const sample = async () => { if (!now) return; setLoading(true); await listen(now.id, api.voiceSample(now.id)); setLoading(false); };
  const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  const make = async () => {
    setBusy(true);
    try {
      const chosen = voices?.voices.some((v) => v.id === voice) ? voice : undefined;
      const media = await api.tts({ text: script.trim(), speed, ...(chosen ? { voice: chosen } : {}) });
      putMedia(media);
      const ready = await whenReady(media.id);
      const at = player.time;
      if (addAudio(ready, 'voice', at)) {
        // Playhead pindah ke ujung suara supaya kalimat berikutnya langsung menyambung.
        player.seek(at + ready.duration + 0.2);
        setUi({ script: '' });
        toast(`Suara terpasang di ${clock(at)}`, { tone: 'success' });
      }
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  if (voices && !voices.ready) return <NeedsExtra id="voices" onReady={load} />;
  return (
    <div className="stack">
      <textarea className="field" rows={6} aria-label="Naskah" placeholder="Tulis kalimat yang mau dibacakan, misalnya: Pagi ini kita jalan-jalan ke kampung." value={script} onChange={(e) => setUi({ script: e.target.value })} />
      <span className="hint num">{words ? `${words} kata, kira-kira ${clock(words / WORDS_PER_SECOND / speed, 0)}` : 'Satu paragraf pendek per scene biasanya paling enak didengar.'}</span>
      {voices && now && <div className="row">
        <select className="field grow" aria-label="Suara" value={now.id} onChange={(e) => { stopListening(); setVoice(e.target.value); localStorage.setItem('editor360.voice', e.target.value); }}>
          {PAID.map((g) => { const list = voices.voices.filter((v) => (v.paid ?? null) === g.paid); return list.length > 0 && <optgroup key={g.title} label={g.title}>{list.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</optgroup>; })}
        </select>
        <Button icon={playing ? Pause : Play} busy={loading} onClick={() => void sample()}>{playing && !loading ? 'Berhenti' : 'Contoh'}</Button>
      </div>}
      {now && <p className="hint">Bahasa {speaks(now.lang)}. {PAID.find((g) => g.paid === (now.paid ?? null))!.note}{now.id.startsWith('supertonic-') ? ' Beri tahu penonton bahwa suaranya buatan AI, misalnya di deskripsi; menu YouTube menuliskannya otomatis.' : ''}</p>}
      <Slider label="Kecepatan bicara" value={speed} min={0.5} max={2} step={0.05} digits={2} unit="×" origin={1} onChange={setSpeed} />
      <Button tone="primary" size="big" block icon={AudioLines} busy={busy} disabled={!words || !voices} onClick={() => void make()}>{busy ? 'Membuat suara' : 'Buat suara'}</Button>
    </div>
  );
}

// ---------- file ----------
function FileVoice() {
  const uploads = useUploads((s) => s.list), [busy, setBusy] = useState(false);
  const add = async () => {
    const files = await pickFiles(ACCEPT_AUDIO);
    if (!files.length) return;
    setBusy(true);
    let at = player.time;
    for (const m of await uploadAll(files)) {
      try { const ready = await whenReady(m.id); if (addAudio(ready, 'voice', at)) at += ready.duration; } catch (e) { toastError(e); }
    }
    setBusy(false);
  };
  return (
    <div className="stack">
      <p className="hint">Punya rekaman dari HP? Masukkan filenya, lalu suara langsung dipasang di posisi playhead.</p>
      <Button tone="primary" size="big" block icon={Upload} busy={busy} onClick={() => void add()}>Pilih file suara</Button>
      {uploads.map((u) => <Progress key={u.id} value={u.progress} />)}
    </div>
  );
}
