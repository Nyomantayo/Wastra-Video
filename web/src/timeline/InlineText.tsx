import { useEffect, useRef } from 'react';

/** Kolom isian di atas blok timeline. Enter atau klik di luar menyimpan, Esc membatalkan (null). */
export function InlineText({ label, value, max, placeholder, onDone }: { label: string; value: string; max: number; placeholder?: string; onDone: (text: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null), closed = useRef(false);
  const finish = (text: string | null) => { if (!closed.current) { closed.current = true; onDone(text); } };
  useEffect(() => { ref.current!.focus(); ref.current!.select(); }, []);
  return (
    <input ref={ref} className="inline-text" aria-label={label} placeholder={placeholder} defaultValue={value} maxLength={max} spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value.trim())}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(e.currentTarget.value.trim()); if (e.key === 'Escape') finish(null); }} />
  );
}
