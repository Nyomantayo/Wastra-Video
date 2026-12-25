import { Plus } from 'lucide-react';
import type { Media } from '../../../shared/project.ts';
import { ACCEPT, pickFiles, pickMedia, uploadAll, useUploads } from '../state/uploads.ts';
import { Button } from './kit.tsx';

/** Cara utama memasukkan rekaman: jendela pilih file Windows. Mengunggah salinan tetap ada sebagai cara kedua. */
export function AddMedia({ accept = ACCEPT, tone, size, block, onAdded }: { accept?: string; tone?: 'primary'; size?: 'small'; block?: boolean; onAdded?: (list: Media[]) => void }) {
  const picking = useUploads((s) => s.picking), done = (list: Media[]) => { if (list.length) onAdded?.(list); };
  return (
    <div className="add-media">
      <Button icon={Plus} {...(tone && { tone })} {...(size && { size })} {...(block && { block })} busy={picking} onClick={() => void pickMedia().then(done)}>{picking ? 'Pilih file di jendela yang terbuka' : 'Tambah media'}</Button>
      <p className="hint">File asli harus tetap di tempatnya. <button type="button" className="link" onClick={() => void pickFiles(accept).then(uploadAll).then(done)}>Unggah salinan saja</button></p>
    </div>
  );
}
