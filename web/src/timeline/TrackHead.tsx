import { Eye, EyeOff, Headphones, Lock, LockOpen, Volume2, VolumeX, type LucideIcon } from 'lucide-react';
import type { TrackId } from '../../../shared/project.ts';
import { TRACK_LABEL, trackGain, trackOf } from '../../../shared/tracks.ts';
import { setTrack } from '../lib/timeline-edit.ts';
import { commit, useEditor } from '../state/editor.ts';
import { setUi, type LeftTab } from '../state/ui.ts';
import { cx } from '../ui/kit.tsx';
import { openMenu } from '../ui/Menu.tsx';
import { trackMenu } from './menus.tsx';

function Toggle({ icon: Icon, on, tip, onClick, quiet }: { icon: LucideIcon; /** keadaannya tidak biasa, jadi selalu terlihat */ on: boolean; tip: string; onClick: () => void; quiet?: boolean }) {
  return <button type="button" className={cx('tl-toggle', on && 'on', quiet && 'quiet')} aria-pressed={on} aria-label={tip} data-tip={tip} onClick={onClick}><Icon size={13} /></button>;
}

/** Nama trek dengan tombol sembunyikan, bisukan, solo, dan kunci. Klik kanan membuka menu yang sama lengkapnya. */
export function TrackHead({ track, icon: Icon, tab }: { track: TrackId; icon: LucideIcon; tab: LeftTab }) {
  const t = useEditor((s) => trackOf(s.project!, track)), heard = useEditor((s) => trackGain(s.project!, track)), shown = useEditor((s) => s.project!.captions.visible), label = TRACK_LABEL[track];
  const picture = track === 'overlay' || track === 'video', caption = track === 'caption', hidden = caption ? !shown : t.hidden, sound = track !== 'overlay' && !caption;
  return (
    <div className="tl-head" onContextMenu={(e) => openMenu(e, trackMenu(track))}>
      <button type="button" className={cx('tl-name', (hidden || (sound && !heard)) && 'dim')} data-tip={`Buka panel ${tab === 'media' ? 'Media' : label}`} onClick={() => setUi({ tab })}><Icon size={14} /><span className="ellipsis">{label}</span></button>
      {(picture || caption) && <Toggle icon={hidden ? EyeOff : Eye} on={hidden} tip={hidden ? `Tampilkan ${label}` : `Sembunyikan ${label}`} onClick={() => (caption ? commit([{ op: 'captions.update', patch: { visible: !shown } }]) : setTrack(track, { hidden: !hidden }))} />}
      {(sound || t.solo) && <Toggle icon={Headphones} on={t.solo} quiet tip={t.solo ? 'Dengarkan semua trek lagi' : `Dengarkan ${label} saja`} onClick={() => setTrack(track, { solo: !t.solo })} />}
      {(sound || t.muted) && <Toggle icon={t.muted ? VolumeX : Volume2} on={t.muted} tip={t.muted ? `Bunyikan ${label}` : `Bisukan ${label}`} onClick={() => setTrack(track, { muted: !t.muted })} />}
      <Toggle icon={t.locked ? Lock : LockOpen} on={t.locked} quiet tip={t.locked ? `Buka kunci ${label}` : `Kunci ${label} supaya tidak berubah`} onClick={() => setTrack(track, { locked: !t.locked })} />
    </div>
  );
}
