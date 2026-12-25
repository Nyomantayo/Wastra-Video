/** Warna sebagian: daftar area (langit, objek, satu warna) dan pengaturannya. */
import { Circle, Cloud, Crosshair, Pipette, Square, SwatchBook, Trash2 } from 'lucide-react';
import { clamp } from '../../../../shared/math.ts';
import { newId } from '../../../../shared/ops.ts';
import { Mask, MAX_MASK, type Clip } from '../../../../shared/project.ts';
import { toTimelineTime, type PlacedClip } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { useCurrentClip, type Current } from '../../lib/actions.ts';
import { clock } from '../../lib/format.ts';
import { commit, setDraft, useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { Button, cx, IconButton, Section, Segmented, Slider, Switch, TextField } from '../../ui/kit.tsx';
import { v2, type TrackResult } from '../common/api.ts';
import { More } from '../common/bits.tsx';
import { done } from '../common/done.ts';
import { runTask, TaskStatus } from '../common/tasks.tsx';
import { trackable } from '../smart/follow.ts';
import { thin } from '../smart/path.ts';
import { toSpot } from '../smart/place.ts';
import { pointAt } from '../../../../shared/timeline.ts';
import { viewWidth } from './MaskBox.tsx';
import { chooseMask, maskOps, startPipette, useColor } from './state.ts';

type Kind = Mask['shape'];
const ICONS = { ellipse: Circle, box: Square, line: Cloud, all: SwatchBook } as const, NAMES: Record<Kind, string> = { ellipse: 'Lingkaran', box: 'Kotak', line: 'Langit', all: 'Satu warna' };
const r1 = (v: number) => Math.round(v * 10) / 10;
/** Area baru langsung memberi hasil yang terlihat, supaya pemakai tahu alatnya bekerja. */
const FIRST: Record<Kind, Partial<Mask['grade']>> = { ellipse: { exposure: 1.25 }, box: { exposure: 1.25 }, line: { exposure: 0.88, saturation: 1.2, temperature: -0.2, highlights: -0.35 }, all: { saturation: 1.3 } };

function addMask(c: Current, shape: Kind) {
  if (c.clip.masks.length >= MAX_MASK) { toast(`Paling banyak ${MAX_MASK} area dalam satu klip.`); return; }
  player.pause();
  const { width: W, height: H } = useEditor.getState().project!.canvas, at = toSpot(c, W * (0.5 + c.clip.x), H * (0.5 + c.clip.y), W, H), view = viewWidth(c), size = r1(clamp(view * 0.35, 2, 120)), id = newId('area');
  const mask = Mask.parse({ id, shape, width: size, height: shape === 'line' ? r1(clamp(view * 0.18, 2, 40)) : size, keys: [{ t: Math.round(c.source * 100) / 100, yaw: r1(at.yaw), pitch: r1(at.pitch) }], grade: FIRST[shape] });
  if (!commit([{ op: 'clip.update', id: c.clip.id, patch: { masks: [...c.clip.masks, mask] } }])) return;
  chooseMask({ clip: c.clip.id, mask: id });
  if (shape === 'all') startPipette({ kind: 'mask', mask: id });
}

export function MaskSection({ p }: { p: PlacedClip }) {
  const { clip } = p, chosen = useColor((s) => (s.mask?.clip === clip.id ? s.mask.mask : null)), current = useCurrentClip(), here = current?.clip.id === clip.id;
  return (
    <Section title="Warna sebagian" aside={clip.masks.length || undefined} open={clip.masks.length > 0}>
      {clip.masks.length > 0 && <div className="rows">
        {clip.masks.map((m, i) => { const Icon = ICONS[m.shape]; return (
          <div key={m.id} className={cx('censor-row', chosen === m.id && 'on')}>
            <button type="button" aria-expanded={chosen === m.id} onClick={() => { chooseMask(chosen === m.id ? null : { clip: clip.id, mask: m.id }); if (!here && chosen !== m.id) player.seek(toTimelineTime(p, Math.min(Math.max(m.from ?? clip.in, clip.in), clip.out - 0.02))); }}>
              <Icon size={14} /><span className="grow ellipsis">{m.name || `${NAMES[m.shape]} ${i + 1}`}</span><span className="hint">{!m.on ? 'mati' : m.keys.length > 1 ? 'mengikuti objek' : ''}</span>
            </button>
            <IconButton icon={Trash2} size={14} tip="Hapus area" onClick={() => commit([{ op: 'clip.update', id: clip.id, patch: { masks: clip.masks.filter((x) => x !== m) } }])} />
            {chosen === m.id && <Detail clip={clip} m={m} index={i} p={p} is360={!!current?.is360} here={here} />}
          </div>
        ); })}
      </div>}
      <div className="chip-grid four" role="group" aria-label="Tambah area warna">
        {(['line', 'ellipse', 'box', 'all'] as const).map((s) => { const Icon = ICONS[s]; return <button key={s} type="button" disabled={!here || clip.masks.length >= MAX_MASK} onClick={() => current && addMask(current, s)}><Icon size={13} />{s === 'all' ? 'Warna' : NAMES[s].replace('Lingkaran', 'Bulat')}</button>; })}
      </div>
      <p className="hint">{!here ? 'Geser playhead ke klip ini dulu.' : clip.masks.length ? 'Geser areanya di preview. Garis putus-putus adalah batas pengaruh penuhnya.' : 'Ubah warna di satu bagian saja: langit, wajah, atau satu warna benda.'}</p>
    </Section>
  );
}

function Detail({ clip, m, index, p, is360, here }: { clip: Clip; m: Mask; index: number; p: PlacedClip; is360: boolean; here: boolean }) {
  const area = useColor((s) => s.area), current = useCurrentClip(), at = here && current ? Math.round(current.source * 1000) / 1000 : null;
  const set = (patch: Partial<Omit<Mask, 'id'>>, final = true) => { const ops = maskOps(clip, m.id, patch); if (final) commit(ops); else setDraft(ops); };
  const g = m.grade, grade = (patch: Partial<Mask['grade']>, f: boolean) => set({ grade: { ...g, ...patch } }, f), pick = m.pick, from = m.from ?? clip.in, to = m.to ?? clip.out, whole = m.from === null && m.to === null, max = is360 ? 340 : 200, unit = is360 ? '°' : '%';
  return (
    <div className="stack censor-detail">
      <Switch label="Lihat areanya" hint="Bagian di luar area digambar abu-abu" checked={area} onChange={(v) => useColor.setState({ area: v })} />
      <Slider label="Terang" value={g.exposure} min={0.4} max={2} mul={100} unit="%" origin={1} onChange={(exposure, f) => grade({ exposure }, f)} />
      <Slider label="Kepekatan warna" value={g.saturation} min={0} max={2} mul={100} unit="%" origin={1} onChange={(saturation, f) => grade({ saturation }, f)} />
      <Slider label="Dingin/hangat" value={g.temperature} min={-1} max={1} mul={100} origin={0} onChange={(temperature, f) => grade({ temperature }, f)} />
      {m.shape !== 'all' && <Slider label="Kelembutan tepi" value={m.shape === 'line' ? m.height : m.soft} min={m.shape === 'line' ? 1 : 0} max={m.shape === 'line' ? (is360 ? 60 : 100) : 1} step={m.shape === 'line' ? 0.5 : 0.01} mul={m.shape === 'line' ? 1 : 100} unit={m.shape === 'line' ? unit : '%'} onChange={(v, f) => set(m.shape === 'line' ? { height: v } : { soft: v }, f)} />}
      <div className="row">
        <Button size="small" className="grow" icon={Pipette} disabled={!here} onClick={() => startPipette({ kind: 'mask', mask: m.id })}>{pick ? 'Ambil warna lain' : 'Hanya satu warna'}</Button>
        {pick && m.shape !== 'all' && <Button size="small" tone="ghost" onClick={() => set({ pick: null })}>Semua warna</Button>}
      </div>
      {pick && <>
        <div className="row"><i className="pick-swatch" style={{ background: pick.range > 179 ? '#999' : `hsl(${pick.hue} 70% 50%)` }} aria-hidden /><div className="grow"><Slider label="Rentang warna" value={pick.range} min={4} max={180} step={1} unit="°" onChange={(range, f) => set({ pick: { ...pick, range } }, f)} /></div></div>
        <Slider label="Peralihan warna" value={pick.soft} min={0} max={1} mul={100} unit="%" onChange={(soft, f) => set({ pick: { ...pick, soft } }, f)} />
      </>}
      {(m.shape === 'ellipse' || m.shape === 'box') && here && trackable(current) && <>
        <Button size="small" icon={Crosshair} onClick={() => void followMask(current, m)}>{m.keys.length > 1 ? 'Ikuti ulang objek di dalamnya' : 'Ikuti objek di dalamnya'}</Button>
        <TaskStatus of="mask" onRetry={() => void followMask(current, m)} />
        {m.keys.length > 1 && <Button size="small" tone="ghost" onClick={() => set({ keys: [{ t: at ?? m.keys[0]!.t, ...round(pointAt(m.keys, at ?? m.keys[0]!.t)) }] })}>Berhenti mengikuti, diam di sini</Button>}
      </>}
      <More>
        <Slider label="Kontras" value={g.contrast} min={0.5} max={2} mul={100} unit="%" origin={1} onChange={(contrast, f) => grade({ contrast }, f)} />
        <Slider label="Bagian terang" value={g.highlights} min={-1} max={1} mul={100} origin={0} onChange={(highlights, f) => grade({ highlights }, f)} />
        <Slider label="Bagian gelap" value={g.shadows} min={-1} max={1} mul={100} origin={0} onChange={(shadows, f) => grade({ shadows }, f)} />
        <Slider label="Hijau/magenta" value={g.tint} min={-1} max={1} mul={100} origin={0} onChange={(tint, f) => grade({ tint }, f)} />
        <Slider label="Ganti warna" hint="Memutar semua warna di area ini, misalnya baju merah menjadi biru" value={m.hue} min={-180} max={180} step={1} unit="°" origin={0} onChange={(hue, f) => set({ hue }, f)} />
        <Slider label="Kekuatan" value={m.amount} min={0} max={1} mul={100} unit="%" onChange={(amount, f) => set({ amount }, f)} />
        <Segmented label="Bentuk area" value={m.shape} onChange={(shape) => set({ shape })} options={(['line', 'ellipse', 'box', 'all'] as const).map((value) => ({ value, icon: ICONS[value], tip: value === 'all' ? 'Seluruh gambar' : NAMES[value] }))} />
        {(m.shape === 'ellipse' || m.shape === 'box') && <>
          <Slider label="Lebar" value={m.width} min={1} max={max} step={0.5} unit={unit} onChange={(width, f) => set({ width }, f)} />
          <Slider label="Tinggi" value={m.height} min={1} max={max} step={0.5} unit={unit} onChange={(height, f) => set({ height }, f)} />
        </>}
        {m.shape !== 'all' && <Slider label="Kemiringan" value={m.turn} min={-180} max={180} step={1} unit="°" origin={0} onChange={(turn, f) => set({ turn }, f)} />}
        <Switch label="Balik areanya" hint={m.shape === 'line' ? 'Yang diwarnai bagian di bawah garis' : 'Yang diwarnai semua di luar area'} checked={m.invert} onChange={(invert) => set({ invert })} />
        <Switch label="Dipakai" checked={m.on} onChange={(on) => set({ on })} />
        <TextField label="Nama area" placeholder={`${NAMES[m.shape]} ${index + 1}`} value={m.name} max={100} onCommit={(name) => set({ name })} />
        <div className="row"><span className="label grow">{whole ? 'Sepanjang klip' : `${clock(toTimelineTime(p, from))} sampai ${clock(toTimelineTime(p, to))}`}</span>{!whole && <Button size="small" tone="ghost" onClick={() => set({ from: null, to: null })}>Sepanjang klip</Button>}</div>
        <div className="row"><Button size="small" className="grow" disabled={at === null || at >= to} onClick={() => set({ from: at })}>Mulai di playhead</Button><Button size="small" className="grow" disabled={at === null || at <= from} onClick={() => set({ to: at })}>Berhenti di playhead</Button></div>
      </More>
    </div>
  );
}
const round = (p: { yaw: number; pitch: number }) => ({ yaw: Math.round(p.yaw * 100) / 100, pitch: Math.round(p.pitch * 100) / 100 });

/** Area menempel pada benda yang sekarang ada di tengahnya, memakai pelacak yang sama dengan Ikuti objek. */
async function followMask(c: Current, m: Mask) {
  const spot = pointAt(m.keys, c.source), id = c.clip.id;
  player.pause();
  const keys = await runTask('mask', 'Mengikuti objek di dalam area', async (x) => {
    const job = await x.job(() => v2.track(c.media!.id, { t: c.source, ...spot, size: clamp(Math.min(m.width, m.height), 1, c.is360 ? 120 : 100), from: c.clip.in, to: c.clip.out, stabilization: c.clip.stabilization }), { message: 'Mengikuti objek sepanjang klip' });
    return [...(job.result as TrackResult).keys].sort((a, b) => a.t - b.t);
  });
  if (!keys) return;
  if (keys.length < 2) { toast('Objek di dalam area ini tidak bisa diikuti. Kecilkan areanya supaya pas di objeknya, lalu coba lagi.', { tone: 'error' }); return; }
  const now = useEditor.getState().project?.clips.find((k) => k.id === id);
  if (!now?.masks.some((k) => k.id === m.id)) return;
  if (commit(maskOps(now, m.id, { keys: thin(keys, 0.25).map((k) => ({ t: Math.round(k.t * 1000) / 1000, ...round(k) })) }))) done('Area warnanya sekarang mengikuti objek itu', 7000);
}
