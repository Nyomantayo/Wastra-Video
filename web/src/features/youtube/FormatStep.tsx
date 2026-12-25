import { projectDuration } from '../../../../shared/timeline.ts';
import { bytes } from '../../lib/format.ts';
import { useApp } from '../../state/app.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { Options } from '../../ui/kit.tsx';
import { best360, canDouble, has360, useDraft, type Kind, type Width360 } from './draft.ts';

/** bit per piksel ekspor kualitas tinggi, untuk perkiraan ukuran file */
const BPP = 0.24;

/** Pilihan yang berlaku. Jenis video adalah tujuan proyek (project.output); kualitas memakai saran terbaik sampai pengguna memilih. */
export function useFormat() {
  const p = useEditor((s) => s.project!), [d] = useDraft(), can360 = has360(p), kind: Kind = can360 && p.output === '360' ? '360' : 'flat', top = best360(p);
  const width: Width360 = d.width ?? top, scale: 1 | 2 = canDouble(p) ? d.scale ?? 2 : 1, { fps, width: cw, height: ch } = p.canvas, seconds = projectDuration(p);
  const sizeOf = (w: number, h: number) => (w * h * BPP * fps * seconds) / 8, [w, h] = kind === '360' ? [width, width / 2] : [cw * scale, ch * scale];
  return { p, kind, can360, top, width, scale, w, h, seconds, sizeOf, size: sizeOf(w, h) };
}

export function FormatStep() {
  const f = useFormat(), [, set] = useDraft(), free = useApp((s) => s.health?.disk.freeBytes), { width: cw, height: ch } = f.p.canvas, about = (w: number, h: number) => `kira-kira ${bytes(f.sizeOf(w, h))}`;
  const pick = (value: Width360, label: string, note: string) => ({ value: String(value), label: `${label}${value === f.top ? ' (disarankan)' : ''}`, hint: `${note} ${value}×${value / 2}, ${about(value, value / 2)}.` });
  return (
    <div className="export-grid">
      <div className="stack">
        <h3>Mau diunggah sebagai apa?</h3>
        <Options<Kind> label="Jenis video" value={f.kind} onChange={(output) => { if (output !== f.p.output) commit([{ op: 'project.update', output }]); }} options={[
          { value: '360', label: 'Video 360', hint: f.can360 ? 'Penonton bisa memutar pandangan sendiri. Arah kamera di awal tiap klip menjadi arah depannya, gerakan kamera sesudahnya tidak dipakai.' : 'Butuh minimal satu rekaman 360 di timeline.', disabled: !f.can360 },
          { value: 'flat', label: 'Video biasa', hint: 'Penonton melihat persis seperti di preview, termasuk gerakan kameramu.' },
        ]} />
        {f.kind === 'flat' && ch > cw && <p className="note">Layar proyekmu tegak. Kalau panjangnya tidak lebih dari 3 menit, YouTube memasukkannya ke Shorts.</p>}
      </div>
      <div className="stack">
        <h3>Kualitas gambar</h3>
        {f.kind === '360' ? <>
          <Options label="Kualitas" value={String(f.width)} onChange={(v) => set({ width: Number(v) as Width360 })} options={[pick(7680, '8K', 'Paling tajam, paling lama diekspor.'), pick(5760, '5.7K', 'Cukup tajam, lebih cepat.'), pick(3840, '4K', 'Cepat, tapi terlihat agak buram di YouTube.')]} />
          <p className="hint">Kenapa yang tertinggi? Penonton hanya melihat sebagian kecil dari gambar 360, jadi 4K yang dibagi ke sekeliling terlihat jauh lebih buram daripada 4K biasa.</p>
          {f.width > f.top && <p className="hint">Rekamanmu tidak setajam itu, jadi pilihan ini hanya membuat file lebih besar.</p>}
        </> : canDouble(f.p) ? <>
          <Options label="Kualitas" value={String(f.scale)} onChange={(v) => set({ scale: Number(v) as 1 | 2 })} options={[
            { value: '2', label: '4K (disarankan)', hint: `${cw * 2}×${ch * 2}, ${about(cw * 2, ch * 2)}.` },
            { value: '1', label: 'Full HD', hint: `${cw}×${ch}, ${about(cw, ch)}. Lebih cepat diekspor dan diunggah.` },
          ]} />
          <p className="hint">YouTube memberi mutu lebih baik untuk video 4K, dan itu terlihat walau ditonton di layar Full HD.</p>
        </> : <p>Diekspor sesuai ukuran proyek, {cw}×{ch}, {about(cw, ch)}.</p>}
        {free !== undefined && f.size * 2 > free - 5e9 && <p className="note warn">Ruang disk tinggal {bytes(free)}. Pilih kualitas lebih kecil atau kosongkan disk dulu.</p>}
      </div>
    </div>
  );
}
