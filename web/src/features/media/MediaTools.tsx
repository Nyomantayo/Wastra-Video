import { ArrowDownUp, ChevronLeft, Folder, FolderSearch, LayoutGrid, List, Search, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import type { Media } from '../../../../shared/project.ts';
import { draggedMedia } from '../../lib/drag-media.ts';
import { useApp } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { Button, cx, IconButton } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { FILTERS, fits, openMediaDialog, organize, setPanel, SORTS, targets, usePanel, type Filter, type Sort } from './state.ts';

/** Di bawah jumlah ini semua media terlihat sekaligus, jadi alat pencarian hanya akan mengganggu. */
const MANY = 9;

/** Pencarian, saringan, dan urutan; baru muncul saat medianya banyak. */
export function MediaTools({ media }: { media: readonly Media[] }) {
  const s = usePanel(), p = useEditor((x) => x.project), rows = media.filter((m) => m.kind !== 'audio');
  if (rows.length < MANY && !media.some((m) => m.folder || m.favorite) && s.filter === 'all' && !s.q) return null;
  const filters = (Object.keys(FILTERS) as Filter[]).filter((f) => f === 'all' || f === s.filter || (f !== 'missing' && media.some((m) => fits(m, f, p)) && !(f === 'video' && !media.some((m) => m.is360 || m.kind === 'image'))));
  return (
    <div className="stack media-tools">
      <div className="row" style={{ gap: 2 }}>
        <label className="search grow"><Search size={14} /><input className="field" type="search" placeholder="Cari nama" aria-label="Cari media" value={s.q} onChange={(e) => setPanel({ q: e.target.value })} />{s.q && <IconButton icon={X} size={13} tip="Hapus pencarian" onClick={() => setPanel({ q: '' })} />}</label>
        <IconButton icon={ArrowDownUp} tip={`Urutkan: ${SORTS[s.sort]}`} onClick={(e) => openMenu(e, (Object.keys(SORTS) as Sort[]).map((k) => ({ label: SORTS[k], on: s.sort === k, run: () => setPanel({ sort: k }) })))} />
        <IconButton icon={s.view === 'grid' ? List : LayoutGrid} tip={s.view === 'grid' ? 'Tampilkan sebagai daftar' : 'Tampilkan sebagai gambar'} onClick={() => setPanel({ view: s.view === 'grid' ? 'list' : 'grid' })} />
      </div>
      <div className="chips" role="group" aria-label="Saring media">{filters.map((f) => <button key={f} type="button" aria-pressed={s.filter === f} onClick={() => setPanel({ filter: f, picked: new Set() })}>{FILTERS[f]}</button>)}</div>
    </div>
  );
}

export function MissingNote({ media }: { media: readonly Media[] }) {
  const lost = media.filter((m) => m.missing);
  if (!lost.length) return null;
  return (
    <div className="problem-box" role="alert">
      <TriangleAlert size={16} /><p>{lost.length === 1 ? <><b>{lost[0]!.name}</b> tidak ada lagi di tempatnya.</> : `${lost.length} file rekaman tidak ada lagi di tempatnya.`} Proyekmu tetap aman, tetapi belum bisa diekspor.</p>
      <div className="row"><Button size="small" icon={FolderSearch} onClick={() => openMediaDialog({ kind: 'find', id: lost.length === 1 ? lost[0]!.id : null })}>Cari filenya</Button></div>
    </div>
  );
}

export function FolderHead() {
  const folder = usePanel((s) => s.folder), quiet = usePanel((s) => !s.q && s.filter === 'all');
  return folder && quiet ? <button type="button" className="folder-back" onClick={() => setPanel({ folder: null, picked: new Set() })}><ChevronLeft size={15} /><b className="ellipsis">{folder}</b></button> : null;
}
/** Folder juga menerima media yang ditarik ke atasnya. */
export function FolderCards({ folders }: { folders: { name: string; count: number }[] }) {
  const [over, setOver] = useState<string | null>(null), list = useApp((s) => s.media);
  if (!folders.length) return null;
  return (
    <div className="folders">
      {folders.map((f) => (
        <button key={f.name} type="button" className={cx('folder', over === f.name && 'over')} onClick={() => setPanel({ folder: f.name, picked: new Set() })}
          onContextMenu={(e) => openMenu(e, [{ label: 'Keluarkan semua isinya', icon: Folder, run: () => void organize(list.filter((m) => m.folder === f.name).map((m) => m.id), { folder: null }) }])}
          onDragOver={(e) => { if (draggedMedia()) { e.preventDefault(); setOver(f.name); } }} onDragLeave={() => setOver(null)}
          onDrop={(e) => { const m = draggedMedia(); setOver(null); if (!m) return; e.preventDefault(); e.stopPropagation(); void organize(targets(m.id), { folder: f.name }); setPanel({ picked: new Set() }); }}>
          <Folder size={15} /><span className="ellipsis grow">{f.name}</span><span className="hint num">{f.count}</span>
        </button>
      ))}
    </div>
  );
}
