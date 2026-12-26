/** Pemberitahuan "selesai" dengan tombol Urungkan yang tidak pernah mengurungkan hal lain. */
import { undo, useEditor } from '../../state/editor.ts';
import { setUi, toast, type Toast } from '../../state/ui.ts';

/** Isi proyek tanpa hal yang berbeda antara browser dan server (id acak, nomor versi). */
const print = () => JSON.stringify(useEditor.getState().project, (k, v) => (k === 'id' || k === 'rev' || k === 'updatedAt' ? undefined : v));

export const done = (text: string, ms = 8000) => undoable(text, { tone: 'success', key: 'done', ms });
export function undoable(text: string, { key, ms, tone = 'info' }: { key: string; ms: number; tone?: Toast['tone'] }) {
  const before = print();
  toast(text, { tone, key, ms, action: { label: 'Urungkan', run: () => {
    if (print() === before) undo();
    else toast('Proyek sudah berubah lagi setelah itu. Tekan Ctrl Z beberapa kali untuk mundur satu per satu.', { ms: 7000 });
  } } });
  // Begitu proyek berubah lagi, tombol Urungkan di pemberitahuan ini sudah tidak berlaku.
  const off = useEditor.subscribe((s, p) => {
    if (s.project?.rev === p.project?.rev || print() === before) return;
    off();
    setUi((u) => ({ toasts: u.toasts.filter((t) => t.key !== key || t.text !== text) }));
  });
  setTimeout(off, ms);
}
