import { LocateFixed, Rotate3d, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { player } from '../engine/player.ts';
import { describe, FRONT } from '../viewer/sphere.ts';
import { startLook, stopLook } from './audience.ts';

/** Keterangan dan tombol selama mode penonton. Diperbarui langsung tiap frame, tanpa merender ulang React. */
export function LookBar() {
  const say = useRef<HTMLSpanElement>(null), home = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const show = () => {
      const l = player.look;
      if (!l || !say.current || !home.current) return;
      const text = describe(l);
      if (say.current.textContent !== text) say.current.textContent = text;
      home.current.disabled = Math.abs(l.yaw) < 0.5 && Math.abs(l.pitch) < 0.5 && l.fov === FRONT.fov;
    };
    show();
    return player.onFrame(show);
  }, []);
  return (
    <div className="look-bar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Rotate3d size={15} />
      <b>Mode penonton</b>
      <span className="num" ref={say} />
      <button type="button" className="btn small" ref={home} onClick={() => startLook()}><LocateFixed size={14} />Ke depan</button>
      <button type="button" className="btn small" data-keys="Esc" data-tip="Kembali mengedit" onClick={stopLook}><X size={14} />Selesai</button>
    </div>
  );
}
