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

export async function exportSrt() {
  const project = useEditor.getState().project;
  if (!project) return;
  try {
    const url = URL.createObjectURL(new Blob([await v2.exportSrt(project.id)], { type: 'application/x-subrip' })), a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.replace(/[<>:"/\\|?*]/g, '_')}.srt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { toastError(e); }
}

export function clearCaptions() {
  if (commit([{ op: 'captions.set', items: [] }])) done('Semua teks dihapus');
}
export const jumpTo = (t: number) => { player.pause(); player.seek(t); };
