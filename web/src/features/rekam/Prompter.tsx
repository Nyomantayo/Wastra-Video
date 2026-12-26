import { FilePlus2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clock } from '../../lib/format.ts';
import { toastError } from '../../state/ui.ts';
import { IconButton, Section, Slider, Switch, TextField } from '../../ui/kit.tsx';
import { recApi, type Script } from './api.ts';
import { readingTime, savePrompt, VoiceGate, wordCount, type PromptSettings } from './prompter.ts';
import { micLevel } from './session.ts';

/** Naskah yang bergulir di tepi atas, sedekat mungkin dengan webcam. Spasi = berhenti sebentar, roda mouse = geser sendiri. */
export function Prompter({ text, live, settings }: { text: string; live: boolean; settings: PromptSettings }) {
  const box = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), at = useRef(0), [held, setHeld] = useState(false), latest = useRef(settings);
  latest.current = settings;
  useEffect(() => { if (live) setHeld(false); }, [live]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== ' ' || (e.target as HTMLElement).closest?.('input, textarea, select')) return;
      // Spasi juga menekan tombol yang sedang terpilih; di sini hanya untuk naskah.
      e.preventDefault();
      if (e.type === 'keydown' && !e.repeat) setHeld((h) => !h);
    };
    addEventListener('keydown', key); addEventListener('keyup', key);
    return () => { removeEventListener('keydown', key); removeEventListener('keyup', key); };
  }, []);
  const running = live && !held;
  useEffect(() => {
    let raf = 0, before = performance.now(), pace = 0;
    const gate = new VoiceGate(), move = (now: number) => {
      const dt = Math.min(0.1, (now - before) / 1000), s = latest.current, height = body.current?.offsetHeight ?? 0;
      before = now;
      const want = running && (!s.follow || gate.talking(micLevel(), now / 1000)) ? 1 : 0;
      // Mulai dan berhenti dengan halus supaya barisnya tidak menyentak.
      pace += (want - pace) * Math.min(1, dt * 6);
      at.current = Math.min(height, at.current + (pace * dt * height) / Math.max(1, readingTime(text, s.wpm)));
      if (body.current) body.current.style.transform = `translateY(${-at.current}px)`;
      raf = requestAnimationFrame(move);
    };
    raf = requestAnimationFrame(move);
    return () => cancelAnimationFrame(raf);
  }, [running, text]);
  // Naskah kembali ke awal setiap kali rekaman baru dimulai atau naskahnya diganti.
  useEffect(() => { if (live) at.current = 0; }, [live]);
  useEffect(() => {
    const el = box.current!, wheel = (e: WheelEvent) => { e.preventDefault(); at.current = Math.max(0, Math.min(body.current!.offsetHeight, at.current + e.deltaY * 0.5)); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <div ref={box} className="prompter" data-mirror={settings.mirror || undefined} aria-label="Teleprompter">
      <div ref={body} className="prompter-text" style={{ fontSize: settings.size }}>{text || 'Tulis naskahmu di kolom sebelah kanan.'}</div>
      <i aria-hidden />
      {live && held && <span className="prompter-held">Naskah berhenti. Tekan Spasi untuk lanjut.</span>}
    </div>
  );
}

export function PromptEditor({ settings, onChange, text, onText }: { settings: PromptSettings; onChange: (s: PromptSettings) => void; text: string; onText: (t: string) => void }) {
  const [list, setList] = useState<Script[]>([]), current = list.find((s) => s.id === settings.script), id = useRef(settings.script), chain = useRef<Promise<unknown>>(Promise.resolve());
  const set = (p: Partial<PromptSettings>) => { const next = { ...settings, ...p }; onChange(next); savePrompt(next); };
  useEffect(() => { void recApi.scripts().then((l) => { setList(l); const s = l.find((x) => x.id === id.current) ?? l[0]; id.current = s?.id ?? ''; onText(s?.text ?? ''); if (s && s.id !== settings.script) set({ script: s.id }); }).catch(toastError); }, []);
  const pick = (s: Script | undefined) => { id.current = s?.id ?? ''; set({ script: id.current }); onText(s?.text ?? ''); };
  /** Berurutan: ketikan berikutnya tidak boleh membuat naskah baru sebelum yang pertama mendapat id. */
  const save = (o: { name?: string; text?: string }) => {
    chain.current = chain.current.then(async () => {
      const s = await recApi.saveScript(id.current || null, id.current ? o : { name: 'Naskah 1', ...o });
      setList((l) => [s, ...l.filter((x) => x.id !== s.id)]);
      if (s.id !== id.current) { id.current = s.id; set({ script: s.id }); }
    }).catch(toastError);
  };
  const create = async () => { try { const s = await recApi.saveScript(null, { name: `Naskah ${list.length + 1}`, text: '' }); setList((l) => [s, ...l]); pick(s); } catch (e) { toastError(e); } };
  const remove = async () => { if (!current) return; try { await recApi.removeScript(current.id); const rest = list.filter((s) => s !== current); setList(rest); pick(rest[0]); } catch (e) { toastError(e); } };
  return (
    <div className="stack">
      <Switch label="Teleprompter" hint="Naskah bergulir di layar saat kamu merekam. Tidak ikut terekam." checked={settings.on} onChange={(on) => set({ on })} />
      {settings.on && <>
        <div className="row">
          {list.length > 1 && <select className="field grow" aria-label="Naskah" value={settings.script} onChange={(e) => pick(list.find((s) => s.id === e.target.value))}>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
          {list.length <= 1 && <span className="grow hint">{wordCount(text)} kata, sekitar {clock(readingTime(text, settings.wpm), 0)} menit</span>}
          <IconButton icon={FilePlus2} tip="Naskah baru" onClick={() => void create()} />
          {current && <IconButton icon={Trash2} tip="Hapus naskah ini" onClick={() => void remove()} />}
        </div>
        <TextField key={settings.script} multiline rows={7} label="Isi naskah" placeholder="Halo semua, hari ini aku mau…" value={text} onDraft={onText} onCommit={(t) => save({ text: t })} max={200_000} />
        <Slider label="Kata per menit" value={settings.wpm} min={60} max={240} step={5} origin={130} hint="130 terasa santai, 160 seperti mengobrol" onChange={(wpm) => set({ wpm })} />
        <Slider label="Ukuran huruf" value={settings.size} min={20} max={80} step={1} origin={38} onChange={(size) => set({ size })} />
        <Switch label="Berhenti saat aku diam" hint="Bergulir hanya selama mikrofon menangkap suaramu." checked={settings.follow} onChange={(follow) => set({ follow })} />
        <Section title="Pengaturan naskah lain" open={false}>
          {current && <TextField key={`n${current.id}`} label="Nama naskah" value={current.name} max={120} onCommit={(name) => { if (name.trim()) save({ name }); }} />}
          <Switch label="Cermin" hint="Untuk layar yang dipantulkan kaca teleprompter." checked={settings.mirror} onChange={(mirror) => set({ mirror })} />
        </Section>
        <p className="hint">Saat merekam: Spasi menghentikan naskah, roda mouse menggesernya.</p>
      </>}
    </div>
  );
}
