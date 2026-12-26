import { guessLanguage, LANG_NAME, type Lang } from '../../../../shared/language.ts';
import { player } from '../../engine/player.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { done } from '../common/done.ts';
import { toast, toastError } from '../../state/ui.ts';
import { pickFiles } from '../../state/uploads.ts';
import { v2 } from '../common/api.ts';
import { runTask } from '../common/tasks.tsx';

export type Language = 'id' | 'en' | 'auto';
export type Source = 'all' | 'voice' | 'clips';

export async function makeCaptions(language: Language, source: Source) {
  const project = useEditor.getState().project;
  if (!project) return;
  const count = await runTask('captions', 'Mendengarkan suara', async (c) => {
    const job = await c.job(() => v2.autoCaptions(project.id, { language, source }));
    return (job.result as { count?: number } | undefined)?.count ?? useEditor.getState().project!.captions.items.length;
  });
  if (count === null) return;
  if (!count) toast('Tidak ada ucapan yang dikenali. Coba pilih bahasa atau sumber suara lain.', { ms: 8000 });
  else done(`${count} teks dibuat. Baca sekali lagi, nama orang dan tempat sering perlu dibetulkan.`, 9000);
}

export async function importSrt() {
  const project = useEditor.getState().project, [file] = await pickFiles('.srt', false);
  if (!project || !file) return;
  try {
    const raw = await file.arrayBuffer();
    let srt: string;
    try { srt = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { srt = new TextDecoder('windows-1252').decode(raw); }
    const s = await v2.importSrt(project.id, srt);
    done(`${s.project.captions.items.length} teks dimasukkan dari ${file.name}`);
  } catch (e) { toastError(e); }
}

export type CaptionFile = 'srt' | 'vtt';
export async function exportCaptions(kind: CaptionFile, text: 'main' | 'second' | 'both' = 'main') {
  const project = useEditor.getState().project;
  if (!project) return;
  try {
    const own = guessLanguage(project.captions.items.map((c) => c.text).join(' ')), { second } = project.captions, tail = text === 'both' ? '.dua-bahasa' : second ? `.${text === 'main' ? own : second}` : '';
    const url = URL.createObjectURL(new Blob([await v2.exportCaptions(project.id, kind, text)], { type: kind === 'srt' ? 'application/x-subrip' : 'text/vtt' })), a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.replace(/[<>:"/\\|?*]/g, '_')}${tail}.${kind}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { toastError(e); }
}

export async function translateCaptions(to: Lang, all: boolean) {
  const project = useEditor.getState().project;
  if (!project) return;
  const count = await runTask('translate', 'Menerjemahkan teks', async (c) => ((await c.job(() => v2.translateCaptions(project.id, { to, all }))).result as { count?: number } | undefined)?.count ?? 0);
  if (count) done(`${count} teks diterjemahkan ke bahasa ${LANG_NAME[to]}. Pilih yang tampil di video, atau simpan sebagai file subtitle.`, 9000);
}

export function clearCaptions() {
  if (commit([{ op: 'captions.set', items: [] }])) done('Semua teks dihapus');
}
export const jumpTo = (t: number) => { player.pause(); player.seek(t); };
