import { Download, Wrench, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from '../../state/app.ts';
import { setUi, useUi } from '../../state/ui.ts';
import { Button, IconButton } from '../../ui/kit.tsx';
import { greeted, loadUpdate, skipped, useSetup } from './setup.ts';

/** Di halaman depan: sambutan pertama, pengingat bila ada yang belum terpasang, dan kabar versi baru. */
export function HomeNotice() {
  const health = useApp((s) => s.health), projects = useApp((s) => s.projects), missing = useApp((s) => !!s.storage?.missing), dialog = useUi((s) => s.dialog), latest = useSetup((s) => s.update?.latest), [hidden, setHidden] = useState(() => skipped.get());
  const problem = !health ? null : health.ffmpeg === 'missing' ? 'FFmpeg belum terpasang, jadi rekaman belum bisa dimasukkan dan diekspor.' : health.ffmpeg === 'broken' ? 'FFmpeg di komputer ini tidak cocok, jadi ekspor bisa gagal.' : !health.gpu.opencl ? 'Kartu grafis belum bisa dipakai, jadi video belum bisa diekspor.' : null;
  useEffect(() => { loadUpdate(); }, []);
  useEffect(() => {
    // Pemakai lama yang komputernya sudah siap tidak perlu disambut.
    if (health && projects && !missing && !dialog && !greeted.get() && (problem || !projects.length)) setUi({ dialog: 'setup' });
  }, [health, projects, missing, dialog, problem]);
  return (
    <>
      {problem && <div className="home-notice bad" role="status"><Wrench size={17} /><p>{problem}</p><Button size="small" tone="primary" onClick={() => setUi({ dialog: 'setup' })}>Bereskan</Button></div>}
      {latest && hidden !== latest.version && (
        <div className="home-notice" role="status"><Download size={17} /><p>Wastra Video {latest.version} sudah ada. <a href={latest.url} target="_blank" rel="noreferrer">Lihat dan unduh</a></p><IconButton icon={X} tip="Tutup pemberitahuan versi ini" onClick={() => { skipped.set(latest.version); setHidden(latest.version); }} /></div>
      )}
    </>
  );
}
