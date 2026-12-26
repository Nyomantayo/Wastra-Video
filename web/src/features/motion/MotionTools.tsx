/** Gerak lambat halus, putar mundur, dan beku, di bagian bawah panel Kecepatan. */
import { Rewind, Snowflake, Undo2, Waves } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Clip, Media } from '../../../../shared/project.ts';
import { useCurrentClip } from '../../lib/actions.ts';
import { useMedia } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { Button, Switch } from '../../ui/kit.tsx';
import { v2 } from '../common/api.ts';
import { More } from '../common/bits.tsx';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { freezeFrame } from '../photo/photo.ts';
import { about, needsSmooth, smoothSeconds, switchBack, switchTo } from './derive.ts';

export function MotionTools({ clip, media }: { clip: Clip; media: Media }) {
  const origin = useMedia(media.derived?.from), { task, running } = useTask('motion'), here = useCurrentClip(), kind = media.derived?.kind;
  useEditor((s) => s.project?.canvas.fps);
  const [ai, setAi] = useState(false), [sound, setSound] = useState(false);
  useEffect(() => { void v2.slowmo().then((r) => setAi(r.ai)).catch(() => {}); }, []);
  const factor = needsSmooth(clip, media);
  return (
    <>
      {factor > 1 && !media.is360 && kind !== 'smooth' && <div className="note-box">
        <p>Rekaman ini {Math.round(media.fps)} gambar per detik, jadi bagian yang pelan terlihat patah-patah.</p>
        <Button size="small" icon={Waves} disabled={running} onClick={() => void switchTo('smooth', clip, media, { factor })}>Haluskan gerak lambat</Button>
        <p className="hint">Komputer membuat gambar di antaranya. Butuh sekitar {about(smoothSeconds(clip, media, factor, ai))}, cukup sekali.</p>
      </div>}
      {factor > 1 && media.is360 && <p className="hint">Rekaman ini {Math.round(media.fps)} gambar per detik, jadi bagian yang sangat pelan bisa terlihat patah-patah.</p>}
      {kind === 'smooth' && <div className="note-box">
        <p>Gerak lambatnya sudah dihaluskan.{factor > 1 ? ' Kecepatannya sekarang lebih pelan daripada saat dihaluskan; kembalikan dulu, lalu haluskan lagi.' : ''}</p>
        {origin && <Button size="small" icon={Undo2} onClick={() => switchBack(clip, origin.id)}>Pakai rekaman asli</Button>}
      </div>}
      {task && <TaskStatus of="motion" />}
      <div className="row wrap">
        {kind === 'reverse' && origin
          ? <Button size="small" icon={Undo2} disabled={running} onClick={() => switchBack(clip, origin.id)}>Putar maju lagi</Button>
          : <Button size="small" icon={Rewind} disabled={running} data-tip="Klip diputar dari akhir ke awal" onClick={() => void switchTo('reverse', clip, media, { sound })}>Putar mundur</Button>}
        <Button size="small" icon={Snowflake} disabled={here?.clip.id !== clip.id} data-tip="Gambar di playhead berhenti 2 detik, lalu video berlanjut" onClick={() => void freezeFrame()}>Bekukan</Button>
      </div>
      {media.hasAudio && kind !== 'reverse' && <More label="Pilihan putar mundur"><Switch label="Suara ikut diputar mundur" hint="Kalau mati, klip yang diputar mundur tidak bersuara" checked={sound} onChange={setSound} /></More>}
    </>
  );
}
