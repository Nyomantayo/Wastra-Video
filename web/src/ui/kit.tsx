/** Komponen dasar antarmuka. */
import { ChevronDown, LoaderCircle, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { clamp } from '../../../shared/math.ts';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;
export function Button({ icon: Icon, tone, size, block, busy, className, children, ...p }: ButtonProps & { icon?: LucideIcon; tone?: 'primary' | 'ghost' | 'danger'; size?: 'small' | 'big'; block?: boolean; busy?: boolean }) {
  return (
    <button type="button" className={cx('btn', tone, size, block && 'block', className)} {...p} disabled={busy || p.disabled}>
      {busy ? <Spinner /> : Icon && <Icon size={size === 'small' ? 14 : 16} />}
      {children}
    </button>
  );
}
/** Tombol ikon; `tip` sekaligus menjadi nama untuk pembaca layar. */
export function IconButton({ icon: Icon, tip, keys, on, size = 16, className, ...p }: ButtonProps & { icon: LucideIcon; tip: string; keys?: string; on?: boolean; size?: number }) {
  return (
    <button type="button" className={cx('icon-btn', on && 'on', className)} aria-label={tip} aria-pressed={on} data-tip={tip} data-keys={keys} {...p}>
      <Icon size={size} />
    </button>
  );
}
export const Spinner = ({ size = 15 }: { size?: number }) => <LoaderCircle size={size} className="spin" aria-hidden />;

/**
 * Akhir geseran sebuah pengatur. "change" tidak dikirim browser bila nilainya kembali ke semula, padahal draft-nya sudah terpasang:
 * tanpa pemeriksaan saat dilepas, layar menampilkan perubahan yang tidak pernah tersimpan.
 */
function finishing(el: HTMLInputElement, moving: { current: boolean }, final: () => void) {
  const done = () => { moving.current = false; final(); }, released = () => { setTimeout(() => { if (moving.current && el.isConnected) done(); }, 30); };
  el.addEventListener('change', done);
  for (const n of ['pointerup', 'pointercancel', 'blur']) el.addEventListener(n, released);
  return () => { el.removeEventListener('change', done); for (const n of ['pointerup', 'pointercancel', 'blur']) el.removeEventListener(n, released); };
}

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** nilai awal: klik dua kali pada nama untuk kembali ke sini; batang terisi mulai dari titik ini */
  origin?: number;
  /** pengali tampilan, mis. 100 untuk persen */
  mul?: number;
  digits?: number;
  unit?: string;
  hint?: string;
  disabled?: boolean;
  /** tampilan & pembacaan angka khusus, mis. skala logaritmik */
  format?: { show: (v: number) => string; parse: (n: number) => number };
  /** final = pointer dilepas atau angka selesai diketik */
  onChange: (value: number, final: boolean) => void;
}
export function Slider({ label, value: given, min, max, step = 0.01, origin, mul = 1, digits = 0, unit = '', hint, disabled, format, onChange }: SliderProps) {
  const id = useId(), range = useRef<HTMLInputElement>(null), latest = useRef(onChange), moving = useRef(false);
  latest.current = onChange;
  const [text, setText] = useState<string | null>(null), [held, setHeld] = useState<{ from: number; to: number } | null>(null);
  // Pemakai yang baru menyimpan saat dilepas tidak mengubah nilainya selama digeser; tanpa ini React mengembalikan tuasnya terus.
  const value = held?.from === given ? held.to : given;
  // Peristiwa "change" bawaan browser hanya terjadi saat geseran selesai; onChange React terjadi terus-menerus.
  useEffect(() => {
    const el = range.current!;
    return finishing(el, moving, () => { latest.current(Number(el.value), true); setHeld(null); });
  }, []);
  const pos = (v: number) => `${clamp((v - min) / (max - min), 0, 1) * 100}%`;
  const from = origin === undefined || origin <= min ? min : origin;
  const plain = (v: number) => (v * mul).toFixed(digits).replace('.', ',');
  const shown = format ? format.show(value) : `${plain(value)}${unit}`;
  const apply = () => {
    if (text === null) return;
    const n = parseFloat(text.replace(',', '.'));
    setText(null);
    if (Number.isFinite(n)) onChange(clamp(format ? format.parse(n) : n / mul, min, max), true);
  };
  return (
    <div className="slider">
      <label className="name" htmlFor={id} data-tip={hint} onDoubleClick={() => origin !== undefined && onChange(origin, true)}>{label}</label>
      <input
        ref={range} id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        style={{ '--lo': pos(Math.min(from, value)), '--hi': pos(Math.max(from, value)) } as CSSProperties}
        onChange={(e) => { const to = Number(e.target.value); moving.current = true; setHeld({ from: held?.from ?? given, to }); onChange(to, false); }}
      />
      <input
        className="val" aria-label={`${label}, angka`} inputMode="decimal" disabled={disabled} value={text ?? shown}
        onFocus={(e) => { setText(format ? format.show(value).replace(/[^\d,.-]/g, '') : plain(value)); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
        onChange={(e) => setText(e.target.value)} onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { setText(null); const el = e.currentTarget; requestAnimationFrame(() => el.blur()); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const inc = Math.max(step, 10 ** -digits / mul) * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1), next = clamp(value + inc, min, max);
            setText(format ? format.show(next).replace(/[^\d,.-]/g, '') : plain(next));
            onChange(next, true);
          }
        }}
      />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T | null; label: string; options: readonly { value: T; label?: ReactNode; icon?: LucideIcon; tip?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} data-tip={o.tip} aria-label={o.label ? undefined : o.tip} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon size={15} />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span className="grow">{label}{hint && <span className="hint" style={{ display: 'block' }}>{hint}</span>}</span>
      <span className="knob" />
    </button>
  );
}

