import { AudioLines, Check, MessageSquareText, Play, Scissors, Trash2 } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { PAUSE, type Scene, type TimelineWord } from '../../../../shared/speech.ts';
import { player, usePlayback } from '../../engine/player.ts';
import { clock } from '../../lib/format.ts';
import { useEditor } from '../../state/editor.ts';
import { Button, cx, Segmented, Slider, Switch } from '../../ui/kit.tsx';
import { More, Tool } from '../common/bits.tsx';
import { Problem, TaskStatus, useTask } from '../common/tasks.tsx';
import { NeedsExtra } from '../setup/ExtraCard.tsx';
import { applyPlan, audible, listenNow, planFor, seconds, setLanguage, setSpeech, useScenes, useSpeech, type Language } from './speech.ts';

const LANGUAGES: { value: Language; label: string }[] = [{ value: 'id', label: 'Indonesia' }, { value: 'en', label: 'Inggris' }, { value: 'auto', label: 'Otomatis' }];
const jump = (t: number) => { player.pause(); player.seek(t); };
const total = (n: number) => clock(n, 0);

export function SpeechTool() {
  const { scenes, words, data, error } = useScenes(), { language, mode } = useSpeech(), { task } = useTask('speech');
  const can = useEditor((s) => audible(s.project!)), heard = words.length > 0, missing = data?.missing ?? 0;
  const pick = <Segmented label="Bahasa ucapan" value={language} onChange={setLanguage} options={LANGUAGES} />;
  return (
    <Tool icon={MessageSquareText} title="Edit lewat teks" text="Ucapan di video ditulis kata demi kata. Hapus katanya, videonya ikut terpotong." main>
      {error && <Problem text={error} onClose={() => setSpeech({ error: null })} />}
      {heard && <Transcript scenes={scenes} words={words} />}
      {heard && !task && (
        <>
          <div className="speech-bulk">
            <Button size="small" icon={AudioLines} aria-pressed={mode === 'pauses'} onClick={() => setSpeech({ mode: mode === 'pauses' ? null : 'pauses', range: null })}>Potong jeda</Button>
            <Button size="small" icon={Scissors} aria-pressed={mode === 'fillers'} onClick={() => setSpeech({ mode: mode === 'fillers' ? null : 'fillers', range: null })}>Potong kata pengisi</Button>
          </div>
          {mode === 'pauses' && <Pauses scenes={scenes} />}
          {mode === 'fillers' && <Fillers scenes={scenes} words={words} />}
          {!data!.exact && <><p className="hint warn">Waktu tiap kata hanya perkiraan, jadi potongannya bisa mengenai kata.</p><NeedsExtra id="whisper" /></>}
        </>
      )}
      {task ? <TaskStatus of="speech" onRetry={() => void listenNow()} /> : (!data || missing > 0 || !heard) && (
        <>
          {!heard && pick}
          {data && !missing && can && <p className="hint">Tidak ada ucapan yang dikenali. Coba pilih bahasa lain.</p>}
          <Button block tone={heard ? undefined : 'primary'} icon={MessageSquareText} disabled={!can || (!!data && !missing)} onClick={() => void listenNow()}>{heard ? 'Dengarkan bagian yang baru' : 'Tulis ucapannya'}</Button>
          {!can && <p className="hint">Tambahkan klip yang ada suaranya dulu.</p>}
        </>
      )}
      {heard && !task && <More label="Bahasa ucapan">{pick}</More>}
    </Tool>
  );
}

/** Nomor kata yang sedang diucapkan pada waktu t. */
function wordAt(words: readonly TimelineWord[], t: number): number {
  let lo = 0, hi = words.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (words[m]!.at <= t + 0.01) lo = m + 1; else hi = m; }
  return lo && t < words[lo - 1]!.until + 0.25 ? lo - 1 : -1;
}

