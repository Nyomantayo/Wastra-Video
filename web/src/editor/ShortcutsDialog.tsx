import { COMMANDS, KEY_STYLES, useKeyText } from '../lib/keymap.ts';
import { setTimeline, useUi } from '../state/ui.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Segmented } from '../ui/kit.tsx';

/** Gerakan mouse yang tidak terlihat dari tombol mana pun. */
const MOUSE: [string, string][] = [
  ['Pilih beberapa item', 'Ctrl klik'], ['Kotak pilih', 'Seret area kosong'], ['Zoom di posisi kursor', 'Ctrl gulir'], ['Geser isi klip, tepinya tetap', 'Alt seret'], ['Geser sambungan dua klip', 'Seret titik sambung'], ['Pindah lapisan', 'Seret naik atau turun'], ['Playhead menempel ke tepi', 'Shift seret penggaris'],
];
const Row = ({ label, keys }: { label: string; keys: string[] }) => <div><dt>{label}</dt><dd>{keys.map((k, i) => <kbd key={i}>{k}</kbd>)}</dd></div>;

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const style = useUi((s) => s.keys), keys = useKeyText();
  return (
    <Dialog title="Pintasan keyboard" onClose={onClose} wide>
      <div className="row shortcut-style"><span className="grow">Gaya pintasan</span><Segmented label="Gaya pintasan" value={style} options={KEY_STYLES} onChange={(v) => setTimeline({ keys: v })} /></div>
      <p className="hint">Tombol K sekarang untuk berhenti (bersama J dan L). Keyframe pindah ke tombol {keys('key')}.</p>
      <div className="shortcut-groups">
        {COMMANDS.map((g) => <section key={g.group}><h3>{g.group}</h3><dl className="shortcuts">{g.items.map(([id, label]) => <Row key={id} label={label} keys={keys(id).split(' ')} />)}</dl></section>)}
        <section><h3>Dengan mouse di timeline</h3><dl className="shortcuts">{MOUSE.map(([label, how]) => <Row key={label} label={label} keys={[how]} />)}</dl></section>
      </div>
    </Dialog>
  );
}
