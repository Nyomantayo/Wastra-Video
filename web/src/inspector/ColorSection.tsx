import { Images, Pipette, WandSparkles } from 'lucide-react';
import { LOGS, type Clip, type LogKind, type Media } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { More } from '../features/common/bits.tsx';
import { TaskStatus } from '../features/common/tasks.tsx';
import { GradeSliders, GroupEditor } from '../features/color/LookEditor.tsx';
import { startPipette } from '../features/color/state.ts';
import { StylePicker } from '../features/color/StylePicker.tsx';
import { findLook } from '../features/color/styles.ts';
import { fixColors } from '../features/smart/auto.ts';
import { useCurrentClip } from '../lib/actions.ts';
import { api } from '../lib/api.ts';
import { putMedia } from '../state/app.ts';
import { commit, useEditor } from '../state/editor.ts';
import { setUi, toast, toastError } from '../state/ui.ts';
import { Button, Section, Slider } from '../ui/kit.tsx';
import { changeClip, type ClipPatch } from './change.ts';

export function ColorSection({ clip, media }: { clip: Clip; media: Media | undefined }) {
  const g = clip.grade, set = changeClip(clip.id), look = { grade: g, color: clip.color }, found = findLook(look), here = useCurrentClip()?.clip.id === clip.id, many = useEditor((s) => s.project!.clips.length > 1);
  // Pipet putih saja belum dihitung sebagai gaya.
  const aside = !found ? 'diatur sendiri' : found.look.id === 'asli' ? (clip.color.white ? 'putih dibetulkan' : undefined) : `${found.look.label}${found.k < 1 ? ` ${Math.round(found.k * 100)}%` : ''}`;
  return (
    <Section title="Warna" aside={aside} open={false}>
      <div className="color-tools">
        <button type="button" disabled={!here} onClick={() => void fixColors('clip')}><WandSparkles size={16} />Otomatis</button>
        <button type="button" disabled={!here} data-tip="Klik benda putih atau abu-abu di gambar" onClick={() => startPipette({ kind: 'white' })}><Pipette size={16} />Pipet putih</button>
        <button type="button" disabled={!many} data-tip={many ? 'Lihat semua klip berdampingan dan samakan warnanya' : 'Butuh minimal dua klip'} onClick={() => setUi({ dialog: 'board' })}><Images size={16} />Samakan klip</button>
      </div>
      {here && <TaskStatus of="grade" onRetry={() => void fixColors('clip')} />}
      {clip.color.white && <div className="row"><span className="hint grow">Putihnya sudah dibetulkan.</span><Button size="small" tone="ghost" onClick={() => set({ color: { white: null } })}>Lepas</Button></div>}
      {media?.log && <p className="hint">Rekaman {LOGS[media.log]}: warnanya sudah diubah ke warna biasa.</p>}
      <StylePicker now={look} fresh={`${clip.id}${JSON.stringify(clip.camera)}${media?.log ?? ''}`} draw={(items) => player.swatches(clip.id, items)} onPick={(l, _name, f) => set({ grade: l.grade, color: l.color }, f)} />
      <GradeSliders g={g} put={(grade, f) => set({ grade }, f)}>
        <Slider label="Kurangi bintik" value={clip.denoise} min={0} max={1} mul={100} unit="%" origin={0} onChange={(denoise, f) => set({ denoise }, f)} />
        {clip.denoise > 0 && <p className="hint">Pengurangan bintik baru terlihat di hasil ekspor.</p>}
      </GradeSliders>
      <GroupField clip={clip} />
      {media && media.kind !== 'audio' && <LogField media={media} />}
      <ApplyAll label="Pakai warna ini di semua klip" patch={{ grade: g, color: clip.color, denoise: clip.denoise }} />
    </Section>
  );
}

/** Klip yang direkam di tempat yang sama diwarnai bersama lewat satu grup. */
function GroupField({ clip }: { clip: Clip }) {
  const groups = useEditor((s) => s.project!.groups), clips = useEditor((s) => s.project!.clips), group = groups.find((g) => g.id === clip.group), count = clips.filter((c) => c.group && c.group === clip.group).length;
  if (clips.length < 2 && !group) return null;
  const pick = (v: string) => {
    if (v === '+') commit([{ op: 'group.add', group: { name: `Grup ${groups.length + 1}` }, clipIds: [clip.id] }]);
    else commit([{ op: 'clip.update', id: clip.id, patch: { group: v || null } }]);
  };
  return (
    <More label={group ? `Grup warna: ${group.name} (${count} klip)` : 'Grup warna'}>
      <p className="hint">Klip dalam satu grup mendapat warna tambahan yang sama, misalnya semua klip di pantai.</p>
      <select className="field" aria-label="Grup warna" value={clip.group ?? ''} onChange={(e) => pick(e.target.value)}><option value="">Tanpa grup</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}{groups.length < 20 && <option value="+">Buat grup baru…</option>}</select>
      {group && <>
        <input key={group.id} className="field" aria-label="Nama grup" defaultValue={group.name} maxLength={100} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== group.name) commit([{ op: 'group.update', id: group.id, patch: { name } }]); else e.target.value = group.name; }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <GroupEditor group={group} />
        <Button size="small" tone="ghost" onClick={() => { commit([{ op: 'group.remove', id: group.id }]); toast('Grup dibubarkan. Warna tiap klip kembali seperti sebelum digabung.'); }}>Bubarkan grup</Button>
      </>}
    </More>
  );
}

/** Rekaman log tampak pucat sampai diubah ke warna biasa. Berlaku untuk rekamannya, jadi semua klip dari file itu ikut. */
function LogField({ media }: { media: Media }) {
  const save = async (v: string) => { try { putMedia(await api.setLog(media.id, (v || null) as LogKind | null)); toast(v ? `Semua klip dari ${media.name} dibaca sebagai ${LOGS[v as LogKind]}` : `Semua klip dari ${media.name} dibaca sebagai video biasa`); } catch (e) { toastError(e); } };
  return (
    <More label={media.log ? `Jenis rekaman: ${LOGS[media.log]}` : 'Jenis rekaman'}>
      <p className="hint">Rekaman log dari kamera sengaja disimpan pucat. Pilih jenisnya supaya warnanya kembali wajar.</p>
      <select className="field" aria-label="Jenis rekaman" value={media.log ?? ''} onChange={(e) => void save(e.target.value)}><option value="">Video biasa</option>{Object.entries(LOGS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
    </More>
  );
}

export function ApplyAll({ label, patch }: { label: string; patch: ClipPatch }) {
  const clips = useEditor((s) => s.project!.clips);
  if (clips.length < 2) return null;
  return <Button size="small" tone="ghost" onClick={() => { commit(clips.map((c) => ({ op: 'clip.update', id: c.id, patch }))); toast(`Diterapkan ke ${clips.length} klip`); }}>{label}</Button>;
}
