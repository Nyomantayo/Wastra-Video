import { Flag, Pause, Play, Square } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { clock } from '../../lib/format.ts';
import { Button, cx, IconButton } from '../../ui/kit.tsx';
import { cancel, mark, micLevel, pause, resume, stop, useRec } from './session.ts';

/** Digambar langsung ke DOM supaya halamannya tidak dirender ulang tiap frame. */
export function Meter({ win = window }: { win?: Window }) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    let raf = 0, held = 0;
    const draw = () => {
      held = Math.max(micLevel(), held * 0.93);
      if (bar.current) { bar.current.style.width = `${held * 100}%`; bar.current.dataset.hot = held > 0.93 ? '1' : ''; }
      raf = win.requestAnimationFrame(draw);
    };
    raf = win.requestAnimationFrame(draw);
    return () => win.cancelAnimationFrame(raf);
  }, [win]);
  return <div className="meter" role="img" aria-label="Kekuatan suara mikrofon"><i ref={bar} /></div>;
}

/** Waktu dan tombol selama merekam. Dipakai di halaman dan di jendela kecil yang selalu di atas. */
export function Control({ win, small }: { win?: Window; small?: boolean }) {
  const { phase, count, seconds, marks, mic } = useRec(), live = phase === 'rekam';
  if (phase === 'siap') return null;
  if (phase === 'hitung') return (
    <div className={cx('rec-control', small && 'small')} role="status">
      <span className="count num" key={count}>{count || '…'}</span><span className="grow">{count ? 'Bersiap' : 'Menyiapkan perangkat'}</span>
      <Button onClick={cancel}>Batal</Button>
    </div>
  );
  if (phase === 'simpan') return <div className={cx('rec-control', small && 'small')} role="status"><span className="grow">Menyimpan…</span></div>;
  return (
    <div className={cx('rec-control', small && 'small')}>
      <span className="rec-time num" data-live={live || undefined} role="timer" aria-label="Lama rekaman"><i />{clock(seconds, 0)}</span>
      {mic && <Meter win={win} />}
      <span className="row">
        <Button icon={live ? Pause : Play} onClick={live ? pause : resume}>{live ? 'Jeda' : 'Lanjut'}</Button>
        <IconButton icon={Flag} tip={`Tandai saat ini${marks.length ? ` (${marks.length} tanda)` : ''}`} onClick={mark} />
        <Button tone="primary" icon={Square} onClick={stop}>Selesai</Button>
      </span>
    </div>
  );
}
