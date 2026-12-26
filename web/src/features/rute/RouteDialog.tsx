import { FileUp, MapPinned, Route as RouteIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { newId } from '../../../../shared/ops.ts';
import type { Pen } from '../../../../shared/pen.ts';
import { ShapeOverlay, type Route } from '../../../../shared/project.ts';
import { drawRoute, planOf } from '../../../../shared/route-map.ts';
import { coverOf, ROUTE_PARTS, routeAt, routeKm, routeOverlays, spansOf, type RoutePart } from '../../../../shared/route.ts';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { getMedia } from '../../state/app.ts';
import { commit, select, useEditor } from '../../state/editor.ts';
import { toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Options, Switch } from '../../ui/kit.tsx';
import { addRouteFile, addRouteFrom, findGps } from './api.ts';
import './rute.css';

const number = (v: number, digits = 0) => v.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const long = (s: number) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} jam ${m} menit` : `${m} menit`; };
export const summary = (r: Route) => { const last = r.points.at(-1)!; return [`${number(routeKm(r), 1)} km`, r.start === null ? '' : long(last[0]), last[3] === null ? '' : `menanjak ${number(last[6])} m`, r.places.length ? `${r.places.length} nama tempat` : ''].filter(Boolean).join(', '); };
/** Keterangan kecocokan jam; `bad` = perlu diatur sendiri. */
export function syncNote(r: Route, clips: Parameters<typeof spansOf>[0]): { bad: boolean; text: ReactNode } {
  if (r.start === null) return { bad: false, text: 'Jejak ini digambar di peta, jadi tidak punya jam. Titiknya berjalan merata selama petanya tampil.' };
  const c = coverOf(r, spansOf(clips, getMedia));
  if (c === null) return { bad: true, text: 'Rekaman di timeline tidak menyimpan jam, jadi titiknya berjalan merata selama petanya tampil.' };
  if (c < 0.02) return { bad: true, text: 'Jam rekaman tidak ada yang cocok dengan jam jejak ini. Mungkin direkam di hari lain. Kamu masih bisa mencocokkannya sendiri setelah dipasang.' };
  return { bad: c < 0.9, text: `${c < 0.9 ? `Baru ${Math.round(c * 100)}% rekaman yang jamnya masuk ke jejak ini.` : 'Jam rekaman cocok dengan jejak ini.'}${Math.abs(r.offset) >= 1800 ? ` Jam kamera berbeda ${number(Math.abs(r.offset) / 3600, r.offset % 3600 ? 1 : 0)} jam dari GPS, dan sudah disesuaikan.` : ''}` };
}

function Picture({ route }: { route: Route }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, ctx = c.getContext('2d')!, S = c.width, o = ShapeOverlay.parse({ type: 'shape', shape: 'route', id: 'x', start: 0, duration: 5, width: 1, height: 1, fill: '#14201f', motifColor: '#ffffff', stroke: '#f2b632', strokeWidth: 0.016 });
    ctx.clearRect(0, 0, S, S); ctx.save(); ctx.translate(S / 2, S / 2);
    drawRoute(ctx as unknown as Pen, o, S, route, planOf(o, route, S, S), routeAt(route, 5, routeKm(route) * 0.62), 1);
    ctx.restore();
  }, [route]);
  return <canvas ref={ref} width={480} height={480} aria-label={`Peta ${route.name}`} />;
}

export function RouteDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), [id, setId] = useState(project.routes.at(-1)?.id ?? ''), [busy, setBusy] = useState(false), [gps, setGps] = useState<{ mediaId: string; name: string }[]>([]), file = useRef<HTMLInputElement>(null);
  const route = project.routes.find((r) => r.id === id) ?? null, [by, setBy] = useState<'clock' | 'even'>('clock'), [parts, setParts] = useState<RoutePart[]>(['map', 'jarak']);
  useEffect(() => { let on = true; findGps().then((r) => { if (on) setGps(r.media); }, () => {}); return () => { on = false; }; }, []);
  const note = useMemo(() => route && syncNote(route, project.clips), [route, project.clips]), timed = !!route && route.start !== null && !!spansOf(project.clips, getMedia).length, high = route?.points[0]![3] != null;
  const take = async (load: () => Promise<{ id: string; climb: number | null; seconds: number | null }>) => { setBusy(true); try { const r = await load(); setId(r.id); setParts(['map', 'jarak', ...(r.seconds !== null ? ['kecepatan' as const] : []), ...(r.climb !== null ? ['tinggi' as const] : [])]); } catch (e) { toastError(e); } finally { setBusy(false); } };
  const can = (p: RoutePart) => (p === 'profile' || p === 'tinggi' || p === 'naik' ? high : p === 'kecepatan' || p === 'jam' ? route?.start !== null : p === 'tempat' ? !!route?.places.length : true), chosen = (Object.keys(ROUTE_PARTS) as RoutePart[]).filter((p) => parts.includes(p) && can(p));
  const add = () => {
    const total = projectDuration(project), follow = by === 'clock' && timed, start = follow ? 0 : Math.min(player.time, Math.max(0, total - 1)), group = newId('grp');
    const made = routeOverlays(project.canvas, { id, by: follow ? 'clock' : 'even' }, chosen, { start, duration: follow ? Math.max(1, total) : Math.min(8, Math.max(1, total - start || 8)), group }).map((o) => ({ ...o, id: newId('ovl') }));
    if (commit(made.map((overlay) => ({ op: 'overlay.add' as const, overlay })))) { select({ kind: 'overlay', id: made[0]!.id }); onClose(); }
  };
  return (
    <Dialog title="Peta rute perjalanan" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" icon={RouteIcon} disabled={!route || !chosen.length} onClick={add}>Pasang di video</Button></>}>
      <input ref={file} type="file" accept=".gpx,.kml,.kmz,.fit" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(() => addRouteFile(f)); }} />
      <div className="route-dialog">
        <div className="stack">
          {project.routes.length > 0 && <div className="cat-chips" role="group" aria-label="Rute">{project.routes.map((r) => <button key={r.id} type="button" aria-pressed={r.id === id} onClick={() => setId(r.id)}>{r.name}</button>)}</div>}
          <div className="row"><Button icon={FileUp} busy={busy} tone={route ? undefined : 'primary'} onClick={() => file.current?.click()}>{route ? 'Tambah file lain' : 'Pilih file GPX atau KML'}</Button></div>
          {gps.map((g) => <Button key={g.mediaId} icon={MapPinned} busy={busy} onClick={() => void take(() => addRouteFrom(g.mediaId))}>Pakai GPS dari {g.name}</Button>)}
          {!route && <p className="hint">Jejak GPX bisa diekspor dari Strava, Garmin, Komoot, atau aplikasi perekam jejak di ponsel. Belum punya? Gambar jalurnya di Google My Maps, lalu ekspor sebagai KML. Filenya dibaca di komputermu saja.</p>}
          {route && <>
            <p>{summary(route)}</p>
            {note && <p className={note.bad ? 'note bad' : 'hint'} role="status">{note.text}</p>}
            {timed && <Options label="Gerak titiknya" value={by} onChange={setBy} options={[{ value: 'clock', label: 'Ikuti rekaman', hint: 'Titik dan angkanya sesuai tempat saat adegan itu direkam' }, { value: 'even', label: 'Tampilkan seluruh rute', hint: 'Dari awal sampai akhir dalam 8 detik, cocok untuk pembuka' }]} />}
            <div className="stack" role="group" aria-label="Yang ditampilkan">{(Object.keys(ROUTE_PARTS) as RoutePart[]).filter(can).map((p) => <Switch key={p} label={ROUTE_PARTS[p]} checked={parts.includes(p)} onChange={(v) => setParts(v ? [...parts, p] : parts.filter((x) => x !== p))} />)}</div>
          </>}
        </div>
        {route ? <Picture route={route} /> : <div className="route-empty" aria-hidden><RouteIcon size={40} /></div>}
      </div>
    </Dialog>
  );
}
