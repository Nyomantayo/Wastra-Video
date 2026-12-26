import { ArrowUpToLine, LocateFixed, MapPin } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { wrapDeg } from '../../../shared/math.ts';
import type { Overlay, Project } from '../../../shared/project.ts';
import { SHAPE_LABELS } from '../../../shared/shapes.ts';
import { clipsAt, frontAt, fronts, layoutClips, projectDuration, toSourceTime } from '../../../shared/timeline.ts';
import { player } from '../engine/player.ts';
import { clock } from '../lib/format.ts';
import { getMedia } from '../state/app.ts';
import { commit, useEditor } from '../state/editor.ts';
import { toast } from '../state/ui.ts';
import { track } from '../ui/drag.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Button, Spinner } from '../ui/kit.tsx';
import { describe, FRONT, Sphere, turn, zoom, type Look } from './sphere.ts';

const label = (o: Overlay) => (o.type === 'text' ? `“${o.text.length > 18 ? `${o.text.slice(0, 17)}…` : o.text}”` : o.type === 'shape' ? SHAPE_LABELS[o.shape] : getMedia(o.mediaId)?.name ?? (o.type === 'image' ? 'Gambar' : 'Video kecil'));

const at = (p: Project, t: number) => p.overlays.filter((o) => t >= o.start && t < o.start + o.duration);
/** Mulai dari posisi putar; bila logo atau teksnya baru masuk (masih tembus pandang), langsung ke saat sudah terlihat penuh. */
const opening = (p: Project, end: number, id: string | null) => {
  const t = Math.min(player.time, end), all = at(p, t), o = all.find((x) => x.id === id) ?? all.find((x) => x.type === 'image') ?? all[0];
  return o && t - o.start < 1 ? Math.min(end, o.start + Math.min(1, o.duration / 2)) : t;
};

/**
 * Melihat video 360 seperti penonton: pandangan bebas diputar tanpa mengubah proyek. Gambarnya dibuat mesin ekspor,
 * jadi letak logo dan teks sama persis dengan hasil unggahan.
 */
