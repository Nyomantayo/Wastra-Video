import { AlignCenter, AlignLeft, AlignRight, Bold, CaseUpper, Italic, Underline } from 'lucide-react';
import type { TextOverlay } from '../../../../shared/project.ts';
import { poseNow, putPose } from '../../lib/overlay-keys.ts';
import { useUi } from '../../state/ui.ts';
import { FontPicker } from '../../ui/FontPicker.tsx';
import { ColorField, IconButton, Section, Segmented, Slider, Switch, TextField } from '../../ui/kit.tsx';
import { RouteSection, RouteTokens } from '../rute/RouteInspector.tsx';
import type { SetOverlay } from './fields.ts';

const NONE: string[] = [];
const SHADOW = { color: '#000000', opacity: 0.6, blur: 0.15, distance: 0.08, angle: 135 };
const number = (v: string, fallback: number) => { const n = Number(v.replace(/\./g, '').replace(',', '.')); return v.trim() && Number.isFinite(n) ? Math.min(1e9, Math.max(-1e9, n)) : fallback; };
const show = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 4 });

/** Semua gaya teks. Yang sering dipakai terbuka, sisanya di bagian yang tertutup. */
export function TextFields({ o, set }: { o: TextOverlay; set: SetOverlay }) {
  const focusKey = useUi((s) => s.focusText), g = o.gradient, w = o.glow, sh = o.shadowStyle, a = o.accent, c = o.count;
  return (
    <>
      <div style={{ padding: '0 12px 14px' }}>
        <TextField label="Isi teks" multiline rows={3} max={2000} focusKey={focusKey} value={o.text} onDraft={(text) => { if (text.trim()) set({ text }, false); }} onCommit={(text) => { if (text.trim()) set({ text }); }} />
        {(a || c) && <p className="hint" style={{ marginTop: 6 }}>{a ? 'Apit kata dengan *bintang* untuk menyorotnya. ' : ''}{c ? 'Tulis {n} di tempat angkanya.' : ''}</p>}
        {o.route && <RouteTokens o={o} set={set} />}
      </div>
      {o.route && <RouteSection o={o} set={set} />}
      <Section title="Huruf">
        <FontPicker value={o.font} onChange={(font) => { if (font) set({ font }); }} />
        <Segmented label="Perataan" value={o.align} onChange={(align) => set({ align })} options={[{ value: 'left', icon: AlignLeft, tip: 'Rata kiri' }, { value: 'center', icon: AlignCenter, tip: 'Rata tengah' }, { value: 'right', icon: AlignRight, tip: 'Rata kanan' }]} />
        <div className="row">
          <IconButton icon={Bold} tip="Tebal" on={o.bold} onClick={() => set({ bold: !o.bold })} />
          <IconButton icon={Italic} tip="Miring" on={o.italic} onClick={() => set({ italic: !o.italic })} />
          <IconButton icon={Underline} tip="Garis bawah" on={o.underline} onClick={() => set({ underline: !o.underline })} />
          <IconButton icon={CaseUpper} tip="Huruf besar semua" on={o.uppercase} onClick={() => set({ uppercase: !o.uppercase })} />
        </div>
        <Slider label="Ukuran" value={o.size} min={0.015} max={0.35} step={0.001} mul={100} digits={1} onChange={(size, f) => set({ size }, f)} />
        <ColorField label="Warna teks" value={o.color} onChange={(color, f) => set({ color }, f)} />
        <Switch label="Gradasi warna" checked={g !== null} onChange={(v) => set({ gradient: v ? { to: '#ff7a45', angle: 180 } : null })} />
        {g && <><ColorField label="Warna kedua" value={g.to} swatches={NONE} onChange={(to, f) => set({ gradient: { ...g, to } }, f)} /><Slider label="Arah gradasi" value={g.angle} min={0} max={360} step={5} unit="°" onChange={(angle, f) => set({ gradient: { ...g, angle } }, f)} /></>}
      </Section>
      <Section title="Supaya mudah dibaca">
        <Switch label="Bayangan" checked={o.shadow} onChange={(shadow) => set({ shadow })} />
        <Switch label="Garis tepi huruf" checked={o.outline !== null} onChange={(v) => set({ outline: v ? '#101314' : null })} />
        {o.outline !== null && <><ColorField label="Warna garis" value={o.outline} onChange={(outline, f) => set({ outline }, f)} /><Slider label="Tebal garis" value={o.outlineWidth} min={0.02} max={0.5} step={0.01} mul={100} origin={0.14} onChange={(outlineWidth, f) => set({ outlineWidth }, f)} /></>}
        <Switch label="Kotak di belakang teks" checked={o.boxColor !== null} onChange={(v) => set({ boxColor: v ? '#101314' : null })} />
        {o.boxColor !== null && <>
          <ColorField label="Warna kotak" value={o.boxColor} onChange={(boxColor, f) => set({ boxColor }, f)} />
          <Slider label="Kepekatan kotak" value={o.boxOpacity} min={0} max={1} mul={100} unit="%" onChange={(boxOpacity, f) => set({ boxOpacity }, f)} />
          <Slider label="Sudut kotak" value={o.boxRadius} min={0} max={1} mul={100} origin={0.22} onChange={(boxRadius, f) => set({ boxRadius }, f)} />
          <Slider label="Ruang kiri kanan" value={o.boxPadX} min={0} max={2} mul={100} origin={0.45} onChange={(boxPadX, f) => set({ boxPadX }, f)} />
          <Slider label="Ruang atas bawah" value={o.boxPadY} min={0} max={1.5} mul={100} origin={0.25} onChange={(boxPadY, f) => set({ boxPadY }, f)} />
          {o.text.length > 12 && <Switch label="Kotak mengikuti tiap baris" checked={o.boxLines} onChange={(boxLines) => set({ boxLines })} />}
        </>}
        <Slider label="Kejelasan" value={poseNow(o).opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => putPose(o, { opacity }, f)} />
      </Section>
      <Section title="Cahaya dan bayangan" open={false} aside={w ? 'bercahaya' : undefined}>
        <Switch label="Cahaya di sekeliling huruf" checked={w !== null} onChange={(v) => set({ glow: v ? { color: o.color === '#ffffff' ? '#ff2fa0' : o.color, size: 0.45, strength: 0.9 } : null })} />
        {w && <><ColorField label="Warna cahaya" value={w.color} onChange={(color, f) => set({ glow: { ...w, color } }, f)} /><Slider label="Lebar cahaya" value={w.size} min={0.02} max={1.5} mul={100} onChange={(size, f) => set({ glow: { ...w, size } }, f)} /><Slider label="Terang cahaya" value={w.strength} min={0} max={1} mul={100} unit="%" onChange={(strength, f) => set({ glow: { ...w, strength } }, f)} /></>}
        <Switch label="Atur bayangan sendiri" checked={o.shadow && sh !== null} onChange={(v) => set({ shadowStyle: v ? SHADOW : null, ...(v && { shadow: true }) })} />
        {o.shadow && sh && <>
          <ColorField label="Warna bayangan" value={sh.color} swatches={NONE} onChange={(color, f) => set({ shadowStyle: { ...sh, color } }, f)} />
          <Slider label="Kepekatan" value={sh.opacity} min={0} max={1} mul={100} unit="%" onChange={(opacity, f) => set({ shadowStyle: { ...sh, opacity } }, f)} />
          <Slider label="Jarak" value={sh.distance} min={0} max={0.5} step={0.005} mul={100} onChange={(distance, f) => set({ shadowStyle: { ...sh, distance } }, f)} />
          <Slider label="Keburaman" value={sh.blur} min={0} max={1} mul={100} onChange={(blur, f) => set({ shadowStyle: { ...sh, blur } }, f)} />
          <Slider label="Arah jatuh" value={sh.angle} min={0} max={360} step={5} unit="°" onChange={(angle, f) => set({ shadowStyle: { ...sh, angle } }, f)} />
        </>}
      </Section>
      <Section title="Kata yang disorot" open={false} aside={a ? 'aktif' : undefined}>
        <Switch label="Sorot kata di antara *bintang*" checked={a !== null} onChange={(v) => {
          // Belum ada kata yang ditandai: kata terpanjang ditandai lebih dulu supaya hasilnya langsung terlihat.
          const longest = [...o.text.matchAll(/[\p{L}\p{N}]+/gu)].sort((x, y) => y[0].length - x[0].length)[0];
          set({ accent: v ? { color: '#101314', box: '#ffe14d', bold: true, font: null } : null, ...(v && longest && !o.text.includes('*') && { text: `${o.text.slice(0, longest.index)}*${longest[0]}*${o.text.slice(longest.index + longest[0].length)}` }), ...(!v && { text: o.text.replace(/\*([^*\n]+)\*/g, '$1') }) });
        }} />
        {a && <>
          <ColorField label="Warna kata" value={a.color ?? o.color} onChange={(color, f) => set({ accent: { ...a, color } }, f)} />
          <Switch label="Kotak di belakang kata" checked={a.box !== null} onChange={(v) => set({ accent: { ...a, box: v ? '#ffe14d' : null } })} />
          {a.box !== null && <ColorField label="Warna kotak kata" value={a.box} onChange={(box, f) => set({ accent: { ...a, box } }, f)} />}
          <Switch label="Kata ditebalkan" checked={a.bold} onChange={(bold) => set({ accent: { ...a, bold } })} />
        </>}
      </Section>
      <Section title="Jarak dan lengkung" open={false}>
        <Slider label="Jarak antarhuruf" value={o.spacing} min={-0.1} max={1} step={0.005} mul={100} origin={0} onChange={(spacing, f) => set({ spacing }, f)} />
        <Slider label="Jarak antarbaris" value={o.lineHeight} min={0.7} max={2.5} step={0.01} mul={100} unit="%" origin={1.22} onChange={(lineHeight, f) => set({ lineHeight }, f)} />
        <Slider label="Lebar baris" hint="Teks pindah baris bila melewati lebar ini" value={o.maxWidth} min={0.1} max={1} mul={100} unit="%" onChange={(maxWidth, f) => set({ maxWidth }, f)} />
        <Slider label="Lengkungan" value={o.curve} min={-300} max={300} step={5} unit="°" origin={0} onChange={(curve, f) => set({ curve }, f)} />
      </Section>
      <Section title="Angka berjalan" open={false} aside={c ? `${show(c.from)} ke ${show(c.to)}` : undefined}>
        <Switch label="Tampilkan angka yang berjalan" hint="Untuk hitungan, statistik, atau hitung mundur" checked={c !== null} onChange={(v) => set({ count: v ? { from: 0, to: 100, time: Math.min(2, o.duration), decimals: 0, ease: true, clock: false } : null, ...(v && !o.text.includes('{n}') && { text: '{n}' }), ...(!v && o.text.includes('{n}') && { text: o.text.replaceAll('{n}', show(c?.to ?? 0)) }) })} />
        {c && <>
          <div className="row">
            <div className="grow"><TextField label="Dari" value={show(c.from)} onCommit={(v) => set({ count: { ...c, from: number(v, c.from) } })} /></div>
            <div className="grow"><TextField label="Sampai" value={show(c.to)} onCommit={(v) => set({ count: { ...c, to: number(v, c.to) } })} /></div>
          </div>
          <Slider label="Lama berjalan" value={c.time} min={0.2} max={Math.max(10, o.duration)} step={0.1} digits={1} unit=" dtk" onChange={(time, f) => set({ count: { ...c, time } }, f)} />
          <Switch label="Melambat di akhir" checked={c.ease} onChange={(ease) => set({ count: { ...c, ease } })} />
          <Switch label="Tampil sebagai menit:detik" checked={c.clock} onChange={(clock) => set({ count: { ...c, clock } })} />
          {!c.clock && <Slider label="Angka di belakang koma" value={c.decimals} min={0} max={4} step={1} onChange={(decimals, f) => set({ count: { ...c, decimals } }, f)} />}
        </>}
      </Section>
    </>
  );
}
