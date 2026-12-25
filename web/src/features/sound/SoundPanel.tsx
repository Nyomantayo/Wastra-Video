import { Pause, Play, Plus, Search, Volume2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { player } from '../../engine/player.ts';
import { addAudio } from '../../lib/actions.ts';
import { clock } from '../../lib/format.ts';
import { stopListening } from '../../panels/AudioRow.tsx';
import { done } from '../common/done.ts';
import { toast, toastError } from '../../state/ui.ts';
import { cx, Empty, Segmented, Spinner } from '../../ui/kit.tsx';
import { v2, type Sfx } from '../common/api.ts';
import { mediaReady } from '../common/media.ts';
import { Problem } from '../common/tasks.tsx';
import { BeatTool } from './BeatTool.tsx';

/** Daftar cukup diambil sekali. */
let cache: Sfx[] | null = null;
let el: HTMLAudioElement | null = null;
let lastTab: 'list' | 'beats' = 'list';

export function SoundPanel() {
  const [list, setList] = useState(cache), [error, setError] = useState(''), [query, setQuery] = useState(''), [category, setCategory] = useState(''), [playing, setPlaying] = useState<string | null>(null), [adding, setAdding] = useState<string | null>(null), [tab, setTab] = useState(lastTab);
  const load = () => { setError(''); v2.sfx().then((x) => setList((cache = x))).catch((e: Error) => setError(e.message)); };
  const stop = () => { el?.pause(); el = null; setPlaying(null); };
  useEffect(() => { if (!cache) load(); return () => { el?.pause(); el = null; }; }, []);
  const categories = useMemo(() => [...new Set((list ?? []).map((s) => s.category))], [list]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), shown = (list ?? []).filter((s) => (!category || s.category === category) && words.every((w) => `${s.name} ${s.category}`.toLowerCase().includes(w)));
  const listen = (s: Sfx) => {
    const same = playing === s.id;
    stop();
    if (same) return;
    stopListening();
    player.pause();
    el = new Audio(s.url);
    el.onended = stop;
    el.play().catch(() => { stop(); toast('Suara ini tidak bisa diputar.', { tone: 'error' }); });
    setPlaying(s.id);
  };
  const add = async (s: Sfx) => {
    if (adding) return;
    const at = player.time;
    stop();
    setAdding(s.id);
    try {
      if (addAudio(await mediaReady(await v2.useSfx(s.id)), 'sfx', at, { name: s.name, volume: 0.8 })) done(`${s.name} ditaruh di ${clock(at)}`, 3500);
    } catch (e) { toastError(e); } finally { setAdding(null); }
  };
  return (
    <div className="panel">
      <div className="panel-head"><h2>Suara</h2>{list && tab === 'list' && <span className="hint num">{list.length} suara</span>}</div>
      <div className="panel-body">
        <Segmented label="Bagian" value={tab} onChange={(t) => { stop(); lastTab = t; setTab(t); }} options={[{ value: 'list', label: 'Efek suara' }, { value: 'beats', label: 'Ketukan musik' }]} />
        {tab === 'beats' ? <BeatTool /> : error ? <Problem text={error} onRetry={load} /> : !list ? <div className="empty"><Spinner size={20} /><span>Memuat suara</span></div> : !list.length ? <Empty icon={Volume2} title="Belum ada efek suara"><p>Kamu tetap bisa memasukkan file suara sendiri lewat panel Musik.</p></Empty> : <>
          <label className="search"><Search size={15} /><input className="field" type="search" placeholder="Cari, misalnya whoosh" aria-label="Cari efek suara" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          <div className="chips" role="group" aria-label="Jenis suara">{['', ...categories].map((c) => <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>{c || 'Semua'}</button>)}</div>
          <ul className="sfx-list">
            {shown.map((s) => (
              <li key={s.id} className={cx(playing === s.id && 'on')}>
                <button type="button" className="listen" aria-label={`${playing === s.id ? 'Berhenti' : 'Dengarkan'} ${s.name}`} onClick={() => listen(s)}>{playing === s.id ? <Pause size={14} fill="currentColor" strokeWidth={0} /> : <Play size={14} fill="currentColor" strokeWidth={0} />}<span className="ellipsis grow">{s.name}</span><span className="hint num">{s.duration.toFixed(1).replace(".", ",")} dtk</span></button>
                <button type="button" className="icon-btn" data-tip="Taruh di playhead" aria-label={`Taruh ${s.name} di playhead`} disabled={!!adding} onClick={() => void add(s)}>{adding === s.id ? <Spinner size={14} /> : <Plus size={16} />}</button>
              </li>
            ))}
          </ul>
          {!shown.length && <p className="hint" style={{ textAlign: 'center' }}>Tidak ada suara yang cocok.</p>}
        </>}
      </div>
    </div>
  );
}
