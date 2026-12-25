import { Camera, CircleCheck, FolderOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cameraAt } from '../../../../shared/camera.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { api } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { useEditor } from '../../state/editor.ts';
import { toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Segmented, Spinner } from '../../ui/kit.tsx';
import type { SavedFile } from '../common/api.ts';
import { clearTask, TaskStatus, useTask } from '../common/tasks.tsx';
import { photoSize, savePhoto, type Shape } from './photo.ts';

export function PhotoDialog({ onClose }: { onClose: () => void }) {
  const [c] = useState(() => { player.pause(); return currentClip(); }), canvas = useEditor((s) => s.project!.canvas), [shape, setShape] = useState<Shape>('screen'), [saved, setSaved] = useState<SavedFile | null>(null), [loading, setLoading] = useState(true);
  const { task, running } = useTask('photo');
  useEffect(() => () => clearTask('photo'), []);
  useEffect(() => setLoading(true), [shape]);
  if (!c?.media) return <Dialog title="Simpan foto" onClose={onClose}><p>Letakkan playhead di atas klip dulu.</p></Dialog>;
  if (saved) return (
    <Dialog wide title="Foto tersimpan" onClose={onClose} footer={<><Button tone="ghost" onClick={() => setSaved(null)}>Simpan bentuk lain</Button><Button tone="primary" icon={FolderOpen} onClick={() => void api.openFolder('exports').catch(toastError)}>Buka folder hasil</Button></>}>
      <div className="stack"><img className="photo-view" src={saved.url} alt="Foto yang baru disimpan" /><div className="row"><CircleCheck size={16} color="var(--good)" /><span className="grow ellipsis" style={{ userSelect: 'text' }}>{saved.file}</span><span className="muted num">{bytes(saved.size)}</span></div></div>
    </Dialog>
  );
  const v = cameraAt(c.clip.camera, c.source), size = photoSize(shape, canvas, c.is360, c.media), k = 760 / Math.max(size.w, size.h), even = (n: number) => Math.max(64, Math.round((n * k) / 2) * 2);
  const q = new URLSearchParams(Object.entries({ t: c.source, yaw: v.yaw, pitch: v.pitch, roll: v.roll, fov: v.fov, lens: v.lens, stab: c.clip.stabilization, w: even(size.w), h: even(size.h), ...(shape === '360' && { projection: 'equirect' }) }).map(([a, b]) => [a, String(b)]));
  const save = () => void savePhoto(shape).then((f) => { if (f) setSaved(f); });
  return (
    <Dialog wide title="Simpan sebagai foto" onClose={onClose} footer={<><span className="grow muted num">JPG, {size.w}×{size.h}</span><Button tone="primary" size="big" icon={Camera} busy={running} onClick={save}>Simpan foto</Button></>}>
      <div className="stack">
        <div className="photo-view" data-loading={loading || undefined}><img src={`/api/media/${encodeURIComponent(c.media.id)}/frame?${q}`} alt="Pratinjau foto" onLoad={() => setLoading(false)} onError={() => setLoading(false)} />{loading && <Spinner size={22} />}</div>
        <Segmented<Shape> label="Bentuk foto" value={shape} onChange={setShape} options={[{ value: 'screen', label: 'Seperti di layar' }, { value: 'wide', label: 'Lebar 16:9' }, { value: 'tall', label: 'Tegak 9:16' }, { value: 'square', label: 'Kotak' }, ...(c.is360 ? [{ value: '360' as const, label: 'Foto 360 utuh' }] : [])]} />
        <p className="hint">{shape === '360' ? 'Seluruh sekeliling dalam satu foto. Facebook dan Google Photos bisa menampilkannya sebagai foto 360.' : 'Diambil langsung dari rekaman asli, tanpa teks dan warna yang kamu tambahkan.'}</p>
        {task && !running && <TaskStatus of="photo" onRetry={save} />}
      </div>
    </Dialog>
  );
}
