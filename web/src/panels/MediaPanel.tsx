import { FileVideo, FolderOpen, FolderPlus, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Media } from '../../../shared/project.ts';
import { MediaCard } from '../features/media/Card.tsx';
import { FolderCards, FolderHead, MediaTools, MissingNote } from '../features/media/MediaTools.tsx';
import { openMediaDialog, setPanel, usePanel, visible } from '../features/media/state.ts';
import { api } from '../lib/api.ts';
import { bytes } from '../lib/format.ts';
import { refreshLibrary, useApp } from '../state/app.ts';
import { useEditor } from '../state/editor.ts';
import { toastError } from '../state/ui.ts';
import { importPath, tellSound, useUploads } from '../state/uploads.ts';
import { RecordButton } from '../features/rekam/Entry.tsx';
import { SlotList } from '../features/contoh/Slots.tsx';
import { offerFill } from '../features/contoh/slots.ts';
import { shown } from '../../../shared/slot.ts';
import { AddMedia } from '../ui/AddMedia.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Button, Empty, IconButton, Progress } from '../ui/kit.tsx';

export function MediaPanel() {
  const every = useApp((s) => s.media), media = shown(every), library = useApp((s) => s.library), uploads = useUploads((s) => s.list), [renaming, setRenaming] = useState<Media | null>(null);
  useEffect(() => { void refreshLibrary(); }, []);
  const panel = usePanel(), project = useEditor((s) => s.project), { items, folders } = visible(media, panel, project), quiet = !panel.q && panel.filter === 'all', waiting = (library ?? []).filter((f) => !f.mediaId && f.kind !== 'audio');
  return (
    <div className="panel">
      <div className="panel-head"><h2>Media</h2><IconButton icon={FolderPlus} tip="Masukkan satu folder sekaligus, atau jadikan foto-fotonya timelapse" onClick={() => openMediaDialog({ kind: 'folder' })} /><IconButton icon={FolderOpen} tip="Buka folder inbox. File yang disalin ke sana muncul di sini tanpa diunggah." onClick={() => void api.openFolder('inbox').then(() => setTimeout(refreshLibrary, 3000)).catch(toastError)} /><IconButton icon={RefreshCw} tip="Cek ulang folder" onClick={() => void refreshLibrary()} /></div>
      <div className="panel-body">
        <SlotList />
        <AddMedia block onAdded={(l) => { offerFill(l); tellSound(l); }} />
        <RecordButton />
        <MissingNote media={media} />
        <MediaTools media={media} />
        <FolderHead />
        {!items.length && !folders.length && !uploads.length && !waiting.length && (quiet && !panel.folder ? <Empty icon={FileVideo} title="Belum ada rekaman"><p>Tarik file .insv, video, atau foto ke sini.</p></Empty> : <Empty icon={FileVideo} title={quiet ? 'Folder ini kosong' : 'Tidak ada yang cocok'}>{!quiet && <Button size="small" onClick={() => setPanel({ q: '', filter: 'all' })}>Tampilkan semua</Button>}</Empty>)}
        <FolderCards folders={folders} />
        <div className="media-grid" data-view={panel.view} onClick={(e) => { if (e.target === e.currentTarget) setPanel({ picked: new Set() }); }}>
          {uploads.map((u) => <div key={u.id} className="media-card"><div className="pic"><FileVideo size={20} /></div><b className="ellipsis">{u.name}</b><Progress value={u.progress} /></div>)}
          {items.map((m) => <MediaCard key={m.id} m={m} shown={items} rename={() => setRenaming(m)} />)}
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

function RenameMedia({ m, onClose }: { m: Media; onClose: () => void }) {
  const [name, setName] = useState(m.name);
  const save = () => void api.renameMedia(m.id, name.trim()).then(onClose).catch(toastError);
  return (
    <Dialog title="Ganti nama media" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" disabled={!name.trim()} onClick={save}>Simpan</Button></>}>
      <div className="stack"><input className="field" autoFocus aria-label="Nama media" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) save(); }} /><p className="hint">Hanya nama di aplikasi ini. Nama file aslinya tidak berubah.</p></div>
    </Dialog>
  );
}
