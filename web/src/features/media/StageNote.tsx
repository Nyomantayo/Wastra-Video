import { FileSearch, TriangleAlert } from 'lucide-react';
import { useCurrentClip } from '../../lib/actions.ts';
import { Button } from '../../ui/kit.tsx';
import { openMediaDialog } from './state.ts';

/** Gambarnya masih ada dari salinan pratinjau, jadi klipnya tetap bisa diedit; yang belum bisa hanya ekspor. */
export function MissingStageNote() {
  const c = useCurrentClip();
  if (!c || (c.media && !c.media.missing)) return null;
  return (
    <div className="stage-lost" role="status">
      <TriangleAlert size={15} /><span className="grow">{c.media ? <>File <b>{c.media.name}</b> hilang. Yang tampil hanya salinan pratinjaunya.</> : 'Rekaman klip ini tidak ada di daftar media.'}</span>
      <Button size="small" icon={FileSearch} onClick={() => openMediaDialog(c.media ? { kind: 'find', id: c.media.id } : { kind: 'replace', id: c.clip.mediaId, clipId: c.clip.id })}>{c.media ? 'Cari filenya' : 'Pilih penggantinya'}</Button>
    </div>
  );
}
