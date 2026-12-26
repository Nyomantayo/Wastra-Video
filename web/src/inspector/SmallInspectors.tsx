import { List, Trash2 } from 'lucide-react';
import type { CaptionItem, Marker } from '../../../shared/project.ts';
import { LANG_NAME } from '../../../shared/language.ts';
import { player } from '../engine/player.ts';
import { removeSelection } from '../lib/actions.ts';
import { keyText } from '../lib/keymap.ts';
import { clock } from '../lib/format.ts';
import { commit, useEditor } from '../state/editor.ts';
import { setUi } from '../state/ui.ts';
import { Button, IconButton, Segmented, TextField } from '../ui/kit.tsx';

export function CaptionInspector({ c }: { c: CaptionItem }) {
  const second = useEditor((s) => s.project!.captions.second);
  return (
    <>
      <div className="inspector-head"><b className="grow">Teks otomatis</b><IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} /></div>
      <div className="stack" style={{ padding: '0 12px 14px' }}>
        <TextField label="Tulisan" multiline rows={3} max={500} value={c.text} onCommit={(text) => { if (text.trim()) commit([{ op: 'caption.update', id: c.id, patch: { text: text.trim() } }]); }} />
        {second && <TextField label={`Terjemahan ${LANG_NAME[second]}`} placeholder="Belum diterjemahkan" multiline rows={2} max={500} value={c.translation ?? ''} onCommit={(translation) => commit([{ op: 'caption.update', id: c.id, patch: { translation: translation.trim() } }])} />}
        <p className="hint num">Tampil {clock(c.start)} sampai {clock(c.end)}. Geser ujung bloknya di timeline untuk mengubah waktunya.</p>
        <Button icon={List} onClick={() => setUi({ tab: 'captions' })}>Semua teks dan gayanya</Button>
      </div>
    </>
  );
}

export function MarkerInspector({ m }: { m: Marker }) {
  return (
    <>
      <div className="inspector-head"><b className="grow">Penanda</b><IconButton icon={Trash2} tip="Hapus" keys={keyText('remove')} onClick={removeSelection} /></div>
      <div className="stack" style={{ padding: '0 12px 14px' }}>
        <TextField label="Nama" placeholder="Misalnya: Sampai di pantai" value={m.name} max={200} onCommit={(name) => commit([{ op: 'marker.update', id: m.id, patch: { name } }])} />
        <Segmented label="Jenis penanda" value={m.kind} onChange={(kind) => commit([{ op: 'marker.update', id: m.id, patch: { kind } }])} options={[{ value: 'note', label: 'Catatan' }, { value: 'chapter', label: 'Bab YouTube' }]} />
        <p className="hint">{m.kind === 'chapter' ? 'Bab ikut ditulis di deskripsi YouTube, jadi penonton bisa langsung melompat ke bagian ini.' : 'Hanya untukmu. Tidak tampil di video.'}</p>
        <Button size="small" onClick={() => { player.pause(); player.seek(m.t); }}>Lompat ke {clock(m.t)}</Button>
      </div>
    </>
  );
}
