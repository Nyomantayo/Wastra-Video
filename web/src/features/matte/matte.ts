/** Hapus latar: meminta topeng orang ke server, lalu memasangnya di klip atau video kecil. */
import type { OpInput } from '../../../../shared/ops.ts';
import type { Background, Clip, ClipMatte, Matte, Media, VideoOverlay } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { v2 } from '../common/api.ts';
import { done } from '../common/done.ts';
import { runTask } from '../common/tasks.tsx';

export type Cutter = Matte['model'];
/** Laju terukur pada 1280 piksel, gambar per detik. */
const PACE = { gpu: { orang: 15, teliti: 3 }, cpu: { orang: 6, teliti: 0.2 } };
export const cutSeconds = (span: number, fps: number, model: Cutter, gpu: boolean) => 5 + ((span + 2) * fps) / PACE[gpu ? 'gpu' : 'cpu'][model];
/** Bagian rekaman yang dipakai video kecil. */
export const pipSpan = (o: VideoOverlay, media: Media) => ({ start: o.in, end: Math.min(media.duration, o.in + o.duration * o.speed) });

const fetchMatte = (media: Media, model: Cutter, span: { start: number; end: number }) => async (job: Parameters<Parameters<typeof runTask>[2]>[0]['job']) => (await job(() => v2.matte(media.id, { model, ...span }))).result as { matte: Omit<Matte, 'edge'> };
async function run(target: string, work: (c: { job: Parameters<ReturnType<typeof fetchMatte>>[0]; guard: () => void }) => Promise<OpInput[]>, said: string) {
  player.pause();
  await runTask('matte', 'Memisahkan dari latar', async ({ job, guard }) => {
    const ops = await work({ job, guard });
    guard();
    // Klipnya bisa saja sudah dihapus selama menunggu.
    const { clips, overlays } = useEditor.getState().project!;
    if ([...clips, ...overlays].some((x) => x.id === target) && commit(ops)) done(said);
  });
}
/** `background` null = latar aslinya tetap tampil; dipakai supaya teks bisa berada di belakang orangnya. */
export const cutClip = (clip: Clip, media: Media, model: Cutter, background: Background | null) => run(clip.id, async ({ job }) => {
  const { matte } = await fetchMatte(media, model, { start: clip.in, end: clip.out })(job), now = useEditor.getState().project!.clips.find((c) => c.id === clip.id)?.matte;
  return [{ op: 'clip.update', id: clip.id, patch: { matte: { edge: now?.edge ?? 0.15, ...matte, background } satisfies ClipMatte } }];
}, background ? 'Latarnya sudah diganti.' : 'Orangnya sudah dipisahkan dari latar.');
export const cutPip = (o: VideoOverlay, media: Media, model: Cutter) => run(o.id, async ({ job }) => {
  const { matte } = await fetchMatte(media, model, pipSpan(o, media))(job);
  return [{ op: 'overlay.update', id: o.id, patch: { matte: { edge: o.matte?.edge ?? 0.15, ...matte } } } as OpInput];
}, 'Latar video kecil sudah hilang.');
