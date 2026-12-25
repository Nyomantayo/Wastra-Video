import { Check, ChevronDown, Copy, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from '../../state/ui.ts';
import { Button, cx } from '../../ui/kit.tsx';

/** Pilihan yang jarang dipakai. */
export function More({ label = 'Lainnya', children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="more">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={14} />{label}</button>
      {open && <div className="stack">{children}</div>}
    </div>
  );
}

/** Kartu satu alat: ikon, nama, satu kalimat penjelasan, lalu isinya. */
export function Tool({ icon: Icon, title, text, children, main }: { icon: LucideIcon; title: string; text: ReactNode; children?: ReactNode; main?: boolean }) {
  return (
    <section className={cx('tool', main && 'main')}>
      <header><Icon size={18} strokeWidth={1.8} /><div><h3>{title}</h3><p className="hint">{text}</p></div></header>
      {children}
    </section>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    // Papan klip bisa ditolak browser: pakai cara lama.
    const el = document.createElement('textarea');
    el.value = text;
    document.body.append(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  }
}
export function CopyButton({ text, label = 'Salin' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button size="small" tone="ghost" icon={done ? Check : Copy} disabled={!text} onClick={() => void copyText(text).then((ok) => {
      if (!ok) { toast('Tidak bisa menyalin. Pilih teksnya lalu tekan Ctrl C.', { tone: 'error' }); return; }
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    })}>{done ? 'Tersalin' : label}</Button>
  );
}
