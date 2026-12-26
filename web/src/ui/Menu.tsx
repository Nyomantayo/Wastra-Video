import { Check, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { cx } from './kit.tsx';
import { openLayer } from './layers.ts';

export type MenuItem = { label: string; icon?: LucideIcon; keys?: string; danger?: boolean; disabled?: boolean; /** pilihan nyala/mati */ on?: boolean; run: () => void } | 'line';
const useMenu = create<{ at: { x: number; y: number } | null; items: MenuItem[] }>(() => ({ at: null, items: [] }));
let opener: HTMLElement | null = null;
/** Fokus kembali ke tempat semula, supaya yang memakai keyboard tidak terlempar ke awal halaman. */
const close = () => { if (!useMenu.getState().at) return; useMenu.setState({ at: null }); if (opener?.isConnected) opener.focus({ preventScroll: true }); opener = null; };

/** Buka menu di posisi kursor, atau di bawah tombol bila dibuka dari tombol. */
export function openMenu(e: { clientX: number; clientY: number; currentTarget: EventTarget & Element; preventDefault(): void; stopPropagation(): void; type: string }, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect(), active = document.activeElement as HTMLElement | null;
  if (!active?.closest('.menu')) opener = active;
  useMenu.setState({ at: e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 4 }, items });
}

export function MenuHost() {
  const { at, items } = useMenu(), ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    if (!at || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(at.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - r.height - 8)) });
    ref.current.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    if (!at) return;
    const layer = openLayer();
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      const list = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])], i = list.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape' || e.key === 'Tab') close();
      else if (e.key === 'Home') list[0]?.focus();
      else if (e.key === 'End') list.at(-1)?.focus();
      else if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus();
      else if (e.key === 'ArrowUp') list[(i - 1 + list.length) % list.length]?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('blur', close);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', close); layer.close(); };
  }, [at]);
  if (!at) return null;
  return (
    <div ref={ref} className="menu" role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((m, i) => m === 'line' ? <hr key={i} /> : (
        <button key={i} type="button" role={m.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={m.on} className={cx(m.danger && 'danger')} disabled={m.disabled} onClick={() => { close(); m.run(); }}>
          {m.icon && <m.icon size={15} />}{m.label}{m.keys && <kbd>{m.keys}</kbd>}{m.on && <Check size={15} className="tick" />}
        </button>
      ))}
    </div>
  );
}
