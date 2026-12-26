/** Banding sebelum dan sesudah diwarnai: tombol tahan, garis belah, dan pipet di atas preview. */
import { Columns2, Eye } from 'lucide-react';
import { useEffect, useRef, type PointerEvent } from 'react';
import { clamp } from '../../../../shared/math.ts';
import { track } from '../../ui/drag.ts';
import { IconButton } from '../../ui/kit.tsx';
import { pickAt, resetColor, stopPipette, useColor } from './state.ts';

export function CompareButtons() {
  const split = useColor((s) => s.split), held = useColor((s) => s.held), hold = (on: boolean) => useColor.setState({ held: on });
  useEffect(() => {
    if (!held) return;
    // Jari atau tombol bisa dilepas di luar tombolnya, atau jendelanya kehilangan fokus.
    const off = () => hold(false);
    addEventListener('pointerup', off); addEventListener('blur', off);
    return () => { removeEventListener('pointerup', off); removeEventListener('blur', off); };
  }, [held]);
  // Spasi selalu memutar video, jadi dari keyboard tombol ini ditahan dengan Enter.
  const press = (e: { key: string; preventDefault(): void }, on: boolean) => { if (e.key === 'Enter') { e.preventDefault(); hold(on); } };
  return (
    <>
      <IconButton icon={Eye} tip="Tahan untuk melihat warna aslinya" keys="B" on={held} aria-pressed={held} onPointerDown={(e) => { if (e.button === 0) hold(true); }} onContextMenu={(e) => e.preventDefault()} onKeyDown={(e) => press(e, true)} onKeyUp={(e) => press(e, false)} onBlur={() => hold(false)} />
      <IconButton icon={Columns2} tip={split === null ? 'Bandingkan sebelum dan sesudah' : 'Tutup perbandingan'} on={split !== null} aria-pressed={split !== null} onClick={() => useColor.setState({ split: split === null ? 0.5 : null })} />
    </>
  );
}

/** Lapisan warna di atas preview. */
export function ColorStage() {
  const split = useColor((s) => s.split), held = useColor((s) => s.held), pipette = useColor((s) => s.pipette);
  useEffect(() => resetColor, []);
  return <>{split !== null && !held && <SplitLine at={split} />}{held && <span className="split-tag" style={{ left: 8 }}>Asli</span>}{pipette && <Pipette white={pipette.kind === 'white'} />}</>;
}

function SplitLine({ at }: { at: number }) {
  const ref = useRef<HTMLDivElement>(null), put = (v: number) => useColor.setState({ split: Math.round(clamp(v, 0.02, 0.98) * 1000) / 1000 });
  const down = (e: PointerEvent<HTMLDivElement>) => { e.stopPropagation(); if (e.button !== 0) return; const w = ref.current!.parentElement!.clientWidth; track(e, (dx) => put(at + dx / w), () => {}); };
  return (
    <>
      <span className="split-tag" style={{ right: `calc(${(1 - at) * 100}% + 8px)` }}>Sebelum</span>
      <span className="split-tag" style={{ left: `calc(${at * 100}% + 8px)` }}>Sesudah</span>
      <div ref={ref} className="split-line" style={{ left: `${at * 100}%` }} role="slider" tabIndex={0} aria-label="Garis banding sebelum dan sesudah" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at * 100)} onPointerDown={down} onDoubleClick={(e) => { e.stopPropagation(); put(0.5); }}
        onKeyDown={(e) => { const d = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); put(at + d); }}><i /></div>
    </>
  );
}

function Pipette({ white }: { white: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopPipette(); } };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, []);
  return (
    <div className="pick-layer" onDoubleClick={(e) => e.stopPropagation()} onPointerDown={(e) => { e.stopPropagation(); if (e.button !== 0) return; const r = e.currentTarget.getBoundingClientRect(); pickAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}>
      <div className="pick-help" onPointerDown={(e) => e.stopPropagation()}><span>{white ? 'Klik benda yang aslinya putih atau abu-abu' : 'Klik warna yang ingin diubah'}</span><button type="button" onClick={stopPipette}>{white ? 'Selesai' : 'Batal'} <kbd>Esc</kbd></button></div>
    </div>
  );
}
