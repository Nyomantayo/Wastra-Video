/** Putar mundur dan gerak lambat halus: meminta media turunan, lalu memindahkan klip ke sana. */
import { slowFactor } from '../../../../shared/derive.ts';
import type { Clip, Derived, Media } from '../../../../shared/project.ts';
import { heardRange } from '../../../../shared/sound.ts';
import { player } from '../../engine/player.ts';
import { getMedia, putMedia } from '../../state/app.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { v2 } from '../common/api.ts';
import { done } from '../common/done.ts';
import { mediaReady } from '../common/media.ts';
import { runTask } from '../common/tasks.tsx';

export const needsSmooth = (clip: Clip, media: Media) => slowFactor(clip, media.fps, useEditor.getState().project?.canvas.fps ?? 30);
/** Perkiraan lama pembuatan, dari pengukuran gambar Full HD di komputer dengan kartu grafis. */
export function smoothSeconds(clip: Clip, media: Media, factor: number, ai: boolean): number {
  const frames = (clip.out - clip.in + 1) * media.fps, big = (media.width * media.height) / 2.07e6;
  return 5 + frames * factor * big * (ai ? 0.09 : 0.11);
}
export const about = (s: number) => (s < 50 ? `${Math.max(10, Math.round(s / 10) * 10)} detik` : `${Math.max(1, Math.round(s / 60))} menit`);

export async function switchTo(kind: Derived['kind'], clip: Clip, media: Media, o: { factor?: number; sound?: boolean } = {}) {
  player.pause();
  await runTask('motion', kind === 'reverse' ? 'Memutar mundur' : 'Membuat gambar antara', async ({ job, say, guard }) => {
    const end = await job(() => v2.derive(media.id, { kind, ...(kind === 'smooth' ? heardRange(useEditor.getState().project!.clips, clip.id, getMedia) : { start: clip.in, end: clip.out }), ...o })), id = (end.result as { mediaId: string }).mediaId;
    say('Menyiapkan preview');
    let made = getMedia(id);
    if (made?.status !== 'ready') { made = await v2.media(id); putMedia(made); made = await mediaReady(made); }
    guard();
    if (!commit([{ op: 'clip.source', id: clip.id, mediaId: id }])) return;
    done(kind === 'reverse' ? 'Klip ini sekarang diputar mundur.' : 'Gerak lambatnya sekarang mulus.');
  });
}
export function switchBack(clip: Clip, from: string) {
  player.pause();
  if (commit([{ op: 'clip.source', id: clip.id, mediaId: from }])) done('Klip kembali memakai rekaman aslinya.');
}
