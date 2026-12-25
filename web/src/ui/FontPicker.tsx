import { Check, ChevronDown, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findFont, FONT_CATEGORIES, type FontCategory, type FontFamily } from '../../../shared/fonts.ts';
import { addFontFile, listFonts, loadFont, loadSample, sampleFace, useFonts } from '../lib/fonts.ts';
import { useEditor } from '../state/editor.ts';
import { toast, toastError } from '../state/ui.ts';
import { pickFiles } from '../state/uploads.ts';
import { Button, cx } from './kit.tsx';

type Group = 'semua' | FontCategory | 'mine' | 'system';
const GROUPS: { id: Group; label: string }[] = [{ id: 'semua', label: 'Semua' }, ...(Object.entries(FONT_CATEGORIES) as [FontCategory, string][]).map(([id, label]) => ({ id, label })), { id: 'mine', label: 'Punyaku' }, { id: 'system', label: 'Di komputer' }];
const inGroup = (f: FontFamily, g: Group) => g === 'semua' || f.category === g || f.source === g;

/** Pilih font sambil melihat bentuk hurufnya. Daftar tetap terbuka supaya beberapa font bisa dicoba berturut-turut di video. */
export function FontPicker({ value, onChange, none }: { value: string | null; onChange: (font: string | null) => void; /** pilihan "ikut gaya" */ none?: string }) {
  const [open, setOpen] = useState(false), [group, setGroup] = useState<Group>('semua'), [query, setQuery] = useState(''), list = useFonts((s) => s.list), box = useRef<HTMLDivElement>(null);
  const known = value === null || list.some((f) => f.name === value), current = value === null ? undefined : findFont(value);
  const shown = useMemo(() => { const q = query.trim().toLowerCase(); return list.filter((f) => (q ? f.name.toLowerCase().includes(q) : inGroup(f, group))); }, [list, group, query]);
  const used = useEditor((s) => s.project!.overlays.flatMap((o) => (o.type === 'text' ? [o.font] : [])).sort().join('|'));
  useEffect(() => { if (open) void listFonts(); }, [open]);
  useEffect(() => { if (current) void loadSample(current); }, [current]);
  // Font yang sedang dipakai langsung terlihat saat daftar dibuka.
  useEffect(() => { if (open) box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'center' }); }, [open, group]);
  const pick = (name: string | null) => { if (name) void loadFont(name); onChange(name); };
  const add = async () => {
    const files = await pickFiles('.ttf,.otf');
    let last: FontFamily | null = null;
    for (const f of files) try { last = await addFontFile(f); } catch (e) { toastError(e); }
    if (!last) return;
    setQuery('');
    setGroup('mine');
    pick(last.name);
    toast(`Font ${last.name} ditambahkan.`);
  };
  return (
    <div className="font-picker">
      <button type="button" className="field font-now" aria-expanded={open} aria-label="Jenis huruf" onClick={() => setOpen(!open)}>
        <span className="ellipsis grow" style={current ? { fontFamily: `"${sampleFace(current)}"` } : undefined}>{value ?? none}</span><ChevronDown size={14} />
      </button>
      {!known && <p className="note warn">Font {value} tidak ada di komputer ini. Teks memakai Inter sampai fontnya ditambahkan.</p>}
      {open && <div className="font-panel" ref={box}>
        <label className="font-search"><Search size={14} /><input type="text" value={query} placeholder="Cari font" aria-label="Cari font" onChange={(e) => setQuery(e.target.value)} /></label>
        <div className="font-groups" role="group" aria-label="Jenis font">{GROUPS.map((g) => <button key={g.id} type="button" aria-pressed={!query && g.id === group} onClick={() => { setQuery(''); setGroup(g.id); }}>{g.label}</button>)}</div>
        <div className="font-list" role="listbox" aria-label="Daftar font">
          {none && !query && group === 'semua' && <button type="button" role="option" aria-selected={value === null} onClick={() => pick(null)}><span className="grow">{none}</span>{value === null && <Check size={14} />}</button>}
          {shown.map((f) => <Row key={f.name} f={f} on={f.name === value} used={used.split('|').includes(f.name)} onPick={() => pick(f.name)} />)}
          {!shown.length && <p className="hint">{query ? `Tidak ada font bernama “${query}”.` : group === 'mine' ? 'Belum ada font tambahan. Tekan tombol di bawah untuk memasukkan file TTF atau OTF.' : 'Tidak ada font di sini.'}</p>}
        </div>
        <Button size="small" block icon={Plus} onClick={() => void add()}>Tambah font dari file</Button>
        {group === 'system' && <p className="hint">Font dari Windows atau aplikasi lain. Periksa lisensinya kalau videomu komersial.</p>}
      </div>}
    </div>
  );
}

/** Contoh huruf baru dimuat saat barisnya terlihat, karena daftar font komputer bisa ratusan. */
function Row({ f, on, used, onPick }: { f: FontFamily; on: boolean; used: boolean; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null), [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); void loadSample(f).then(() => { if (alive) setReady(true); }); } }, { rootMargin: '120px' });
    o.observe(ref.current!);
    return () => { alive = false; o.disconnect(); };
  }, [f]);
  return <button ref={ref} type="button" role="option" aria-selected={on} className={cx(on && 'on')} title={f.name} onClick={onPick}><span className="ellipsis grow" style={ready ? { fontFamily: `"${sampleFace(f)}"` } : { opacity: 0.45 }}>{f.name}</span>{on ? <Check size={14} /> : used && <span className="hint">dipakai</span>}</button>;
}
