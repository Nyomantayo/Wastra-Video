import { EllipsisVertical, FileVideo, FolderOpen, ImagePlus, Pencil, PictureInPicture2, Plus, RefreshCw, TriangleAlert, Unlink, Wallpaper } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Media } from '../../../shared/project.ts';
import { addClip, addImageOverlay, addVideoOverlay } from '../lib/actions.ts';
import { api } from '../lib/api.ts';
import { startMediaDrag } from '../lib/drag-media.ts';
import { bytes, clock, mediaDetail } from '../lib/format.ts';
import { refreshLibrary, useApp } from '../state/app.ts';
import { commit } from '../state/editor.ts';
import { toast, toastError } from '../state/ui.ts';
import { importPath, useUploads } from '../state/uploads.ts';
import { RecordButton } from '../features/rekam/Entry.tsx';
import { SlotList } from '../features/contoh/Slots.tsx';
import { offerFill } from '../features/contoh/slots.ts';
import { shown } from '../../../shared/slot.ts';
import { AddMedia } from '../ui/AddMedia.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Button, Empty, IconButton, Progress } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { Thumb } from '../ui/Thumb.tsx';

export function MediaPanel() {
  const media = useApp((s) => s.media), library = useApp((s) => s.library), uploads = useUploads((s) => s.list), [renaming, setRenaming] = useState<Media | null>(null);
  useEffect(() => { void refreshLibrary(); }, []);
  const items = shown(media).filter((m) => m.kind !== 'audio'), waiting = (library ?? []).filter((f) => !f.mediaId && f.kind !== 'audio');
  return (
    <div className="panel">
      <div className="panel-head"><h2>Media</h2><IconButton icon={FolderOpen} tip="Buka folder inbox. File yang disalin ke sana muncul di sini tanpa diunggah." onClick={() => void api.openFolder('inbox').then(() => setTimeout(refreshLibrary, 3000)).catch(toastError)} /><IconButton icon={RefreshCw} tip="Cek ulang folder" onClick={() => void refreshLibrary()} /></div>
      <div className="panel-body">
        <SlotList />
        <AddMedia block onAdded={offerFill} />
        <RecordButton />
        {!items.length && !uploads.length && !waiting.length && <Empty icon={FileVideo} title="Belum ada rekaman"><p>Tarik file .insv, video, atau foto ke sini.</p></Empty>}
        <div className="media-grid">
          {uploads.map((u) => <div key={u.id} className="media-card"><div className="pic"><FileVideo size={20} /></div><b className="ellipsis">{u.name}</b><Progress value={u.progress} /></div>)}
          {items.map((m) => <MediaCard key={m.id} m={m} rename={() => setRenaming(m)} />)}
        </div>
        {waiting.length > 0 && <>
          <h3 className="sub">Ditemukan di folder</h3>
          <div className="stack" style={{ gap: 2 }}>
            {waiting.map((f) => (
              <button key={f.path} type="button" className="source" onClick={() => void importPath(f.path)}>
                <FileVideo size={16} className="faint" /><span className="grow"><b className="ellipsis">{f.name}</b><span className="hint num">{bytes(f.size)}</span></span><Plus size={15} />
              </button>
            ))}
          </div>
        </>}
      </div>
      {renaming && <RenameMedia m={renaming} onClose={() => setRenaming(null)} />}
    </div>
  );
}

function MediaCard({ m, rename }: { m: Media; rename: () => void }) {
  // Gambar bergerak hampir selalu dipakai sebagai stiker; sebagai klip utama gambarnya diam.
  const [at, setAt] = useState(0.3), ready = m.status === 'ready', add = () => (m.anim ? addImageOverlay(m) : addClip(m)), tip = m.anim ? 'Tempel di atas video' : 'Tambah ke timeline';
  const menu = (e: React.MouseEvent) => openMenu(e, [
    { label: m.anim ? 'Tambah ke timeline sebagai gambar diam' : 'Tambah ke timeline', icon: Plus, disabled: !ready, run: () => addClip(m) },
    ...(m.kind !== 'image' ? [{ label: 'Tempel sebagai video kecil', icon: PictureInPicture2, disabled: !ready, run: () => addVideoOverlay(m) }] : []),
    ...(m.kind === 'image' ? [
      { label: 'Tempel di atas video', icon: ImagePlus, disabled: !ready, run: () => addImageOverlay(m) },
      { label: 'Jadikan latar', icon: Wallpaper, disabled: !ready, run: () => void commit([{ op: 'project.update', canvas: { background: { type: 'image', mediaId: m.id } } }]) },
    ] : []),
    'line',
    { label: 'Ganti nama', icon: Pencil, run: rename },
    { label: 'Siapkan ulang preview', icon: RefreshCw, run: () => void api.rebuildMedia(m.id).then(() => toast('Preview disiapkan ulang')).catch(toastError) },
    { label: 'Lepas dari daftar', icon: Unlink, run: () => void api.removeMedia(m.id).then(() => toast(`${m.name} dilepas dari daftar. Filenya tetap ada di komputermu.`)).catch(toastError) },
  ]);
  return (
    <div className="media-card" draggable={ready} onDragStart={(e) => startMediaDrag(e, m)} onDoubleClick={add} onContextMenu={menu} title={`${m.name}\n${mediaDetail(m)}${m.camera ? `\n${m.camera}` : ''}`}>
      <div className="pic" onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt((e.clientX - r.left) / r.width); }} onPointerLeave={() => setAt(0.3)}>
        {m.status === 'error' ? <TriangleAlert size={20} color="var(--danger)" /> : <Thumb media={m} at={at} />}
        {m.is360 && <span className="badge-360">360°</span>}
        {m.anim && <span className="badge-360">Bergerak</span>}
        {ready && m.kind !== 'image' && <time className="num">{clock(m.duration, 0)}</time>}
        {ready && <button type="button" className="add" aria-label={m.anim ? `Tempel ${m.name} di atas video` : `Tambah ${m.name} ke timeline`} data-tip={tip} onClick={add}><Plus size={16} strokeWidth={2.4} /></button>}
      </div>
      <div className="row" style={{ gap: 2 }}><b className="ellipsis grow">{m.name}</b><IconButton icon={EllipsisVertical} size={14} tip="Pilihan media" onClick={menu} /></div>
      {m.status === 'processing' && <><Progress value={m.progress} /><span className="hint num">Menyiapkan preview {Math.round(m.progress * 100)}%</span></>}
      {m.status === 'error' && <span className="hint" style={{ color: 'var(--danger)' }}>{m.error ?? 'File tidak bisa dibaca'}</span>}
    </div>
  );
}

function RenameMedia({ m, onClose }: { m: Media; onClose: () => void }) {
  const [name, setName] = useState(m.name);
  const save = () => void api.renameMedia(m.id, name.trim()).then(onClose).catch(toastError);
  return (
    <Dialog title="Ganti nama media" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" disabled={!name.trim()} onClick={save}>Simpan</Button></>}>
      <div className="stack"><input className="field" autoFocus aria-label="Nama media" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) save(); }} /><p className="hint">Hanya nama di aplikasi ini. Nama file aslinya tidak berubah.</p></div>
    </Dialog>
  );
}