export function ViewerDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), selected = useEditor((s) => (s.selection?.kind === 'overlay' ? s.selection.id : null));
  const total = projectDuration(project), end = Math.max(0, total - 1 / project.canvas.fps), [t, setT] = useState(() => opening(project, end, selected)), [look, setLook] = useState<Look>(FRONT);
  const [busy, setBusy] = useState(true), [error, setError] = useState(''), [chosen, setChosen] = useState(selected), canvas = useRef<HTMLCanvasElement>(null), sphere = useRef<Sphere | null>(null), now = useRef(look);
  now.current = look;
  const visible = at(project, t), o = visible.find((x) => x.id === chosen) ?? visible.find((x) => x.type === 'image') ?? visible[0];

  useEffect(() => {
    player.pause();
    const c = canvas.current!, size = () => { const r = c.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1); c.width = Math.max(2, Math.round(r.width * k)); c.height = Math.max(2, Math.round(r.height * k)); sphere.current?.draw(now.current); };
    try { sphere.current = new Sphere(c); } catch (e) { setError((e as Error).message); return; }
    size();
    c.focus({ preventScroll: true });
    const watch = new ResizeObserver(size), wheel = (e: WheelEvent) => { e.preventDefault(); setLook((l) => zoom(l, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY)); };
    watch.observe(c);
    c.addEventListener('wheel', wheel, { passive: false });
    return () => { watch.disconnect(); c.removeEventListener('wheel', wheel); sphere.current?.free(); sphere.current = null; };
  }, []);
  useEffect(() => { if (!busy || sphere.current) sphere.current?.draw(look); }, [look]);
  useEffect(() => {
    const stop = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => void (async () => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/frame?mode=360&w=3840&t=${t.toFixed(4)}&rev=${project.rev}`, { signal: stop.signal });
        if (!res.ok) throw new Error((await res.json()).error);
        const image = await createImageBitmap(await res.blob());
        if (stop.signal.aborted || !sphere.current) return;
        sphere.current.set(image);
        image.close();
        sphere.current.draw(now.current);
        setError('');
        setBusy(false);
      } catch (e) { if (!stop.signal.aborted) { setError((e as Error).message); setBusy(false); } }
    })(), 180);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [project.id, project.rev, t]);

  const down = (e: PointerEvent) => { if (e.button !== 0) return; const from = look, w = canvas.current!.getBoundingClientRect().width; track(e, (dx, dy) => setLook(turn(from, dx, dy, w)), () => {}); };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
    if (!step) return;
    e.preventDefault();
    setLook((l) => ({ ...l, yaw: wrapDeg(l.yaw + step[0]!), pitch: Math.max(-90, Math.min(90, l.pitch + step[1]!)) }));
  };
  const place = () => {
    const here = clipsAt(layoutClips(project.clips), t).to;
    if (!o || !here || !getMedia(here.clip.mediaId)?.is360) { toast('Arah hanya bisa dipilih di atas rekaman 360.'); return; }
    const yaw = Math.round((look.yaw + frontAt(here.clip, fronts(project.clips).get(here.clip.id)!, toSourceTime(here, t))) * 100) / 100, others = project.clips.some((c) => c.mediaId !== here.clip.mediaId);
    if (commit([{ op: 'overlay.update', id: o.id, patch: { x: 0.5, y: 0.5, anchor: { clipId: here.clip.id, keys: [{ t: toSourceTime(here, t), yaw, pitch: Math.round(look.pitch * 100) / 100 }] } } }])) toast(`${label(o)} sekarang ada di arah ini.${others ? ' Hanya tampil di klip dari rekaman yang sama.' : ''}`);
  };
  const front = () => { if (o && commit([{ op: 'overlay.update', id: o.id, patch: { x: 0.5, y: 0.5, anchor: null } }])) { setLook(FRONT); toast(`${label(o)} kembali ke depan.`); } };
  return (
    <Dialog wide title="Coba sebagai penonton" onClose={onClose} footer={<>
      {o ? <>
        {visible.length > 1 ? <select className="field" style={{ width: 'auto', maxWidth: 190 }} aria-label="Yang dipindah" value={o.id} onChange={(e) => setChosen(e.target.value)}>{visible.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>)}</select> : <span className="ellipsis" style={{ alignSelf: 'center', maxWidth: 190 }}>{label(o)}</span>}
        <span className="grow" />
        {o.anchor && <Button icon={ArrowUpToLine} onClick={front}>Taruh lagi di depan</Button>}
        <Button tone="primary" icon={MapPin} onClick={place}>Taruh di arah ini</Button>
      </> : <span className="grow hint" style={{ alignSelf: 'center' }}>Tidak ada gambar atau teks di detik ini.</span>}
    </>}>
      <div className="stack">
        <p className="hint">Seret untuk menoleh, seperti menggerakkan layar di YouTube. Gambar dan teks tetap di tempatnya, jadi hilang saat kamu menoleh dan terlihat lagi saat kamu kembali.</p>
        <div className="sphere">
          <canvas ref={canvas} tabIndex={0} aria-label="Video 360. Seret atau pakai tombol panah untuk menoleh." onPointerDown={down} onKeyDown={key} />
          <span className="sphere-say num">{describe(look)}</span>
          {(look.yaw !== 0 || look.pitch !== 0) && <button type="button" className="btn small sphere-home" onClick={() => setLook(FRONT)}><LocateFixed size={14} />Kembali ke depan</button>}
          {busy && <span className="sphere-busy"><Spinner size={18} /></span>}
          {error && <p className="note warn sphere-error">{error}</p>}
        </div>
        <label className="sphere-time"><span className="num">{clock(t)}</span><input type="range" aria-label="Waktu" min={0} max={end} step={0.05} value={t} style={{ '--lo': '0%', '--hi': `${end ? (t / end) * 100 : 0}%` } as React.CSSProperties} onChange={(e) => setT(Number(e.target.value))} /><span className="num">{clock(total)}</span></label>
      </div>
    </Dialog>
  );
}