export function Options<T extends string>({ value, options, onChange, label }: { value: T; label: string; options: readonly { value: T; label: string; hint: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="stack" style={{ gap: 6 }} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="option" role="radio" aria-checked={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          <span className="radio" /><span className="grow"><b>{o.label}</b><span className="hint">{o.hint}</span></span>
        </button>
      ))}
    </div>
  );
}

export const COLORS = ['#ffffff', '#101314', '#f2b632', '#e8553f', '#2f9e8f', '#3d7fc4', '#f4e9d8', '#7a8a56'];
/** Pemilih warna: perubahan dikirim sebagai draft selama dialog warna terbuka, lalu final saat ditutup. */
export function ColorField({ value, onChange, label, swatches = COLORS }: { value: string; onChange: (v: string, final: boolean) => void; label: string; swatches?: string[] }) {
  const ref = useRef<HTMLInputElement>(null), latest = useRef(onChange), moving = useRef(false), [text, setText] = useState<string | null>(null);
  latest.current = onChange;
  useEffect(() => {
    const el = ref.current!;
    return finishing(el, moving, () => latest.current(el.value, true));
  }, []);
  const apply = () => {
    if (text === null) return;
    const hex = text.trim().replace(/^#?/, '#').toLowerCase();
    setText(null);
    if (/^#[0-9a-f]{6}$/.test(hex)) onChange(hex, true);
  };
  return (
    <div className="stack" style={{ gap: 7 }}>
      <div className="color">
        <input ref={ref} type="color" aria-label={label} value={value} onChange={(e) => { moving.current = true; onChange(e.target.value, false); }} />
        <span className="grow label">{label}</span>
        <input className="field num" style={{ width: 82 }} aria-label={`${label}, kode hex`} value={text ?? value} onFocus={() => setText(value)} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </div>
      <div className="swatches">
        {swatches.map((c) => <button key={c} type="button" className="swatch" style={{ background: c }} aria-label={`Warna ${c}`} aria-pressed={c === value} onClick={() => onChange(c, true)} />)}
      </div>
    </div>
  );
}

export function Section({ title, aside, children, open: initial = true }: { title: string; aside?: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="section">
      <button type="button" className="head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown size={14} />{title}{aside !== undefined && <span className="aside num">{aside}</span>}
      </button>
      {open && <div className="content">{children}</div>}
    </section>
  );
}

export const Progress = ({ value, error }: { value: number; error?: boolean }) => (
  <div className={cx('bar', error && 'error')} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}><i style={{ width: `${Math.max(2, value * 100)}%` }} /></div>
);

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return <div className="empty"><Icon size={26} strokeWidth={1.5} /><b>{title}</b>{children}</div>;
}

/** permintaan fokus terakhir yang sudah dilayani */
let focusDone = 0;
/** Kolom teks yang menyimpan saat selesai diketik; draft dikirim tiap ketikan supaya hasilnya langsung terlihat. */
export function TextField({ value, onCommit, onDraft, label, placeholder, multiline, rows = 3, focusKey, max }: { value: string; onCommit: (v: string) => void; onDraft?: (v: string) => void; label: string; placeholder?: string; multiline?: boolean; rows?: number; focusKey?: number; max?: number }) {
  const [text, setText] = useState<string | null>(null), ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null), timer = useRef(0);
  const pending = useRef<string | null>(null), save = useRef(onCommit);
  save.current = onCommit;
  useEffect(() => {
    if (focusKey === undefined || focusKey <= focusDone) return;
    focusDone = focusKey;
    ref.current?.focus();
    ref.current?.select();
  }, [focusKey]);
  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current !== null) { const v = pending.current; pending.current = null; save.current(v); }
  };
  useEffect(() => flush, []);
  const props = {
    ref, className: 'field', 'aria-label': label, placeholder, maxLength: max, value: text ?? value,
    onFocus: () => setText(value),
    onChange: (e: { target: { value: string } }) => {
      const v = e.target.value;
      setText(v);
      onDraft?.(v);
      pending.current = v;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 900);
    },
    onBlur: () => { flush(); setText(null); },
  };
  return multiline
    ? <textarea {...props} rows={rows} />
    : <input {...props} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}
