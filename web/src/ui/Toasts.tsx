import { CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { closeToast, useUi } from '../state/ui.ts';
import { cx, IconButton } from './kit.tsx';

const ICONS = { info: Info, success: CircleCheck, error: TriangleAlert };
export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => {
        const Icon = ICONS[t.tone];
        return (
          <div key={t.id} className={cx('toast', t.tone)}>
            <Icon size={16} /><p>{t.text}</p>
            {t.action && <button type="button" className="act" onClick={() => { closeToast(t.id); t.action!.run(); }}>{t.action.label}</button>}
            <IconButton icon={X} size={13} tip="Tutup" onClick={() => closeToast(t.id)} />
          </div>
        );
      })}
    </div>
  );
}
