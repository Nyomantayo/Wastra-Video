import { AlignHorizontalJustifyEnd, AlignHorizontalJustifyStart, BringToFront, ClipboardPaste, Copy, CopyPlus, Group, SendToBack, Trash2 } from 'lucide-react';
import type { OpInput } from '../../../../shared/ops.ts';
import { TRANSITIONS } from '../../../../shared/project.ts';
import { layoutClips } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { TRANSITION_LABELS } from '../../inspector/ClipInspector.tsx';
import { duplicateSelection, removeSelection } from '../../lib/actions.ts';
import { copySelection, openPasteLook } from '../../lib/clipboard.ts';
import { clock } from '../../lib/format.ts';
import { useKeyText } from '../../lib/keymap.ts';
import { moveLayer } from '../../lib/timeline-edit.ts';
import { getMedia } from '../../state/app.ts';
import { makeGroup } from '../titles/groups.ts';
import { commit, setDraft, useEditor, type Picked } from '../../state/editor.ts';
import { Button, IconButton, Section, Slider } from '../../ui/kit.tsx';

const NAMES: Record<Picked['kind'], string> = { clip: 'klip', overlay: 'teks & gambar', audio: 'suara', caption: 'teks otomatis', marker: 'penanda', transition: 'transisi' };
const send = (ops: OpInput[], final: boolean) => { if (final) commit(ops); else setDraft(ops); };
const same = (list: number[]) => list.every((v) => Math.abs(v - list[0]!) < 1e-6);

