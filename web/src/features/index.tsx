/** Pintu masuk fitur v2: panel kiri, dialog, dan tombol di bilah atas. */
import { Captions, RectangleVertical, Rotate3d, Sparkles, SquarePlay, Volume2, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { player } from '../engine/player.ts';
import { startLook, stopLook } from '../preview/audience.ts';
import { useApp } from '../state/app.ts';
import { useEditor } from '../state/editor.ts';
import { setUi, useUi } from '../state/ui.ts';
import { Button, Spinner } from '../ui/kit.tsx';
import { PasteLookDialog } from './arrange/PasteLookDialog.tsx';
import { CaptionsPanel } from './captions/CaptionsPanel.tsx';
import { BoardDialog } from './color/Board.tsx';
import { MediaDialogs } from './media/MediaDialogs.tsx';
import { PhotoDialog } from './photo/PhotoDialog.tsx';
import { ShortsDialog } from './shorts/ShortsDialog.tsx';
import { AutoEditDialog } from './smart/AutoEditDialog.tsx';
import { SmartPanel } from './smart/SmartPanel.tsx';
import { SoundPanel } from './sound/SoundPanel.tsx';
import { VersionsDialog } from './versions/VersionsDialog.tsx';
import { ViewerDialog } from '../viewer/ViewerDialog.tsx';
import { StreetViewDialog } from './streetview/StreetViewDialog.tsx';
import { YouTubeDialog } from './youtube/YouTubeDialog.tsx';

export type FeatureTab = 'captions' | 'smart' | 'sound';
export const FEATURE_TABS: { [K in FeatureTab]: { id: K; label: string; icon: LucideIcon } } = {
  captions: { id: 'captions', label: 'Teks otomatis', icon: Captions },
  smart: { id: 'smart', label: 'Alat pintar', icon: Sparkles },
  sound: { id: 'sound', label: 'Efek suara', icon: Volume2 },
};
export const FEATURE_PANELS: Record<FeatureTab, ComponentType> = { captions: CaptionsPanel, smart: SmartPanel, sound: SoundPanel };

export function FeatureDialogs() {
  const dialog = useUi((s) => s.dialog), close = () => setUi({ dialog: null });
  if (dialog === 'youtube') return <YouTubeDialog onClose={close} />;
  if (dialog === 'shorts') return <ShortsDialog onClose={close} />;
  if (dialog === 'autoedit') return <AutoEditDialog onClose={close} />;
  if (dialog === 'photo') return <PhotoDialog onClose={close} />;
  if (dialog === 'streetview') return <StreetViewDialog onClose={close} />;
  if (dialog === 'board') return <BoardDialog onClose={close} />;
  if (dialog === 'pastelook') return <PasteLookDialog onClose={close} />;
  if (dialog === 'media') return <MediaDialogs />;
  if (dialog === 'versions') return <VersionsDialog onClose={close} />;
  if (dialog === 'viewer') return <ViewerDialog onClose={close} />;
  return null;
}

/** Tombol di bilah atas; pekerjaan analisis yang sedang berjalan juga terlihat di sini. */
export function FeatureBar() {
  const empty = useEditor((s) => !s.project!.clips.length), is360 = useEditor((s) => s.project!.output === '360'), looking = useUi((s) => s.looking), job = useApp((s) => s.jobs.find((j) => j.type === 'analyze' && j.status === 'running'));
  return (
    <>
      {job && <span className="analyze-chip" title={job.title}><Spinner /><span className="ellipsis">{job.title}</span><span className="num">{Math.round(job.progress * 100)}%</span></span>}
      {is360 && <Button tone="ghost" icon={Rotate3d} disabled={empty} aria-pressed={looking} data-tip={looking ? 'Kembali mengedit' : 'Putar videonya sambil menoleh ke segala arah, seperti di YouTube'} onClick={() => { if (looking) { stopLook(); return; } startLook(); player.play(); }}>Coba 360</Button>}
      <Button tone="ghost" icon={RectangleVertical} disabled={empty} data-tip="Salin menjadi video tegak 9:16" onClick={() => setUi({ dialog: 'shorts' })}>Versi Shorts</Button>
      <Button icon={SquarePlay} disabled={empty} data-tip="Sampul, judul, deskripsi, lalu ekspor" onClick={() => setUi({ dialog: 'youtube' })}>YouTube</Button>
    </>
  );
}
