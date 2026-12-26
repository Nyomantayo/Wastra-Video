import { useEditor } from '../../state/editor.ts';
import { useUi } from '../../state/ui.ts';
import { SAFE } from './snap.ts';

/**
 * Bagian layar tegak yang tertutup judul, keterangan, dan tombol aplikasi. Diambil yang terluas dari TikTok, Reels, dan Shorts,
 * jadi yang ada di dalam kotaknya terbaca di ketiganya.
 */
const COVERED = { top: 0.13, right: 0.14, bottom: 0.24, left: 0.05 };
const p = (v: number) => `${v * 100}%`;

/** Garis bantu area aman; hanya terlihat saat mengedit, tidak ikut di hasil video. */
export function SafeArea() {
  const on = useUi((s) => s.safe), tall = useEditor((s) => s.project!.canvas.height > s.project!.canvas.width * 1.2);
  if (!on) return null;
  return (
    <div className="safe-area" aria-hidden>
      {tall ? <>
        <i className="cover" style={{ left: 0, right: 0, top: 0, height: p(COVERED.top) }} />
        <i className="cover" style={{ left: 0, right: 0, bottom: 0, height: p(COVERED.bottom) }}><span>Judul dan keterangan aplikasi</span></i>
        <i className="cover" style={{ right: 0, top: p(COVERED.top), bottom: p(COVERED.bottom), width: p(COVERED.right) }} />
        <i className="edge" style={{ left: p(COVERED.left), right: p(COVERED.right), top: p(COVERED.top), bottom: p(COVERED.bottom) }}><span>Aman di TikTok, Reels, dan Shorts</span></i>
      </> : <i className="edge" style={{ inset: `${SAFE * 100}%` }}><span>Area aman judul</span></i>}
      <i className="mid v" /><i className="mid h" />
    </div>
  );
}
