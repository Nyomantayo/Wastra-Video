/** Zoom masuk-keluar halus untuk rekaman layar dan video biasa: satu klik di preview, atau dari klik mouse yang tercatat. */
import { ZoomIn } from 'lucide-react';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { Recording } from '../../../../shared/rekam.ts';
import { spotsFromClicks, ZOOM, zoomKeys, type ZoomSpot } from '../../../../shared/zoom.ts';
import { player } from '../../engine/player.ts';
import { currentClip, useCurrentClip, type Current } from '../../lib/actions.ts';
import { commit } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { Button, Slider } from '../../ui/kit.tsx';
import { More, Tool } from '../common/bits.tsx';
import { toSpot } from '../smart/place.ts';
import { recApi } from './api.ts';

const useZoom = create<{ picking: boolean; fov: number; hold: number }>(() => ({ picking: false, fov: ZOOM.fov, hold: ZOOM.hold }));
const stop = () => useZoom.setState({ picking: false });
const flat = (c: Current | null): c is Current => !!c?.media && !c.is360;
const put = (c: Current, spots: ZoomSpot[], text: string) => {
  const { clip } = c;
  // Lama gerakannya dihitung di layar; pada klip yang dipercepat, jarak di rekamannya lebih panjang.
  commit([{ op: 'clip.update', id: clip.id, patch: { camera: zoomKeys(clip.camera, spots, clip.in, clip.out, ZOOM.ramp * clip.speed) } }]);
  toast(text, { tone: 'success' });
};

export function ZoomTool() {
  const { picking, fov, hold } = useZoom(), c = useCurrentClip(), ok = flat(c), [rec, setRec] = useState<Recording[]>([]);
  useEffect(() => { void recApi.list().then((r) => setRec(r.recordings)).catch(() => {}); return stop; }, []);
  const clicks = ok ? (rec.find((r) => r.media.layar === c.clip.mediaId)?.clicks ?? []).filter((x) => x.t > c.clip.in && x.t < c.clip.out) : [];
  if (!ok && c) return null;
  return (
    <Tool icon={ZoomIn} title="Zoom ke titik" text="Gambar membesar ke tempat yang kamu tunjuk, lalu kembali. Cocok untuk tutorial.">
      {picking ? <Button block onClick={stop}>Batal</Button> : <Button block icon={ZoomIn} disabled={!ok} onClick={() => useZoom.setState({ picking: true })}>Tunjuk titiknya di preview</Button>}
      {clicks.length > 0 && !picking && <Button block onClick={() => { const spots = spotsFromClicks(clicks, c!.clip.out, { fov, hold }); put(c!, spots, `${spots.length} zoom dipasang di tempat kamu mengeklik`); }}>Zoom ke semua klik saat merekam</Button>}
      <More label="Atur zoom">
        <Slider label="Pembesaran" value={100 / fov} min={1.2} max={4} step={0.1} origin={100 / ZOOM.fov} digits={1} unit="×" onChange={(v) => useZoom.setState({ fov: 100 / v })} />
        <Slider label="Lama membesar" value={hold} min={0.5} max={10} step={0.1} origin={ZOOM.hold} digits={1} unit=" dtk" onChange={(v) => useZoom.setState({ hold: v })} />
      </More>
    </Tool>
  );
}

/** Lapisan di atas preview selama menunggu satu klik. */
export function ZoomPicker() {
  const picking = useZoom((s) => s.picking);
  useEffect(() => {
    if (!picking) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [picking]);
  if (!picking) return null;
  return (
    <div className="pick-layer" onDoubleClick={(e) => e.stopPropagation()} onPointerDown={(e) => {
      e.stopPropagation();
      const c = currentClip(), r = e.currentTarget.getBoundingClientRect(), { fov, hold } = useZoom.getState();
      if (e.button !== 0 || !flat(c)) return;
      player.pause();
      const s = toSpot(c, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
      put(c, [{ from: c.source, to: Math.min(c.clip.out, c.source + hold * c.clip.speed), x: 0.5 + s.yaw / 100, y: 0.5 - s.pitch / 100, fov }], 'Zoom dipasang. Putar dari sedikit sebelum titik ini untuk melihatnya.');
      stop();
    }}>
      <div className="pick-help" onPointerDown={(e) => e.stopPropagation()}><span>Klik tempat yang mau diperbesar</span><button type="button" onClick={stop}>Batal <kbd>Esc</kbd></button></div>
    </div>
  );
}
