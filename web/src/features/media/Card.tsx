import { CircleCheck, EllipsisVertical, FileSearch, FolderInput, ImagePlus, Info, Music, Pencil, PictureInPicture2, Play, Plus, RefreshCw, Replace, Star, TriangleAlert, Unlink, Wallpaper } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { newId } from '../../../../shared/ops.ts';
import type { Media } from '../../../../shared/project.ts';
import { usesOf } from '../../../../shared/replace.ts';
import { addClip, addImageOverlay, addVideoOverlay } from '../../lib/actions.ts';
import { api } from '../../lib/api.ts';
import { startMediaDrag } from '../../lib/drag-media.ts';
import { clock, mediaDetail } from '../../lib/format.ts';
import { getMedia } from '../../state/app.ts';
import { commit, selectMany, useEditor } from '../../state/editor.ts';
import { toast, toastError } from '../../state/ui.ts';
import { cx, IconButton, Progress } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { Thumb } from '../../ui/Thumb.tsx';
import { partOf } from './SourceDialog.tsx';
import { openMediaDialog, organize, pick, targets, usePanel } from './state.ts';

const detach = async (ids: string[]) => {
  let done = 0;
  for (const id of ids) try { await api.removeMedia(id); done++; } catch (e) { toastError(e); }
  if (done) toast(`${done === 1 ? 'Satu media' : `${done} media`} dilepas dari daftar. Filenya tetap ada di komputermu.`);
};
/** Beberapa rekaman sekaligus, urut nama, sebagai satu langkah yang bisa diurungkan. */
function addMany(ids: string[]) {
  const list = ids.flatMap((id) => getMedia(id) ?? []).filter((m) => m.status === 'ready' && m.kind !== 'audio').sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true })), made = list.map((m) => ({ kind: 'clip' as const, id: newId('clip'), m }));
  if (made.length && commit(made.map(({ id, m }) => ({ op: 'clip.add', clip: { id, mediaId: m.id, ...partOf(m) } })))) selectMany(made.map(({ kind, id }) => ({ kind, id })));
}
function menuOf(m: Media, rename: () => void) {
  const ready = m.status === 'ready', ids = targets(m.id), many = ids.length > 1, p = useEditor.getState().project, used = !!p && usesOf(p, m.id).total > 0;
  if (many) return [
    { label: `Tambah ${ids.length} media ke timeline`, icon: Plus, run: () => addMany(ids) },
    { label: 'Pindah ke folder', icon: FolderInput, run: () => openMediaDialog({ kind: 'move', ids }) },
    { label: 'Jadikan favorit', icon: Star, run: () => void organize(ids, { favorite: true }) },
    'line' as const,
    { label: 'Lepas dari daftar', icon: Unlink, run: () => void detach(ids) },
  ];
  return [
    { label: m.anim ? 'Tambah ke timeline sebagai gambar diam' : 'Tambah ke timeline', icon: Plus, disabled: !ready, run: () => addClip(m) },
    { label: m.kind === 'image' ? 'Lihat' : 'Putar dan tandai bagian', icon: Play, disabled: !ready, run: () => openMediaDialog({ kind: 'source', id: m.id }) },
    ...(m.kind !== 'image' && m.kind !== 'audio' ? [{ label: 'Tempel sebagai video kecil', icon: PictureInPicture2, disabled: !ready, run: () => addVideoOverlay(m) }] : []),
    ...(m.kind === 'image' ? [
      { label: 'Tempel di atas video', icon: ImagePlus, disabled: !ready, run: () => addImageOverlay(m) },
      { label: 'Jadikan latar', icon: Wallpaper, disabled: !ready, run: () => void commit([{ op: 'project.update', canvas: { background: { type: 'image', mediaId: m.id } } }]) },
    ] : []),
    'line' as const,
    { label: 'Favorit', icon: Star, on: !!m.favorite, run: () => void organize([m.id], { favorite: !m.favorite }) },
    { label: 'Pindah ke folder', icon: FolderInput, run: () => openMediaDialog({ kind: 'move', ids }) },
    { label: 'Ganti nama', icon: Pencil, run: rename },
    ...(used ? [{ label: 'Ganti dengan rekaman lain', icon: Replace, run: () => openMediaDialog({ kind: 'replace', id: m.id }) }] : []),
    { label: 'Rincian', icon: Info, run: () => openMediaDialog({ kind: 'details', id: m.id }) },
    'line' as const,
    ...(m.missing ? [{ label: 'Cari filenya', icon: FileSearch, run: () => openMediaDialog({ kind: 'find', id: m.id }) }] : [{ label: 'Siapkan ulang preview', icon: RefreshCw, run: () => void api.rebuildMedia(m.id).then(() => toast('Preview disiapkan ulang')).catch(toastError) }]),
    { label: 'Lepas dari daftar', icon: Unlink, run: () => void detach([m.id]) },
  ];
}

