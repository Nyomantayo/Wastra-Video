import { SHORTCUTS } from '../lib/shortcuts.ts';
import { Dialog } from '../ui/Dialog.tsx';

export const ShortcutsDialog = ({ onClose }: { onClose: () => void }) => (
  <Dialog title="Pintasan keyboard" onClose={onClose}>
    <dl className="shortcuts">
      {SHORTCUTS.map((s) => <div key={s.keys}><dt>{s.label}</dt><dd>{s.keys.split(' ').map((k) => <kbd key={k}>{k}</kbd>)}</dd></div>)}
    </dl>
  </Dialog>
);
