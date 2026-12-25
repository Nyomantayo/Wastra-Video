import { ImagePlus } from 'lucide-react';
import { useEffect } from 'react';
import type { TextOverlay } from '../../../shared/project.ts';
import { fontFace } from '../../../shared/fonts.ts';
import { player } from '../engine/player.ts';
import { addImageOverlay, addOverlay } from '../lib/actions.ts';
import { loadFonts } from '../lib/fonts.ts';
import { clock } from '../lib/format.ts';
import { useApp, whenReady } from '../state/app.ts';
import { select, useEditor } from '../state/editor.ts';
import { setUi, toastError } from '../state/ui.ts';
import { pickFiles, uploadAll } from '../state/uploads.ts';
import { Button } from '../ui/kit.tsx';
import { Thumb } from '../ui/Thumb.tsx';

type Look = Partial<Omit<TextOverlay, 'id' | 'type' | 'start'>> & Pick<TextOverlay, 'font'>;
const STYLES: { name: string; sample: string; look: Look }[] = [
  { name: 'Judul besar', sample: 'JUDUL BESAR', look: { font: 'Bebas Neue', size: 0.16, y: 0.5, animIn: 'slide-up' } },
  { name: 'Judul tebal', sample: 'Judul tebal', look: { font: 'Poppins', size: 0.1, y: 0.5 } },
  { name: 'Judul klasik', sample: 'Judul klasik', look: { font: 'Playfair Display', size: 0.1, italic: true, y: 0.5 } },
  { name: 'Keterangan', sample: 'Keterangan', look: { font: 'Inter', size: 0.05, y: 0.86, boxColor: '#101314', boxOpacity: 0.65, shadow: false } },
  { name: 'Label kuning', sample: 'Label kuning', look: { font: 'Poppins', size: 0.055, y: 0.82, color: '#1c1503', boxColor: '#f2b632', boxOpacity: 1, shadow: false, animIn: 'slide-left' } },
  { name: 'Tulisan tangan', sample: 'Tulisan tangan', look: { font: 'Caveat', size: 0.11, y: 0.5 } },
  { name: 'Garis tepi', sample: 'Garis tepi', look: { font: 'Poppins', size: 0.075, y: 0.8, outline: '#101314', shadow: false } },
  { name: 'Mesin ketik', sample: 'Mesin ketik', look: { font: 'Space Mono', size: 0.05, bold: false, y: 0.12 } },
  { name: 'Judul film', sample: 'JUDUL FILM', look: { font: 'Cinzel', size: 0.09, y: 0.5, animIn: 'zoom' } },
  { name: 'Jalan-jalan', sample: 'Jalan-jalan', look: { font: 'Pacifico', bold: false, size: 0.11, y: 0.5 } },
  { name: 'Komik', sample: 'Komik!', look: { font: 'Bangers', bold: false, size: 0.13, y: 0.5, color: '#ffd60a', outline: '#101314', animIn: 'pop' } },
  { name: 'Undangan', sample: 'Undangan', look: { font: 'Great Vibes', bold: false, size: 0.13, y: 0.5 } },
  { name: 'Spidol', sample: 'Spidol', look: { font: 'Permanent Marker', bold: false, size: 0.09, y: 0.5 } },
  { name: 'Game lama', sample: 'GAME LAMA', look: { font: 'Press Start 2P', bold: false, size: 0.055, y: 0.5, animIn: 'pop' } },
];

const SAMPLE_SIZE: Record<string, number> = { 'Bebas Neue': 23, Caveat: 18, 'Playfair Display': 16, 'Space Mono': 12, Inter: 13, Cinzel: 15, Pacifico: 16, Bangers: 21, 'Great Vibes': 21, 'Permanent Marker': 16, 'Press Start 2P': 9 };

export function TextPanel() {
  useEffect(() => { for (const s of STYLES) void loadFonts([s.look.font]); }, []);
  const overlays = useEditor((s) => s.project!.overlays), selected = useEditor((s) => (s.selection?.kind === 'overlay' ? s.selection.id : null));
  const add = (s: (typeof STYLES)[number]) => {
    addOverlay({ type: 'text', text: s.sample, ...s.look });
    setUi((u) => ({ focusText: u.focusText + 1 }));
  };
  const addImage = async () => {
    for (const m of await uploadAll(await pickFiles('.png,.jpg,.jpeg,.webp'))) await whenReady(m.id).then(addImageOverlay).catch(toastError);
  };
  return (
    <div className="panel">
      <div className="panel-head"><h2>Teks</h2></div>
      <div className="panel-body">
        <p className="hint">Pilih gaya. Teks muncul di posisi playhead dan bisa langsung diketik.</p>
        <div className="text-styles">
          {STYLES.map((s) => {
            const o = { bold: true, italic: false, ...s.look } as TextOverlay;
            return (
              <button key={s.name} type="button" onClick={() => add(s)} aria-label={`Tambah teks gaya ${s.name}`}>
                <span style={{ fontFamily: `"${fontFace(o)}"`, color: o.color ?? '#fff', background: o.boxColor ?? undefined, fontSize: SAMPLE_SIZE[s.look.font] ?? 14, WebkitTextStroke: o.outline ? `3px ${o.outline}` : undefined, paintOrder: 'stroke fill' }}>{s.sample}</span>
              </button>
            );
          })}
        </div>
        <Images add={() => void addImage()} />
        {overlays.length > 0 && <>
          <h3 className="sub">Di video ini</h3>
          <ul className="rows">
            {[...overlays].sort((a, b) => a.start - b.start).map((o) => (
              <li key={o.id}><button type="button" className={selected === o.id ? 'on' : ''} onClick={() => { select({ kind: 'overlay', id: o.id }); player.pause(); player.seek(o.start + Math.min(0.5, o.duration / 2)); }}>
                <span className="ellipsis grow">{o.type === 'text' ? o.text : o.type === 'image' ? 'Gambar' : 'Video kecil'}</span><span className="hint num">{clock(o.start)}</span>
              </button></li>
            ))}
          </ul>
        </>}
      </div>
    </div>
  );
}

function Images({ add }: { add: () => void }) {
  const media = useApp((s) => s.media), images = media.filter((m) => m.kind === 'image' && m.status === 'ready');
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3 className="sub">Gambar atau logo</h3>
      {images.length > 0 && <div className="sticker-grid">{images.map((m) => <button key={m.id} type="button" data-tip={`Tempel ${m.name}`} aria-label={`Tempel ${m.name}`} onClick={() => addImageOverlay(m)}><Thumb media={m} /></button>)}</div>}
      <Button block icon={ImagePlus} onClick={add}>Tempel gambar</Button>
    </div>
  );
}