export function MediaCard({ m, rename, shown }: { m: Media; rename: () => void; shown: readonly Media[] }) {
  const [at, setAt] = useState(0.3), ready = m.status === 'ready', list = usePanel((s) => s.view === 'list'), on = usePanel((s) => s.picked.has(m.id)), uses = useEditor((s) => (s.project ? usesOf(s.project, m.id).total : 0));
  // Gambar bergerak hampir selalu dipakai sebagai stiker; sebagai klip utama gambarnya diam.
  const add = () => (m.anim ? addImageOverlay(m) : addClip(m));
  const menu = (e: MouseEvent) => { if (!usePanel.getState().picked.has(m.id)) pick(m.id, { ctrlKey: false, metaKey: false, shiftKey: false }, shown); openMenu(e, menuOf(m, rename)); };
  const pic = (
    <div className="pic" onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt((e.clientX - r.left) / r.width); }} onPointerLeave={() => setAt(0.3)}>
      {m.status === 'error' ? <TriangleAlert size={20} color="var(--danger)" /> : m.kind === 'audio' ? <Music size={20} /> : <Thumb media={m} at={at} />}
      {m.missing && <span className="gone"><TriangleAlert size={16} />{!list && 'File hilang'}</span>}
      {m.is360 && !list && <span className="badge-360">360°</span>}
      {m.anim && !list && <span className="badge-360">Bergerak</span>}
      {ready && m.kind !== 'image' && !list && !m.missing && <time className="num">{clock(m.duration, 0)}</time>}
      {ready && !m.missing && <button type="button" className="add" aria-label={m.anim ? `Tempel ${m.name} di atas video` : `Tambah ${m.name} ke timeline`} data-tip={m.anim ? 'Tempel di atas video' : m.mark ? 'Tambah bagian yang ditandai ke timeline' : 'Tambah ke timeline'} onClick={(e) => { e.stopPropagation(); add(); }}><Plus size={16} strokeWidth={2.4} /></button>}
      {ready && !list && <button type="button" className="peek" aria-label={`Lihat ${m.name}`} data-tip={m.kind === 'image' ? 'Lihat' : 'Putar dan tandai bagian terbaik'} onClick={(e) => { e.stopPropagation(); openMediaDialog({ kind: 'source', id: m.id }); }}><Play size={13} fill="currentColor" /></button>}
      {m.mark && m.duration > 0 && <i className="marked" style={{ left: `${(m.mark.from / m.duration) * 100}%`, width: `${((m.mark.to - m.mark.from) / m.duration) * 100}%` }} />}
    </div>
  );
  const flags = <>{m.favorite && <Star size={12} className="fav" fill="currentColor" aria-label="Favorit" />}{uses > 0 && <span className="used num" data-tip={`Dipakai ${uses} kali di proyek ini`}><CircleCheck size={12} aria-label={`Dipakai ${uses} kali di proyek ini`} />{uses > 1 && uses}</span>}</>;
  return (
    <div className={cx('media-card', on && 'on', m.missing && 'missing')} draggable={ready} onDragStart={(e) => startMediaDrag(e, m)} onClick={(e) => pick(m.id, e, shown)} onDoubleClick={() => { if (!m.missing) add(); }} onContextMenu={menu} title={`${m.name}\n${mediaDetail(m)}${m.camera ? `\n${m.camera}` : ''}`}>
      {pic}
      <div className="about">
        <div className="row" style={{ gap: 3 }}><b className="ellipsis grow">{m.name}</b>{flags}<IconButton icon={EllipsisVertical} size={14} tip="Pilihan media" onClick={menu} /></div>
        {list && ready && <span className="hint num ellipsis">{mediaDetail(m)}</span>}
        {m.status === 'processing' && <><Progress value={m.progress} /><span className="hint num">Menyiapkan preview {Math.round(m.progress * 100)}%</span></>}
        {m.status === 'error' && <span className="hint" style={{ color: 'var(--danger)' }}>{m.error ?? 'File tidak bisa dibaca'}</span>}
        {m.missing && <button type="button" className="link" onClick={(e) => { e.stopPropagation(); openMediaDialog({ kind: 'find', id: m.id }); }}>Cari filenya</button>}
      </div>
    </div>
  );
}