/** Panel kanan saat lebih dari satu item dipilih: ringkasan dan pengaturan yang berlaku untuk semuanya. */
export function MultiInspector() {
  const project = useEditor((s) => s.project!), picked = useEditor((s) => s.picked), keys = useKeyText();
  const has = (kind: Picked['kind']) => new Set(picked.filter((x) => x.kind === kind).map((x) => x.id)), clipIds = has('clip'), joints = has('transition'), overlayIds = has('overlay'), audioIds = has('audio');
  const placed = layoutClips(project.clips), clips = placed.filter((c) => clipIds.has(c.clip.id)), overlays = project.overlays.filter((o) => overlayIds.has(o.id)), audio = project.audio.filter((a) => audioIds.has(a.id));
  const counts = (Object.keys(NAMES) as Picked['kind'][]).map((k) => [k, has(k).size] as const).filter(([, n]) => n);
  const spans = [...clips.map((c) => [c.start, c.end] as const), ...overlays.map((o) => [o.start, o.start + o.duration] as const), ...audio.map((a) => [a.start, a.start + a.duration] as const)], from = Math.min(...spans.map((s) => s[0])), to = Math.max(...spans.map((s) => s[1]));

  // Suara: klip yang memang bersuara, suara di trek, dan video kecil.
  const loud: { v: number; op: (volume: number) => OpInput }[] = [
    ...clips.filter((c) => getMedia(c.clip.mediaId)?.hasAudio).map((c) => ({ v: c.clip.volume, op: (volume: number): OpInput => ({ op: 'clip.update', id: c.clip.id, patch: { volume } }) })),
    ...audio.map((a) => ({ v: a.volume, op: (volume: number): OpInput => ({ op: 'audio.update', id: a.id, patch: { volume } }) })),
    ...overlays.flatMap((o) => (o.type === 'video' && getMedia(o.mediaId)?.hasAudio ? [{ v: o.volume, op: (volume: number): OpInput => ({ op: 'overlay.update', id: o.id, patch: { volume } }) }] : [])),
  ];
  // Sambungan yang ikut: transisi yang dipilih langsung, atau sambungan di antara klip-klip yang dipilih.
  const seams = placed.filter((c) => c.index > 0 && (joints.has(c.clip.id) || (clipIds.has(c.clip.id) && clipIds.has(placed[c.index - 1]!.clip.id)))).map((c) => c.clip), kind = seams.length && seams.every((c) => c.transition.type === seams[0]!.transition.type) ? seams[0]!.transition.type : null;
  const still: { v: number; op: (d: number) => OpInput }[] = [
    ...clips.filter((c) => getMedia(c.clip.mediaId)?.kind === 'image').map((c) => ({ v: c.duration, op: (d: number): OpInput => ({ op: 'clip.update', id: c.clip.id, patch: { out: c.clip.in + d * c.clip.speed } }) })),
    ...overlays.flatMap((o) => (o.type === 'video' ? [] : [{ v: o.duration, op: (duration: number): OpInput => ({ op: 'overlay.update', id: o.id, patch: { duration } }) }])),
  ];
  const free = [...overlays.map((o) => ({ id: o.id, start: o.start, end: o.start + o.duration })), ...audio.map((a) => ({ id: a.id, start: a.start, end: a.start + a.duration }))];
  const align = (target: number, side: 'start' | 'end') => {
    const ops = free.flatMap((i): OpInput[] => { const by = Math.max(-i.start, target - i[side]); return Math.abs(by) < 1e-4 ? [] : [{ op: 'items.move', ids: [i.id], by }]; });
    if (ops.length) commit(ops);
  };

  return (
    <>
      <div className="inspector-head">
        <b className="grow num">{picked.length} dipilih</b>
        <IconButton icon={Copy} tip="Salin" keys={keys('copy')} onClick={() => copySelection()} />
        <IconButton icon={CopyPlus} tip="Duplikat" keys={keys('duplicate')} onClick={duplicateSelection} />
        <IconButton icon={Trash2} tip="Hapus" keys={keys('remove')} onClick={removeSelection} />
      </div>
      <Section title="Yang dipilih" aside={spans.length ? `${clock(from)} – ${clock(to)}` : undefined}>
        <ul className="pick-list">{counts.map(([k, n]) => <li key={k}><b className="num">{n}</b> {NAMES[k]}</li>)}</ul>
        <p className="hint">Geser salah satunya di timeline untuk memindahkan semuanya. Tekan <kbd>{keys('deselect')}</kbd> untuk melepas pilihan.</p>
        <Button block icon={ClipboardPaste} data-keys={keys('pasteLook')} data-tip="Tiru warna, efek, atau gaya dari yang terakhir disalin" onClick={openPasteLook}>Tempel tampilan</Button>
        {overlays.length > 1 && <Button block icon={Group} data-keys={keys('group')} data-tip="Selalu dipindah, diperbesar, dan dihapus bersama" onClick={makeGroup}>Satukan jadi grup</Button>}
      </Section>
      {loud.length > 0 && (
        <Section title="Suara" aside={`${loud.length} item`}>
          <Slider label="Volume" value={loud[0]!.v} min={0} max={2} mul={100} unit="%" origin={1} hint={same(loud.map((l) => l.v)) ? undefined : 'Sekarang berbeda-beda. Menggeser ini menyamakan semuanya.'} onChange={(v, f) => send(loud.map((l) => l.op(v)), f)} />
        </Section>
      )}
      {still.length > 0 && (
        <Section title="Lama tampil" aside={`${still.length} item`}>
          <Slider label="Tiap foto dan teks" value={still[0]!.v} min={0.3} max={20} step={0.1} digits={1} unit=" dtk" hint={same(still.map((l) => l.v)) ? undefined : 'Sekarang berbeda-beda. Menggeser ini menyamakan semuanya.'} onChange={(v, f) => send(still.map((l) => l.op(v)), f)} />
        </Section>
      )}
      {seams.length > 0 && (
        <Section title="Transisi" aside={`${seams.length} sambungan`}>
          <div className="chip-grid">
            {TRANSITIONS.map((type) => <button key={type} type="button" aria-pressed={kind === type} onClick={() => commit(seams.map((c) => ({ op: 'clip.update', id: c.id, patch: { transition: { type } } })))}>{TRANSITION_LABELS[type]}</button>)}
          </div>
          {seams.some((c) => c.transition.type !== 'none') && <Slider label="Lama" value={seams.find((c) => c.transition.type !== 'none')!.transition.duration} min={0.1} max={3} step={0.05} digits={2} unit=" dtk" onChange={(duration, f) => send(seams.map((c) => ({ op: 'clip.update', id: c.id, patch: { transition: { duration } } })), f)} />}
        </Section>
      )}
      {free.length > 1 && (
        <Section title="Jajarkan waktu" open={false}>
          <div className="stack">
            <Button block icon={AlignHorizontalJustifyStart} onClick={() => align(Math.min(...free.map((i) => i.start)), 'start')}>Mulai bersamaan</Button>
            <Button block icon={AlignHorizontalJustifyEnd} onClick={() => align(Math.max(...free.map((i) => i.end)), 'end')}>Selesai bersamaan</Button>
            <Button block onClick={() => align(player.time, 'start')}>Mulai di playhead</Button>
          </div>
        </Section>
      )}
      {overlays.length > 0 && (
        <Section title="Lapisan" open={false}>
          <div className="stack">
            <Button block icon={BringToFront} data-keys={keys('layerUp')} onClick={() => moveLayer('up')}>Naikkan</Button>
            <Button block icon={SendToBack} data-keys={keys('layerDown')} onClick={() => moveLayer('down')}>Turunkan</Button>
          </div>
        </Section>
      )}
    </>
  );
}
