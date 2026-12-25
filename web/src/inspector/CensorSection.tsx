import { Circle, EyeOff, Square, Trash2 } from 'lucide-react';
import { MAX_CENSOR, type Clip } from '../../../shared/project.ts';
import { pointAt, toTimelineTime, type PlacedClip } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { useCurrentClip } from '../lib/actions.ts';
import { clock } from '../lib/format.ts';
import { addCensor, censorOps } from '../lib/places.ts';
import { commit, select, setDraft, useEditor } from '../state/editor.ts';
import { Button, cx, IconButton, Section, Segmented, Slider, TextField } from '../ui/kit.tsx';

export function CensorSection({ p, is360 }: { p: PlacedClip; is360: boolean }) {
  const { clip } = p, chosen = useEditor((s) => (s.selection?.kind === 'censor' ? s.selection.censor : null)), current = useCurrentClip(), here = current?.clip.id === clip.id;
  return (
    <Section title="Tutup wajah atau plat" aside={clip.censors.length || undefined} open={clip.censors.length > 0}>
      {clip.censors.length > 0 && <div className="rows">
        {clip.censors.map((c, i) => (
          <div key={c.id} className={cx('censor-row', chosen === c.id && 'on')}>
            <button type="button" aria-expanded={chosen === c.id} onClick={() => { if (chosen === c.id) { select({ kind: 'clip', id: clip.id }); return; } select({ kind: 'censor', id: clip.id, censor: c.id }); if (!here) player.seek(toTimelineTime(p, Math.min(Math.max(c.from ?? c.keys[0]!.t, clip.in), clip.out - 0.02))); }}>
              {c.shape === 'circle' ? <Circle size={14} /> : <Square size={14} />}<span className="grow ellipsis">{c.name || `Sensor ${i + 1}`}</span><span className="hint">{c.keys.length > 1 ? 'mengikuti objek' : 'diam'}</span>
            </button>
            <IconButton icon={Trash2} size={14} tip="Hapus sensor" onClick={() => { commit([{ op: 'clip.update', id: clip.id, patch: { censors: clip.censors.filter((x) => x !== c) } }]); select({ kind: 'clip', id: clip.id }); }} />
            {chosen === c.id && <Detail clip={clip} index={i} is360={is360} p={p} />}
          </div>
        ))}
      </div>}
      <Button size="small" icon={EyeOff} disabled={!here || clip.censors.length >= MAX_CENSOR} onClick={() => current && addCensor(current)}>Tambah sensor di layar</Button>
      <p className="hint">{!here ? 'Geser playhead ke klip ini dulu.' : clip.censors.length ? 'Geser lingkarannya di preview. Untuk mengikuti orang yang berjalan, pakai Ikuti objek di panel Alat pintar.' : 'Gambarnya dibuat kotak-kotak, jadi wajah atau plat nomor tidak bisa dibaca lagi.'}</p>
    </Section>
  );
}

function Detail({ clip, index, is360, p }: { clip: Clip; index: number; is360: boolean; p: PlacedClip }) {
  const c = clip.censors[index]!, current = useCurrentClip(), at = current?.clip.id === clip.id ? Math.round(current.source * 1000) / 1000 : null;
  const set = (patch: Parameters<typeof censorOps>[2], final = true) => { const ops = censorOps(clip, c.id, patch); if (final) commit(ops); else setDraft(ops); };
  const from = c.from ?? clip.in, to = c.to ?? clip.out, whole = c.from === null && c.to === null, spot = pointAt(c.keys, at ?? c.keys[0]!.t);
  return (
    <div className="stack censor-detail">
      <TextField label="Nama sensor" placeholder={`Sensor ${index + 1}`} value={c.name} max={100} onCommit={(name) => set({ name })} />
      <Segmented label="Bentuk sensor" value={c.shape} onChange={(shape) => set({ shape })} options={[{ value: 'circle', label: 'Bulat' }, { value: 'box', label: 'Kotak' }]} />
      <Slider label="Ukuran" value={c.size} min={1} max={is360 ? 90 : 100} step={0.5} digits={0} unit={is360 ? '°' : '%'} onChange={(size, f) => set({ size }, f)} />
      <div className="row"><span className="label grow">{whole ? 'Sepanjang klip' : `${clock(toTimelineTime(p, from))} sampai ${clock(toTimelineTime(p, to))}`}</span>{!whole && <Button size="small" tone="ghost" onClick={() => set({ from: null, to: null })}>Sepanjang klip</Button>}</div>
      <div className="row"><Button size="small" className="grow" disabled={at === null || at >= to} onClick={() => set({ from: at })}>Mulai di playhead</Button><Button size="small" className="grow" disabled={at === null || at <= from} onClick={() => set({ to: at })}>Berhenti di playhead</Button></div>
      {is360 && Math.abs(spot.pitch) > 80 && <p className="hint">Sensor ini hampir tepat di atas atau di bawah kamera.</p>}
    </div>
  );
}
