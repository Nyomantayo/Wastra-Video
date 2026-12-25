import { useEditor } from '../state/editor.ts';
import { MultiInspector } from '../features/arrange/MultiInspector.tsx';
import { AudioInspector } from './AudioInspector.tsx';
import { ClipInspector } from './ClipInspector.tsx';
import { OverlayInspector } from './OverlayInspector.tsx';
import { ProjectInspector } from './ProjectInspector.tsx';
import { CaptionInspector, MarkerInspector } from './SmallInspectors.tsx';

/** Panel kanan mengikuti apa yang sedang dipilih. */
export function Inspector() {
  const selection = useEditor((s) => s.selection), project = useEditor((s) => s.project!), many = useEditor((s) => s.picked.length > 1);
  if (many) return <MultiInspector />;
  if (selection?.kind === 'overlay') {
    const o = project.overlays.find((x) => x.id === selection.id);
    if (o) return <OverlayInspector key={o.id} o={o} />;
  }
  if (selection?.kind === 'audio') {
    const a = project.audio.find((x) => x.id === selection.id);
    if (a) return <AudioInspector key={a.id} a={a} />;
  }
  if (selection?.kind === 'caption') {
    const c = project.captions.items.find((x) => x.id === selection.id);
    if (c) return <CaptionInspector key={c.id} c={c} />;
  }
  if (selection?.kind === 'marker') {
    const m = project.markers.find((x) => x.id === selection.id);
    if (m) return <MarkerInspector key={m.id} m={m} />;
  }
  const clip = selection && project.clips.find((c) => c.id === selection.id);
  if (clip) return <ClipInspector key={clip.id} clip={clip} focus={selection.kind} />;
  return <ProjectInspector project={project} />;
}
