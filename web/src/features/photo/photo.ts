/** Simpan pandangan sebagai foto, dan bekukan frame di playhead. */
import { cameraAt } from '../../../../shared/camera.ts';
import { newId, type OpInput } from '../../../../shared/ops.ts';
import type { Clip } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { cleanCamera } from '../../lib/camera-edit.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { done } from '../common/done.ts';
import { toast, toastError } from '../../state/ui.ts';
import { v2 } from '../common/api.ts';
import { mediaReady } from '../common/media.ts';
import { runTask } from '../common/tasks.tsx';

export const FREEZE_SECONDS = 2;
let busy = false;

/** Menghentikan gambar di playhead selama beberapa detik, lalu video berlanjut dari titik yang sama. */
export async function freezeFrame(seconds = FREEZE_SECONDS) {
  const c = currentClip(), projectId = useEditor.getState().project?.id;
  if (!c?.media || busy) return;
  if (c.media.kind === 'image') { toast('Ini sudah berupa gambar diam. Tarik ujungnya di timeline untuk memperpanjang.'); return; }
  player.pause();
  busy = true;
  const at = player.time, { source } = c, view = cleanCamera(cameraAt(c.clip.camera, source));
  toast('Membekukan gambar di sini', { key: 'done', ms: 60000 });
  try {
    const media = await mediaReady(await v2.freeze(c.media.id, { t: source, stabilization: c.clip.stabilization, ...(!c.is360 && { steady: c.clip.steady, optics: c.clip.optics }) }));
    const p = useEditor.getState().project, now = p?.id === projectId ? player.layout.find((x) => x.clip.id === c.clip.id) : undefined;
    if (!p || !now) return;
    const id = newId('clip'), cutAt = Math.min(now.end, now.start + (at - c.placed.start)), before = cutAt - now.start > 0.06, after = now.end - cutAt > 0.06;
    const { grade, color, fx, fit, scale, x, y, radius } = now.clip;
    const still: Partial<Clip> & Pick<Clip, 'mediaId' | 'in' | 'out'> = {
      id, mediaId: media.id, in: 0, out: seconds, name: 'Gambar beku', grade, color, fx, fit, scale, x, y, radius, stabilization: 'off',
      // Goyangan dan lensa video biasa sudah dibetulkan di gambarnya; zoom dan gesernya diteruskan supaya gambar tidak melompat.
      camera: c.is360 || c.clip.camera.length ? [{ ...view, t: 0, ease: 'smooth' }] : [],
    };
    const ops: OpInput[] = [];
    if (before && after) ops.push({ op: 'clip.split', id: c.clip.id, at: cutAt });
    ops.push({ op: 'clip.add', index: now.index + (before ? 1 : 0), clip: still });
    if (!commit(ops)) return;
    select({ kind: 'clip', id });
    player.seek(cutAt + 0.05);
    done(`Gambar dibekukan ${seconds} detik. Tarik ujungnya di timeline untuk mengubah lamanya.`, 8000);
  } catch (e) {
    toastError(e);
    toast('Gambar tidak jadi dibekukan', { key: 'done', ms: 100 });
  } finally { busy = false; }
}

export type Shape = 'screen' | 'wide' | 'tall' | 'square' | '360';
export function photoSize(shape: Shape, canvas: { width: number; height: number }, is360: boolean, media: { width: number; height: number }): { w: number; h: number } {
  const even = (v: number) => Math.round(v / 2) * 2;
  if (shape === '360') return { w: 7680, h: 3840 };
  const ratio = shape === 'wide' ? 16 / 9 : shape === 'tall' ? 9 / 16 : shape === 'square' ? 1 : canvas.width / canvas.height;
  const long = is360 ? 3840 : Math.max(media.width, media.height, 1280);
  return ratio >= 1 ? { w: even(long), h: even(long / ratio) } : { w: even(long * ratio), h: even(long) };
}
export async function savePhoto(shape: Shape) {
  const c = currentClip(), p = useEditor.getState().project;
  if (!c?.media || !p) return null;
  player.pause();
  const v = cleanCamera(cameraAt(c.clip.camera, c.source)), size = photoSize(shape, p.canvas, c.is360, c.media);
  return runTask('photo', 'Menyimpan foto', () => v2.photo(c.media!.id, { t: c.source, yaw: v.yaw, pitch: v.pitch, roll: v.roll, fov: v.fov, lens: v.lens, stab: c.clip.stabilization, ...size, ...(shape === '360' && { projection: 'equirect' as const }) }));
}
