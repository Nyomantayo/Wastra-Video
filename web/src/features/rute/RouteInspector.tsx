import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { OpInput } from '../../../../shared/ops.ts';
import type { Route, ShapeOverlay, TextOverlay } from '../../../../shared/project.ts';
import { clockOf, liveOf, ROUTE_TOKENS, routeAt, routeKm, type RouteToken } from '../../../../shared/route.ts';
import { player, usePlayback } from '../../engine/player.ts';
import { getMedia } from '../../state/app.ts';
import { commit, setDraft, useEditor } from '../../state/editor.ts';
import { Button, ColorField, IconButton, Section, Segmented, Slider, Switch } from '../../ui/kit.tsx';
import type { SetOverlay } from '../titles/fields.ts';
import { summary, syncNote } from './RouteDialog.tsx';
import './rute.css';

const km = (v: number) => `${v.toFixed(v < 10 ? 2 : 1).replace('.', ',')} km`, NEAR = 120;

/** Rute yang diikuti, pencocokan jam, dan nama tempat. Dipakai peta, profil, dan teks yang mengikuti rute. */
export function RouteSection({ o, set }: { o: ShapeOverlay | TextOverlay; set: SetOverlay }) {
  const project = useEditor((s) => s.project!), t = usePlayback((s) => s.time), [name, setName] = useState(''), link = o.route, route = link && project.routes.find((r) => r.id === link.id);
  if (!link || !route) return <Section title="Rute"><p className="note bad">Rute yang dipakai bagian ini sudah dihapus.</p>{project.routes.length > 0 && <Button size="small" onClick={() => set({ route: { id: project.routes[0]!.id, by: 'clock' } })}>Pakai {project.routes[0]!.name}</Button>}</Section>;
  const live = liveOf(project, o, getMedia)!, here = live.at(Math.max(0, Math.min(o.duration, t - o.start))), clock = clockOf(project.clips, getMedia), note = syncNote(route, project.clips), base = Math.round(route.offset / 1800) * 1800, fine = route.offset - base, reach = Math.max(NEAR, Math.ceil(Math.abs(fine) / 60) * 60);
  const change = (patch: Partial<Pick<Route, 'offset' | 'places' | 'name'>>, final = true) => { const ops: OpInput[] = [{ op: 'route.update', id: route.id, patch }]; if (final) commit(ops); else setDraft(ops); };
  const addPlace = () => { const n = name.trim(); if (!n) return; change({ places: [...route.places, { name: n.slice(0, 60), km: Math.round(here.km * 1000) / 1000 }] }); setName(''); };
  return (
    <Section title="Rute">
      {project.routes.length > 1 && <select className="field" aria-label="Rute yang dipakai" value={route.id} onChange={(e) => set({ route: { ...link, id: e.target.value } })}>{project.routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
      <p className="hint">{summary(route)}</p>
      <Segmented label="Gerak titiknya" value={link.by} onChange={(by) => set({ route: { ...link, by } })} options={[{ value: 'clock', label: 'Ikuti rekaman' }, { value: 'even', label: 'Seluruh rute' }]} />
      {link.by === 'clock' && <p className={note.bad ? 'note bad' : 'hint'} role="status">{note.text}</p>}
      {live.clocked && clock && <>
        <Slider label="Letak di playhead (km)" hint="Belum pas? Berhentikan video di tempat yang kamu kenali, lalu geser sampai titiknya ada di tempat itu" value={here.km} min={0} max={routeKm(route)} step={0.01} digits={1} onChange={(v, f) => change({ offset: Math.round((route.start! + routeAt(route, 5, v).sec - clock(player.time)) * 10) / 10 }, f)} />
        <Slider label="Geser halus (detik)" value={fine} min={-reach} max={reach} step={1} origin={0} onChange={(v, f) => change({ offset: base + v }, f)} />
      </>}
      <h4 className="sub">Nama tempat</h4>
      <ul className="route-places">{route.places.map((p, i) => <li key={`${p.km} ${p.name}`}><span className="ellipsis">{p.name}</span><span className="hint">{km(p.km)}</span><IconButton icon={Trash2} size={13} tip="Hapus nama ini" onClick={() => change({ places: route.places.filter((_, k) => k !== i) })} /></li>)}</ul>
      <form className="row" onSubmit={(e) => { e.preventDefault(); addPlace(); }}><input className="field" aria-label="Nama tempat baru" value={name} maxLength={60} placeholder={`Nama di ${km(here.km)}`} onChange={(e) => setName(e.target.value)} /><IconButton icon={Plus} tip="Tambah di letak playhead" type="submit" /></form>
      <Button size="small" icon={Trash2} onClick={() => commit([{ op: 'route.remove', id: route.id }])}>Hapus rute dari proyek</Button>
    </Section>
  );
}
/** Angka yang bisa disisipkan ke teks yang mengikuti rute. */
export function RouteTokens({ o, set }: { o: TextOverlay; set: SetOverlay }) {
  return <div className="cat-chips" role="group" aria-label="Sisipkan angka rute">{(Object.keys(ROUTE_TOKENS) as RouteToken[]).map((k) => <button key={k} type="button" onClick={() => set({ text: `${o.text} {${k}}`.trim() })}>{ROUTE_TOKENS[k]}</button>)}</div>;
}

export function RouteInspector({ o, set }: { o: ShapeOverlay; set: SetOverlay }) {
  return (
    <>
      <RouteSection o={o} set={set} />
      <Section title="Tampilan">
        <Slider label="Lebar" value={o.width} min={0.1} max={Math.max(1.8, o.width)} step={0.005} mul={100} onChange={(width, f) => set({ width }, f)} />
        <Slider label="Tinggi" value={o.height} min={0.08} max={Math.max(1.8, o.height)} step={0.005} mul={100} onChange={(height, f) => set({ height }, f)} />
        <ColorField label="Jalur yang sudah dilewati" value={o.stroke ?? '#f2b632'} onChange={(stroke, f) => set({ stroke }, f)} />
        <ColorField label="Jalur yang belum" value={o.motifColor} onChange={(motifColor, f) => set({ motifColor }, f)} />
        <Slider label="Tebal garis" value={o.strokeWidth} min={0.002} max={0.03} step={0.0005} mul={1000} onChange={(strokeWidth, f) => set({ strokeWidth }, f)} />
        <Switch label="Kartu di belakangnya" checked={o.fill !== null} onChange={(v) => set({ fill: v ? '#14201f' : null })} />
        {o.fill !== null && <>
          <ColorField label="Warna kartu" value={o.fill} onChange={(fill, f) => set({ fill }, f)} />
          <Slider label="Kepekatan kartu" value={o.fillOpacity} min={0} max={1} mul={100} unit="%" onChange={(fillOpacity, f) => set({ fillOpacity }, f)} />
          <Slider label="Sudut membulat" value={o.radius} min={0} max={0.5} step={0.005} mul={200} unit="%" onChange={(radius, f) => set({ radius }, f)} />
          <Switch label="Bayangan" checked={o.shadow} onChange={(shadow) => set({ shadow })} />
        </>}
      </Section>
    </>
  );
}
