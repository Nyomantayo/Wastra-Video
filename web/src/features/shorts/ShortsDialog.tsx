import { RectangleVertical } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cameraAt } from '../../../../shared/camera.ts';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { api } from '../../lib/api.ts';
import { cleanCamera } from '../../lib/camera-edit.ts';
import { clock } from '../../lib/format.ts';
import { go } from '../../lib/route.ts';
import { getMedia } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Switch } from '../../ui/kit.tsx';
import { v2 } from '../common/api.ts';
import { clearTask, runTask, TaskStatus, useTask } from '../common/tasks.tsx';
import { aimable, aimAt, layoutOps, middle } from './shorts.ts';

const LIMIT = 180;

export function ShortsDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), total = projectDuration(project), { task, running } = useTask('shorts'), [aim, setAim] = useState(true);
  const targets = project.clips.filter((c) => aimable(c, getMedia(c.mediaId))), tall = project.canvas.height > project.canvas.width;
  useEffect(() => () => { if (!running) clearTask('shorts'); }, [running]);
  // Contoh bingkai tegak dari klip di playhead, langsung dari rekamannya supaya tulisan tidak tampak terpotong.
  const [sample] = useState(() => {
    const c = currentClip();
    if (!c?.is360) return `/api/projects/${encodeURIComponent(project.id)}/frame?t=${player.time.toFixed(2)}&w=480`;
    const v = cameraAt(c.clip.camera, c.source);
    return `/api/media/${encodeURIComponent(c.clip.mediaId)}/frame?${new URLSearchParams({ t: String(c.source), yaw: String(v.yaw), pitch: String(v.pitch), roll: String(v.roll), fov: String(v.fov), lens: String(v.lens), stab: c.clip.stabilization, w: '288', h: '512' })}`;
  });
  const make = async () => {
    player.pause();
    const made = await runTask('shorts', 'Menyalin proyek', async (x) => {
      const ops = layoutOps(project, getMedia);
      if (aim) for (const [i, c] of targets.entries()) {
        x.say(`Mencari orang di klip ${i + 1} dari ${targets.length}`, i / targets.length);
        const { t, view } = middle(c);
        // Tanpa pengenal orang, pandangan asli tetap dipakai.
        const found = await v2.detect(c.mediaId, { t, stabilization: c.stabilization }).then((r) => r.items).catch(() => []);
        const at = aimAt(view, found, project.canvas.width / project.canvas.height);
        if (at) ops.push({ op: 'clip.update', id: c.id, patch: { camera: [{ t: c.camera[0]?.t ?? c.in, ease: 'smooth', ...cleanCamera({ ...view, ...at }) }] } });
      }
      x.say('Menyalin proyek');
      const copy = await api.duplicateProject(project.id);
      await api.ops(copy.project.id, ops);
      return copy.project.id;
    });
    if (!made) return;
    onClose();
    go.project(made);
    toast('Versi Shorts dibuat sebagai proyek baru. Yang asli tidak berubah.', { tone: 'success', ms: 9000, action: { label: 'Kembali ke yang asli', run: () => go.project(project.id) } });
  };
  return (
    <Dialog title="Buat versi Shorts" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" size="big" icon={RectangleVertical} busy={running} disabled={!project.clips.length} onClick={() => void make()}>Buat versi Shorts</Button></>}>
      <div className="shorts">
        <div className="phone"><img src={sample} alt="" /><i /></div>
        <div className="stack" style={{ gap: 14 }}>
          <p>Proyek ini disalin menjadi video tegak 9:16 untuk YouTube Shorts, Reels, dan TikTok. Proyek asli tidak berubah.</p>
          <ul className="plain"><li>Teks dan gambar dinaikkan supaya tidak tertutup tombol.</li><li>Gerakan kamera yang sudah kamu buat tetap dipakai.</li></ul>
          {targets.length > 0 && <Switch label="Arahkan kamera ke orang" hint="Untuk klip 360 yang kameranya diam." checked={aim} onChange={setAim} />}
          {tall && <p className="note">Proyek ini sudah tegak. Salinannya hanya merapikan letak teks.</p>}
          {total > LIMIT && <p className="note">Videomu {clock(total, 0)}. Shorts paling lama 3 menit, jadi potong salinannya setelah dibuat.</p>}
          {task && <TaskStatus of="shorts" onRetry={() => void make()} />}
        </div>
      </div>
    </Dialog>
  );
}
