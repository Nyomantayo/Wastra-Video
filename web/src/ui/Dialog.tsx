import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { cx, IconButton } from './kit.tsx';
import { openLayer } from './layers.ts';

/** Tanpa onClose, dialog tidak bisa ditutup pengguna. */
export function Dialog({ title, onClose, children, footer, wide }: { title: string; onClose?: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, layer = openLayer();
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (!layer.top()) return;
      // Kolom bertanda data-esc membatalkan isinya sendiri dulu.
      if (e.key === 'Escape' && !(e.target instanceof Element && e.target.closest('[data-esc]'))) { e.stopPropagation(); close.current?.(); }
      if (e.key !== 'Tab' || !ref.current) return;
      // Fokus tetap berputar di dalam dialog.
      const items = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, textarea, a[href], video')];
      const first = items[0], last = items.at(-1);
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); layer.close(); before?.focus?.(); };
  }, []);
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div ref={ref} className={cx('dialog', wide && 'wide')} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={{ outline: 'none' }}>
        <header><h2>{title}</h2>{onClose && <IconButton icon={X} tip="Tutup" onClick={onClose} />}</header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}
