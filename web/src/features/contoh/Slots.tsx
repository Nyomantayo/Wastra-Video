import { Check, Plus, Trash2 } from 'lucide-react';
import type { Clip } from '../../../../shared/project.ts';
import { emptySlots, isEmptySlot } from '../../../../shared/slot.ts';
import { clipDuration } from '../../../../shared/timeline.ts';
import { changeClip } from '../../inspector/change.ts';
import { removeSelection, useCurrentClip } from '../../lib/actions.ts';
import { useMedia } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { useUploads } from '../../state/uploads.ts';
import { Button, cx, IconButton, Progress, Section, Slider, Spinner, TextField } from '../../ui/kit.tsx';
import { goSlot, pickFor, useWaiting } from './slots.ts';

const sec = (v: number) => `${(Math.round(v * 10) / 10).toString().replace('.', ',')} dtk`;

/** Daftar isi di panel Media: bagian apa saja yang masih perlu rekaman. */
export function SlotList() {
  const clips = useEditor((s) => s.project!.clips), chosen = useEditor((s) => s.chosen), waiting = useWaiting((s) => s.waiting), slots = clips.filter((c) => c.slot), empty = slots.filter(isEmptySlot);
  if (!empty.length) return null;
  const next = empty.find((c) => !waiting[c.id]);
  return (
    <section className="slot-list" aria-label="Bagian yang perlu diisi">
      <div className="row between"><h3>Isi {empty.length} bagian lagi</h3><span className="hint num">{slots.length - empty.length} dari {slots.length}</span></div>
      <Progress value={(slots.length - empty.length) / slots.length} />
      <ol>
        {slots.map((c) => {
          const open = isEmptySlot(c), wait = waiting[c.id];
          return (
            <li key={c.id}>
              <button type="button" className={cx(chosen.has(c.id) && 'on', !open && 'done')} onClick={() => goSlot(c)}>
                <span className="mark">{wait ? <Spinner size={13} /> : open ? <Plus size={13} /> : <Check size={13} />}</span>
                <span className="grow ellipsis">{c.name}</span><span className="hint num">{sec(clipDuration(c))}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {next && <Button block tone="primary" icon={Plus} onClick={() => void pickFor(next.id)}>Pilih rekaman</Button>}
      <p className="hint">Boleh memilih beberapa sekaligus: rekaman masuk berurutan dari “{next?.name ?? empty[0]!.name}”. Yang dibiarkan kosong tidak ikut diekspor.</p>
    </section>
  );
}

/** Petunjuk di atas preview selama playhead berada di bagian kosong. */
export function SlotStage() {
  const here = useCurrentClip(), clip = here && isEmptySlot(here.clip) ? here.clip : null, wait = useWaiting((s) => (clip ? s.waiting[clip.id] : undefined)), media = useMedia(wait), picking = useUploads((s) => s.picking);
  if (!clip) return null;
  return (
    <div className="slot-stage">
      <div onPointerDown={(e) => e.stopPropagation()}>
        <b>{clip.name || 'Bagian kosong'}</b>
        {wait ? <p>Menyiapkan {media?.name ?? 'rekaman'}{media ? ` (${Math.round(media.progress * 100)}%)` : ''}. Nanti masuk sendiri ke sini.</p> : <>
          {clip.slot?.hint && <p>{clip.slot.hint}</p>}
          <Button tone="primary" size="small" icon={Plus} busy={picking} onClick={() => void pickFor(clip.id)}>Taruh rekaman di sini</Button>
          <span className="hint num">Sekitar {sec(clip.slot?.seconds ?? clipDuration(clip))}</span>
        </>}
      </div>
    </div>
  );
}

/** Panel kanan untuk bagian yang masih kosong: hanya yang berguna sebelum ada rekamannya. */
export function SlotInspector({ clip, index }: { clip: Clip; index: number }) {
  const set = changeClip(clip.id), picking = useUploads((s) => s.picking), wait = useWaiting((s) => s.waiting[clip.id]), hint = clip.slot?.hint ?? '', seconds = clip.out - clip.in;
  return (
    <>
      <div className="inspector-head"><b className="grow ellipsis">{clip.name || `Bagian ${index + 1}`}</b><IconButton icon={Trash2} tip="Hapus bagian ini" onClick={removeSelection} /></div>
      <Section title="Bagian kosong">
        {hint && <p>{hint}</p>}
        <Button block tone="primary" icon={Plus} busy={picking || !!wait} onClick={() => void pickFor(clip.id)}>{wait ? 'Menyiapkan rekaman' : 'Pilih rekaman'}</Button>
        <p className="hint">Bisa juga menarik rekaman dari panel Media ke bagian ini di timeline. Kalau dibiarkan kosong, bagian ini dan judulnya tidak ikut diekspor.</p>
        <Slider label="Panjang" value={seconds} min={0.5} max={60} step={0.5} digits={1} unit=" dtk" onChange={(v, final) => set({ out: clip.in + v, slot: { hint, seconds: v } }, final)} />
      </Section>
      <Section title="Nama dan petunjuk" open={false}>
        <TextField label="Nama bagian" value={clip.name} max={200} onCommit={(name) => set({ name })} />
        <TextField label="Petunjuk rekaman" multiline rows={3} max={300} value={hint} onCommit={(v) => set({ slot: { hint: v, seconds } })} />
      </Section>
    </>
  );
}
/** Peringatan di jendela ekspor. */
export function EmptyWarning() {
  const project = useEditor((s) => s.project!), empty = emptySlots(project);
  if (!empty.length) return null;
  const all = empty.length === project.clips.length;
  return <p className="note bad" role="status">{all ? 'Semua bagian masih kosong, jadi belum ada yang bisa diekspor. Isi minimal satu bagian dulu.' : <><b>{empty.length} bagian masih kosong dan akan dilewati:</b> {empty.map((c) => c.name || 'tanpa nama').join(', ')}. Judul di bagian itu juga tidak tampil.</>}</p>;
}