function Transcript({ scenes, words }: { scenes: Scene[]; words: TimelineWord[] }) {
  const box = useRef<HTMLDivElement>(null), range = useSpeech((s) => s.range), mode = useSpeech((s) => s.mode), ticks = useSpeech((s) => s.ticks), min = useSpeech((s) => s.min), drag = useRef(false);
  const a = range ? Math.min(...range) : -1, b = range ? Math.min(words.length - 1, Math.max(...range)) : -1, chosen = range ? words.slice(a, b + 1) : [];
  // Kata yang sedang diucapkan ditandai langsung di halaman, supaya daftar panjang tidak digambar ulang terus.
  useEffect(() => {
    let last: Element | null = null;
    const mark = () => {
      const { time, playing } = usePlayback.getState(), i = wordAt(words, time), el = i < 0 ? null : box.current?.querySelector(`[data-i="${i}"]`) ?? null;
      if (el === last) return;
      last?.classList.remove('now');
      el?.classList.add('now');
      last = el;
      if (playing && el && box.current) { const top = (el as HTMLElement).offsetTop, h = box.current.clientHeight; if (top < box.current.scrollTop + 24 || top > box.current.scrollTop + h - 40) box.current.scrollTo({ top: top - h / 3, behavior: 'smooth' }); }
    };
    mark();
    const off = usePlayback.subscribe(mark);
    return () => { off(); last?.classList.remove('now'); };
  }, [words]);
  useEffect(() => { if (range && range[0] >= words.length) setSpeech({ range: null }); }, [words, range]);

  const indexOf = (e: PointerEvent) => { const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-i]'); return el && box.current?.contains(el) ? Number(el.dataset.i) : -1; };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    const i = indexOf(e);
    if (i < 0) { if (!(e.target as HTMLElement).closest('button')) setSpeech({ range: null }); return; }
    if (e.shiftKey && range) setSpeech({ range: [range[0], i] });
    else { setSpeech({ range: [i, i] }); jump(words[i]!.at); }
    drag.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => { const i = drag.current ? indexOf(e) : -1, r = useSpeech.getState().range; if (i >= 0 && r && r[1] !== i) setSpeech({ range: [r[0], i] }); };
  const remove = () => {
    if (!chosen.length) return;
    const said = chosen.filter((w) => !w.sound).length;
    applyPlan(planFor(scenes, { remove: new Set(chosen.map((w) => w.id)) }), said === 1 ? `"${chosen.find((w) => !w.sound)!.text}" dibuang` : said ? `${said} kata dibuang` : 'Suara dibuang');
  };
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (e.key === 'Escape' && range) setSpeech({ range: null });
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && range) {
      const i = Math.min(words.length - 1, Math.max(0, range[1] + (e.key === 'ArrowLeft' ? -1 : 1)));
      setSpeech({ range: e.shiftKey ? [range[0], i] : [i, i] });
      if (!e.shiftKey) jump(words[i]!.at);
      box.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' });
    } else return;
    // Tombol yang sama di timeline menghapus klip, jadi berhenti di sini.
    e.preventDefault();
    e.stopPropagation();
  };
  let from = 0;
  return (
    <div className={cx('speech', mode && 'small')}>
      <div ref={box} className="speech-text" tabIndex={0} role="group" aria-label="Ucapan di video. Klik kata untuk lompat, geser untuk memilih, Delete untuk membuang."
        onPointerDown={down} onPointerMove={move} onPointerUp={() => (drag.current = false)} onPointerCancel={() => (drag.current = false)} onKeyDown={keys}>
        {scenes.map((s, k) => { const start = from; from += s.words.length; return <SceneText key={s.clip.id} s={s} head={!continues(scenes[k - 1], s)} from={start} a={Math.max(a, start) > Math.min(b, from - 1) ? -1 : a} b={Math.max(a, start) > Math.min(b, from - 1) ? -1 : b} min={mode === 'pauses' ? min : PAUSE.min} mode={mode} ticks={mode === 'fillers' ? ticks : null} />; })}
      </div>
      {chosen.length > 0 ? (
        <div className="row between speech-pick">
          <span>{chosen.length === 1 ? (chosen[0]!.sound ? 'Suara tanpa kata' : `"${chosen[0]!.text}"`) : `${chosen.length} kata dipilih`} <span className="muted num">{seconds(chosen.at(-1)!.until - chosen[0]!.at)}</span></span>
          <Button size="small" tone="danger" icon={Trash2} onClick={remove}>Buang</Button>
        </div>
      ) : <p className="hint">Klik kata untuk lompat ke sana. Geser untuk memilih beberapa, lalu tekan Delete.</p>}
    </div>
  );
}

/** Potongan yang melanjutkan scene yang sama tidak perlu judul lagi. */
const continues = (prev: Scene | undefined, s: Scene) => !!prev && prev.index === s.index - 1 && prev.clip.mediaId === s.clip.mediaId && prev.clip.name === s.clip.name && s.clip.in >= prev.clip.out && s.clip.in - prev.clip.out < 60;
const SceneText = memo(function SceneText({ s, head, from, a, b, min, mode, ticks }: { s: Scene; head: boolean; from: number; a: number; b: number; min: number; mode: string | null; ticks: Record<string, boolean> | null }) {
  const gap = (x: number, y: number, key: string) => (y - x >= min ? <button key={key} type="button" className={cx('gap num', mode === 'pauses' && 'cut')} onClick={() => jump(x)} aria-label={`Jeda ${seconds(y - x)}`}>{seconds(y - x)}</button> : null);
  return (
    <section className="speech-scene">
      {head && <button type="button" className="speech-head" onClick={() => jump(s.start)}><span className="num">{total(s.start)}</span><span className="ellipsis">{s.clip.name || `Scene ${s.index + 1}`}</span></button>}
      {s.words.length ? (
        <p>
          {s.words.flatMap((w, k) => {
            const i = from + k, prev = s.words[k - 1], out = ticks && w.filler && isTicked(w, ticks);
            return [gap(prev ? prev.until : s.start, w.at, `g${i}`), <span key={w.id} data-i={i} className={cx('w', w.sound && 'sound', w.filler === 'sure' && 'fill', out && 'cut', i >= a && i <= b && 'on')}>{w.text}</span>, ' '];
          })}
          {gap(s.words.at(-1)!.until, s.end, 'akhir')}
        </p>
      ) : head && <p className="faint">Tidak ada ucapan</p>}
    </section>
  );
});

