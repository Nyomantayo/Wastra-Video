/** Alat satu klik: sensor wajah dan perbaikan warna, untuk satu klip atau seluruh proyek. */
import type { OpInput } from '../../../../shared/ops.ts';
import { MAX_CENSOR, type Censor, type Clip } from '../../../../shared/project.ts';
import { cameraAt } from '../../../../shared/camera.ts';
import { newId } from '../../../../shared/ops.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { getMedia } from '../../state/app.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { done } from '../common/done.ts';
import { toast } from '../../state/ui.ts';
import { v2, type AutoCensorResult } from '../common/api.ts';
import { runTask } from '../common/tasks.tsx';

export type Scope = 'clip' | 'all';
const isVideo = (c: Clip) => { const m = getMedia(c.mediaId); return !!m && m.status === 'ready' && m.kind !== 'audio'; };
function targets(scope: Scope): Clip[] {
  if (scope === 'all') return (useEditor.getState().project?.clips ?? []).filter(isVideo);
  const c = currentClip();
  return c && isVideo(c.clip) ? [c.clip] : [];
}
/** Klip bisa sudah berubah selama server bekerja: pasang hanya ke klip yang masih ada. */
const alive = (id: string) => useEditor.getState().project?.clips.find((c) => c.id === id);
const AUTO = 'auto_';

export async function censorFaces(scope: Scope) {
  const list = targets(scope);
  if (!list.length) { toast('Letakkan playhead di atas klip video dulu.'); return; }
  let left = 0;
  const found = await runTask('censor', 'Mencari wajah', async (x) => {
    const all = new Map<string, Censor[]>();
    for (const [i, c] of list.entries()) {
      const job = await x.job(() => v2.autoCensor(c.mediaId, { from: c.in, to: c.out, stabilization: c.stabilization }), { from: i / list.length, span: 1 / list.length, message: list.length > 1 ? `Mencari wajah di klip ${i + 1} dari ${list.length}` : 'Mencari wajah' });
      all.set(c.id, (job.result as AutoCensorResult).censors);
    }
    const ops: OpInput[] = [];
    let n = 0;
    for (const [id, censors] of all) {
      const c = alive(id);
      if (!c || !censors.length) continue;
      // Menjalankan ulang mengganti hasil otomatis yang lama, sensor buatan sendiri dibiarkan.
      const own = c.censors.filter((s) => !s.id.startsWith(AUTO)), room = MAX_CENSOR - own.length, use = censors.slice(0, room);
      left += censors.length - use.length;
      n += use.length;
      ops.push({ op: 'clip.update', id, patch: { censors: [...own, ...use.map((s) => ({ ...s, id: newId('auto') }))] } });
    }
    if (ops.length) commit(ops);
    return n;
  });
  if (found === null) return;
  if (!found) toast('Tidak ada wajah yang ditemukan. Untuk menutup sesuatu secara manual, pakai "Ikuti objek".', { ms: 8000 });
  else done(`${found} wajah ditutup.${left ? ` ${left} lagi tidak muat, satu klip hanya bisa ${MAX_CENSOR} sensor.` : ''} Putar sampai habis untuk memeriksa. Wajah yang boleh terlihat, misalnya wajahmu sendiri, bisa dihapus sensornya di panel kanan.`, 12000);
  if (found && list.length === 1) select({ kind: 'clip', id: list[0]!.id });
}

export async function fixColors(scope: Scope) {
  const list = targets(scope), cur = currentClip();
  if (!list.length) { toast('Letakkan playhead di atas klip video dulu.'); return; }
  player.pause();
  const n = await runTask('grade', 'Menilai warna', async (x) => {
    const ops: OpInput[] = [];
    for (const [i, c] of list.entries()) {
      x.say(list.length > 1 ? `Menilai warna klip ${i + 1} dari ${list.length}` : 'Menilai warna', list.length > 1 ? i / list.length : null);
      const t = cur?.clip.id === c.id ? cur.source : (c.in + c.out) / 2, v = cameraAt(c.camera, t);
      const { grade, color } = await v2.autoGrade(c.mediaId, { t, yaw: v.yaw, pitch: v.pitch, fov: v.fov });
      ops.push({ op: 'clip.update', id: c.id, patch: { grade, color } });
    }
    x.guard();
    const ready = ops.filter((o) => alive((o as { id: string }).id));
    return commit(ready) ? ready.length : 0;
  });
  if (n) done(n > 1 ? `Warna ${n} klip diperbaiki` : 'Warna klip diperbaiki', 8000);
}
