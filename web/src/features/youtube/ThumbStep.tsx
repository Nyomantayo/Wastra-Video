import { Download, Images, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cameraAt, maxFov } from '../../../../shared/camera.ts';
import { clamp } from '../../../../shared/math.ts';
import { projectDuration } from '../../../../shared/timeline.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { cleanCamera } from '../../lib/camera-edit.ts';
import { bytes, clock } from '../../lib/format.ts';
import { dragCamera } from '../../preview/look.ts';
import { useEditor } from '../../state/editor.ts';
import { track } from '../../ui/drag.ts';
import { Button, cx, Slider, Spinner } from '../../ui/kit.tsx';
import { v2, type ThumbStyle } from '../common/api.ts';
import { Problem } from '../common/tasks.tsx';
import { setDraftOf, useDraft, type Look } from './draft.ts';

const STYLES: { value: ThumbStyle; label: string }[] = [{ value: 'tebal', label: 'Tebal' }, { value: 'kotak', label: 'Kotak' }, { value: 'bersih', label: 'Bersih' }, { value: 'tanpa', label: 'Tanpa tulisan' }];

export function ThumbStep() {
  const [d, set] = useDraft(), project = useEditor((s) => s.project!), total = projectDuration(project), t = clamp(d.thumbAt ?? player.time, 0, Math.max(0, total - 0.05));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [live, setLive] = useState<Look | null>(null), [grab, setGrab] = useState(false), seq = useRef(0);
  const c = currentClip(t, player.layout), is360 = !!c?.is360, base: Look | null = c?.is360 ? cleanCamera(cameraAt(c.clip.camera, c.source)) : null, look = live ?? d.look ?? base;
  const request = JSON.stringify({ t: Math.round(t * 1000) / 1000, title: d.thumbStyle === 'tanpa' ? '' : d.thumbText.trim(), style: d.thumbStyle, ...(is360 && d.look) });
  const [made, setMade] = useState<string | null>(null), [stamp, setStamp] = useState(0);
  // Nama berkasnya selalu sama, jadi alamatnya diberi tanda supaya browser tidak memakai gambar lama.
  const url = d.thumb && `${d.thumb.url}?v=${stamp}`;
  const make = async () => {
    const n = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const { title, ...rest } = JSON.parse(request);
      const thumb = await v2.thumbnail(project.id, { ...rest, ...(title && { title }) });
      if (n !== seq.current) return;
      setDraftOf(project.id, { thumb });
      setMade(request);
      setStamp(Date.now());
    } catch (e) { if (n === seq.current) setError(e instanceof Error ? e.message : String(e)); } finally { if (n === seq.current) setBusy(false); }
  };
  // Sampul digambar ulang oleh server sesaat setelah pilihan berhenti berubah.
  useEffect(() => { if (made === request) return; const timer = setTimeout(() => void make(), made === null ? 0 : 500); return () => clearTimeout(timer); }, [request]);
  const turn = (e: PointerEvent<HTMLDivElement>) => {
    if (!is360 || !look || e.button !== 0) return;
    const from = { ...look, roll: 0 }, w = e.currentTarget.clientWidth;
    let next: Look = look;
    setGrab(true);
    track(e, (dx, dy) => { next = { ...look, ...dragCamera(from, dx, dy, w) }; setLive(next); }, (moved) => { setGrab(false); setLive(null); if (moved) { const { yaw, pitch, fov, lens } = cleanCamera({ ...next, roll: 0 }); set({ look: { yaw, pitch, fov, lens } }); } });
  };
  const view = (l: Look) => `/api/media/${encodeURIComponent(c!.media!.id)}/frame?${new URLSearchParams({ t: String(c!.source), yaw: String(l.yaw), pitch: String(l.pitch), fov: String(l.fov), lens: String(l.lens), stab: c!.clip.stabilization, w: '640', h: '360' })}`;
  return (
    <div className="thumb-step">
      <div className="stack">
        <div className={cx('thumb-view', is360 && 'look', grab && 'grab')} onPointerDown={turn} data-tip={is360 && !grab ? 'Seret untuk memutar pandangan' : undefined}>
          {grab && look && c?.media ? <LookPreview src={view(look)} /> : url && stamp > 0 && <img src={url} alt="Sampul video" draggable={false} />}
          {busy && <span className="wait"><Spinner size={20} />Menggambar sampul</span>}
        </div>
        <Slider label="Ambil dari detik ke" value={t} min={0} max={Math.max(0.1, total)} step={0.1} digits={1} onChange={(thumbAt) => set({ thumbAt, look: null })} />
        {is360 && base && look && <div className="row" style={{ alignItems: 'end' }}><div className="grow"><Slider label="Lebar pandangan" value={look.fov} min={35} max={Math.min(150, maxFov(look.lens))} step={1} unit="°" onChange={(fov, final) => { if (final) { setLive(null); set({ look: { ...look, fov } }); } else setLive({ ...look, fov }); }} /></div>{d.look && <Button size="small" tone="ghost" icon={RotateCcw} onClick={() => set({ look: null })}>Seperti di video</Button>}</div>}
        {error && <Problem text={error} onRetry={() => void make()} />}
      </div>
      <div className="stack">
        <label className="stack" style={{ gap: 7 }}><span className="label">Tulisan di sampul</span><textarea className="field" rows={2} maxLength={60} placeholder="Contoh: Air terjun tersembunyi" value={d.thumbText} disabled={d.thumbStyle === 'tanpa'} onChange={(e) => set({ thumbText: e.target.value.replace(/\n/g, ' ') })} /></label>
        <p className="hint">Tiga sampai lima kata paling mudah dibaca di layar HP.</p>
        <span className="label">Gaya tulisan</span>
        <div className="chip-grid two" role="group" aria-label="Gaya tulisan">{STYLES.map((s) => <button key={s.value} type="button" aria-pressed={d.thumbStyle === s.value} onClick={() => set({ thumbStyle: s.value })}>{s.label}</button>)}</div>
        {d.thumb && !error && <>
          <a className="btn block" href={url!} download={d.thumb.file}><Download size={16} />Unduh sampul</a>
          <p className="hint"><Images size={12} style={{ verticalAlign: -2 }} /> Sudah tersimpan di folder hasil sebagai {d.thumb.file} ({bytes(d.thumb.size)}), diambil dari {clock(t)}.</p>
        </>}
      </div>
    </div>
  );
}

/** Selama diseret hanya gambar terakhir yang diminta, supaya server tidak kebanjiran. */
function LookPreview({ src }: { src: string }) {
  const [shown, setShown] = useState<string | null>(null), wanted = useRef(src), loading = useRef(false);
  wanted.current = src;
  useEffect(() => {
    if (loading.current) return;
    const load = () => {
      const url = wanted.current, img = new Image();
      loading.current = true;
      img.onload = img.onerror = () => { loading.current = false; setShown(url); if (wanted.current !== url) load(); };
      img.src = url;
    };
    load();
  }, [src]);
  return shown ? <img src={shown} alt="" draggable={false} /> : null;
}