const isTicked = (w: TimelineWord, ticks: Record<string, boolean>) => ticks[w.id] ?? w.filler === 'sure';

function Saving({ saved }: { saved: number }) {
  const p = useEditor((s) => s.project!), before = useMemo(() => p.clips.length ? player.duration : 0, [p]);
  return <p className="speech-saving"><b className="num">{seconds(saved)}</b> lebih pendek <span className="muted num">{total(before)} menjadi {total(Math.max(0, before - saved))}</span></p>;
}

function Pauses({ scenes }: { scenes: Scene[] }) {
  const { min, keepLong } = useSpeech(), project = useEditor((s) => s.project!);
  const plan = useMemo(() => planFor(scenes, { pauses: { min, max: keepLong ? PAUSE.max : Infinity } }), [scenes, min, keepLong, project]), n = plan.pauses.length;
  return (
    <div className="speech-card">
      <Slider label="Jeda lebih dari" value={min} min={PAUSE.lowest} max={3} step={0.1} origin={PAUSE.min} digits={1} unit=" dtk" onChange={(v) => setSpeech({ min: v })} />
      <Switch label={`Biarkan jeda di atas ${PAUSE.max} dtk`} hint="Biasanya sengaja, untuk memperlihatkan pemandangan." checked={keepLong} onChange={(v) => setSpeech({ keepLong: v })} />
      {n ? <Saving saved={plan.saved} /> : <p className="hint">Tidak ada jeda yang bisa dipotong.</p>}
      {plan.kept > 0 && <p className="hint">{plan.kept} jeda dibiarkan karena sangat panjang, atau sedang terisi voice over, teks, atau efek.</p>}
      <Button block tone="primary" icon={AudioLines} disabled={!n} onClick={() => applyPlan(plan, `${n} jeda dipotong`)}>{n ? `Potong ${n} jeda` : 'Potong jeda'}</Button>
    </div>
  );
}

function Fillers({ scenes, words }: { scenes: Scene[]; words: TimelineWord[] }) {
  const ticks = useSpeech((s) => s.ticks), project = useEditor((s) => s.project!), found = useMemo(() => words.map((w, i) => ({ w, i })).filter((x) => x.w.filler), [words]);
  const chosen = found.filter((x) => isTicked(x.w, ticks)), key = chosen.map((x) => x.w.id).join(' '), n = chosen.length;
  const plan = useMemo(() => planFor(scenes, { remove: new Set(key ? key.split(' ') : []) }), [scenes, key, project]);
  if (!found.length) return <div className="speech-card"><p className="hint">Tidak ada kata pengisi seperti "eee", "emm", atau "anu".</p></div>;
  const all = (v: boolean) => setSpeech({ ticks: Object.fromEntries(found.map((x) => [x.w.id, v])) });
  return (
    <div className="speech-card">
      <div className="row between"><span className="muted">Hapus centang bila katanya perlu.</span><button type="button" className="link" onClick={() => all(n < found.length)}>{n < found.length ? 'Pilih semua' : 'Kosongkan'}</button></div>
      <ul className="speech-fillers">
        {found.map(({ w, i }) => {
          const on = isTicked(w, ticks), near = (from: number, to: number) => words.slice(Math.max(0, from), to).filter((x) => x.clipId === w.clipId && !x.sound).map((x) => x.text).join(' ');
          return (
            <li key={w.id}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => setSpeech({ ticks: { ...ticks, [w.id]: !on } })}>
                <i>{on && <Check size={11} strokeWidth={3} />}</i>
                <span className="ellipsis"><span className="faint">{near(i - 2, i)} </span><b>{w.sound ? 'gumaman?' : w.text}</b><span className="faint"> {near(i + 1, i + 3)}</span></span>
              </button>
              <button type="button" className="hear num" data-tip="Dengarkan" aria-label={`Dengarkan pada ${clock(w.at)}`} onClick={() => { jump(Math.max(0, w.at - 0.8)); player.play(w.until + 0.8); }}><Play size={11} />{total(w.at)}</button>
            </li>
          );
        })}
      </ul>
      {n > 0 && <Saving saved={plan.saved} />}
      <Button block tone="primary" icon={Scissors} disabled={!n} onClick={() => applyPlan(plan, `${n} kata pengisi dibuang`)}>{n ? `Potong ${n} kata pengisi` : 'Potong kata pengisi'}</Button>
    </div>
  );
}
