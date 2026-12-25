import { ArrowLeft, FolderSearch, HardDrive } from 'lucide-react';
import { useState } from 'react';
import { api, type StorageStatus, type StorageTarget } from '../lib/api.ts';
import { bytes } from '../lib/format.ts';
import { refresh } from '../state/app.ts';
import { Button } from '../ui/kit.tsx';

const inside = (path: string, root: string) => path.toLowerCase().startsWith(root.toLowerCase());

/** Memilih folder tujuan, lalu memindahkan data ke sana. `onBack` tidak ada saat tempat penyimpanan lama hilang. */
export function MoveStorage({ storage, onBack }: { storage: StorageStatus; onBack?: () => void }) {
  const [text, setText] = useState(''), [target, setTarget] = useState<StorageTarget | null>(null), [busy, setBusy] = useState<'check' | 'pick' | 'go' | null>(null), [problem, setProblem] = useState('');
  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<void>) => {
    setBusy(kind);
    setProblem('');
    try { await work(); } catch (e) { setProblem((e as Error).message); } finally { setBusy(null); }
  };
  const check = (path: string) => run('check', async () => { setTarget(null); setText(path); const t = await api.checkStorage(path); setTarget(t); setText(t.path); });
  const pick = () => run('pick', async () => { const { path } = await api.pickFolder(); if (path) await check(path); });
  const go = () => run('go', async () => {
    if (target!.state === 'empty' && !storage.missing) { await api.moveStorage(target!.path); onBack?.(); return; }
    await api.useStorage(target!.path);
    await refresh();
    onBack?.();
  });
  const drives = storage.drives.filter((d) => storage.missing || !inside(storage.path, d.root));
  return (
    <div className="stack" style={{ gap: 14 }}>
      {drives.length > 0 && (
        <div className="stack" style={{ gap: 6 }} role="radiogroup" aria-label="Drive tujuan">
          {drives.map((d) => {
            const on = !!target && inside(target.path, d.root);
            return (
              <button key={d.root} type="button" className="option" role="radio" aria-checked={on} disabled={!!busy} onClick={() => void check(d.suggest)}>
                <HardDrive size={18} /><span className="grow"><b>Drive {d.root.slice(0, 1)}</b><span className="hint">{d.suggest}</span></span><span className="hint num">sisa {bytes(d.freeBytes)}</span>
              </button>
            );
          })}
        </div>
      )}
      <label className="stack" style={{ gap: 6 }}>
        <span className="label">{drives.length ? 'Atau folder lain' : 'Folder tujuan'}</span>
        <span className="row">
          <input className="field grow" value={text} placeholder="D:\Wastra Video" spellCheck={false} disabled={!!busy} onChange={(e) => { setText(e.target.value); setTarget(null); setProblem(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) void check(text); }} />
          <Button icon={FolderSearch} busy={busy === 'pick'} disabled={!!busy} onClick={() => void pick()}>Pilih folder</Button>
        </span>
      </label>
      {problem && <p className="note bad" role="alert">{problem}</p>}
      {target && !problem && <p className="note">{explain(target, storage)}</p>}
      <div className="row">
        {onBack && <Button tone="ghost" icon={ArrowLeft} disabled={busy === 'go'} onClick={onBack}>Kembali</Button>}
        <span className="grow" />
        {target ? <Button tone="primary" busy={busy === 'go'} disabled={target.state === 'same'} onClick={() => void go()}>{target.state === 'existing' ? 'Pakai data ini' : storage.missing ? 'Mulai dari kosong di sini' : 'Pindahkan ke sini'}</Button>
          : <Button tone="primary" busy={busy === 'check'} disabled={!text.trim() || !!busy} onClick={() => void check(text)}>Cek folder</Button>}
      </div>
    </div>
  );
}

function explain(t: StorageTarget, s: StorageStatus) {
  if (t.state === 'same') return 'Folder ini yang sekarang dipakai.';
  if (t.state === 'existing') return `${t.path} sudah berisi data Wastra Video (${t.projects} proyek). Aplikasi akan memakai data itu.${s.missing ? '' : ` Data yang sekarang tetap ada di ${s.path}.`}`;
  if (s.missing) return `${t.path} masih kosong. Aplikasi mulai tanpa proyek. Proyek lamamu tetap ada di drive yang belum tersambung.`;
  return `${bytes(t.needBytes)} akan disalin ke ${t.path}, dan isinya dicocokkan satu per satu. Drive itu punya sisa ${bytes(t.freeBytes)}. Data di tempat lama tidak dihapus sampai kamu sendiri yang menghapusnya.`;
}
