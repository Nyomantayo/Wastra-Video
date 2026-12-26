import { useEffect, useRef } from 'react';
import { CAPTION_STYLES, type Captions } from '../../../../shared/project.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import { drawCaption, type TextContext } from '../../../../shared/text.ts';
import { loadFonts } from '../../lib/fonts.ts';
import { useApp } from '../../state/app.ts';
import { commit, setDraft, useEditor } from '../../state/editor.ts';
import { ColorField, Segmented, Slider, Switch } from '../../ui/kit.tsx';
import { FontPicker } from '../../ui/FontPicker.tsx';
import { Thumb } from '../../ui/Thumb.tsx';

const LABELS: Record<Captions['style'], { name: string; note: string }> = {
  klasik: { name: 'Klasik', note: 'Aman untuk semua video' },
  kotak: { name: 'Kotak', note: 'Paling mudah dibaca' },
  tebal: { name: 'Tebal', note: 'Huruf besar, cocok untuk Shorts' },
  sorot: { name: 'Sorot kata', note: 'Kata yang diucapkan menyala' },
  minimal: { name: 'Minimal', note: 'Kecil dan tenang' },
  membesar: { name: 'Membesar', note: 'Kata yang diucapkan membesar' },
  warna: { name: 'Warna', note: 'Kata yang diucapkan berganti warna' },
  karaoke: { name: 'Karaoke', note: 'Warna menyapu mengikuti ucapan' },
  muncul: { name: 'Muncul', note: 'Kata keluar satu per satu' },
  neon: { name: 'Neon', note: 'Huruf bercahaya' },
  garis: { name: 'Garis', note: 'Garis berpindah ke kata yang diucapkan' },
};

/** Gaya yang tidak memakai warna sorotan. */
const NO_ACCENT: Captions['style'][] = ['klasik', 'kotak', 'tebal', 'minimal', 'muncul'];

export function StylePicker() {
  const captions = useEditor((s) => s.project!.captions), cover = useEditor((s) => s.project!.clips[0]?.mediaId), media = useApp((s) => s.media.find((m) => m.id === cover));
  const set = (patch: Partial<Omit<Captions, 'items'>>, final = true) => {
    const ops: OpInput[] = [{ op: 'captions.update', patch }];
    if (final) commit(ops); else setDraft(ops);
  };
  const spot = captions.y < 0.3 ? 'top' : captions.y > 0.7 ? 'bottom' : 'middle';
  return (
    <>
      <div className="caption-styles" role="radiogroup" aria-label="Gaya teks">
        {CAPTION_STYLES.map((style) => (
          <button key={style} type="button" role="radio" aria-checked={captions.style === style} onClick={() => set({ style })}>
            <span className="look">{media && <Thumb media={media} />}<Sample captions={captions} style={style} /></span>
            <b>{LABELS[style].name}</b><span className="hint">{LABELS[style].note}</span>
          </button>
        ))}
      </div>
      <div className="stack" style={{ gap: 7 }}><span className="label">Huruf</span><FontPicker value={captions.font} none="Ikut gaya" onChange={(font) => set({ font })} /></div>
      <Slider label="Ukuran" value={captions.size} min={0.025} max={0.12} step={0.001} origin={0.05} mul={100} digits={1} onChange={(size, f) => set({ size }, f)} />
      <div className="stack" style={{ gap: 7 }}>
        <span className="label">Posisi</span>
        <Segmented label="Posisi teks" value={spot} options={[{ value: 'top', label: 'Atas' }, { value: 'middle', label: 'Tengah' }, { value: 'bottom', label: 'Bawah' }]} onChange={(v) => set({ y: v === 'top' ? 0.14 : v === 'middle' ? 0.5 : 0.86 })} />
        <Slider label="Geser naik turun" value={1 - captions.y} min={0.05} max={0.95} step={0.005} mul={100} unit="%" onChange={(v, f) => set({ y: Math.round((1 - v) * 1000) / 1000 }, f)} />
      </div>
      <ColorField label="Warna tulisan" value={captions.color} onChange={(color, f) => set({ color }, f)} />
      {!NO_ACCENT.includes(captions.style) && <ColorField label="Warna sorotan" value={captions.accent} swatches={['#ffd60a', '#f2b632', '#5ad1ff', '#7be495', '#ff8fa3', '#ffffff']} onChange={(accent, f) => set({ accent }, f)} />}
      <Switch label="Tampilkan di video" hint="Matikan bila teks cukup diunggah sebagai file subtitle." checked={captions.visible} onChange={(visible) => set({ visible })} />
    </>
  );
}

const W = 280, H = 104;
/** Contoh digambar dengan fungsi yang sama seperti hasil ekspor. */
function Sample({ captions, style }: { captions: Captions; style: Captions['style'] }) {
  const ref = useRef<HTMLCanvasElement>(null), { color, accent, font } = captions;
  useEffect(() => {
    let alive = true;
    void loadFonts(['Inter', 'Poppins', ...(style === 'neon' ? ['Fredoka'] : []), ...(font ? [font] : [])]).then(() => {
      const ctx = ref.current?.getContext('2d');
      if (!alive || !ctx) return;
      ctx.clearRect(0, 0, W, H);
      drawCaption(ctx as unknown as TextContext, { ...captions, style, size: style === 'tebal' ? 0.22 : style === 'sorot' ? 0.235 : 0.28, y: 0.5 }, 'Halo semuanya', 1, W, H, { t: 0.7, times: [0, 0.4], end: 1 });
    });
    return () => { alive = false; };
  }, [style, color, accent, font]);
  return <canvas ref={ref} width={W} height={H} />;
}
