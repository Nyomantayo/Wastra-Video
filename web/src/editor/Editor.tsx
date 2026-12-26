import { AudioLines, Image, Mic, Music, Type, Wallpaper, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { FEATURE_PANELS, FEATURE_TABS, FeatureDialogs } from '../features/index.tsx';
import { Offline } from '../home/TopBar.tsx';
import { player } from '../engine/player.ts';
import { Inspector } from '../inspector/Inspector.tsx';
import { fontsIn, loadFonts } from '../lib/fonts.ts';
import { go } from '../lib/route.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import { BackgroundPanel } from '../panels/BackgroundPanel.tsx';
import { MediaPanel } from '../panels/MediaPanel.tsx';
import { MusicPanel } from '../panels/MusicPanel.tsx';
import { offerFill } from '../features/contoh/slots.ts';
import { TitlePanel } from '../features/titles/TitlePanel.tsx';
import { VoicePanel } from '../panels/VoicePanel.tsx';
import { LevelMeter } from '../features/audio/LevelMeter.tsx';
import { Stage } from '../preview/Stage.tsx';
import { Transport } from '../preview/Transport.tsx';
import { useApp } from '../state/app.ts';
import { closeProject, openProject, useEditor } from '../state/editor.ts';
import { setUi, useUi, type LeftTab } from '../state/ui.ts';
import { uploadAll } from '../state/uploads.ts';
import { Timeline } from '../timeline/Timeline.tsx';
import { Button, Empty, Spinner } from '../ui/kit.tsx';
import { EditorBar } from './EditorBar.tsx';
import { ExportDialog } from '../features/export/ExportDialog.tsx';
import { ShortcutsDialog } from './ShortcutsDialog.tsx';
import { Splitter } from './Splitter.tsx';

const TABS: { id: LeftTab; label: string; icon: LucideIcon }[] = [
  { id: 'media', label: 'Media', icon: Image },
  { id: 'text', label: 'Teks', icon: Type },
  FEATURE_TABS.captions,
  { id: 'music', label: 'Musik', icon: Music },
  FEATURE_TABS.sound,
  { id: 'voice', label: 'Voice over', icon: Mic },
  FEATURE_TABS.smart,
  { id: 'background', label: 'Latar', icon: Wallpaper },
];
const PANELS = { media: MediaPanel, text: TitlePanel, music: MusicPanel, voice: VoicePanel, background: BackgroundPanel, ...FEATURE_PANELS };

export default function Editor({ id }: { id: string }) {
  const loaded = useEditor((s) => s.project?.id === id), error = useEditor((s) => s.loadError), mediaLoaded = useApp((s) => s.mediaLoaded);
  useEffect(() => {
    void openProject(id);
    return closeProject;
  }, [id]);
  // Font baru juga bisa datang dari AI agent atau jendela lain, jadi yang diikuti adalah isi proyeknya.
  const fonts = useEditor((s) => (s.project ? fontsIn(s.project).join('|') : ''));
  useEffect(() => { if (fonts) void loadFonts(fonts.split('|')); }, [fonts]);
  if (error) return <div className="page-wait"><Empty icon={AudioLines} title="Proyek tidak bisa dibuka"><p>{error}</p><Button onClick={go.home}>Kembali ke beranda</Button></Empty></div>;
  if (!loaded || !mediaLoaded) return <div className="page-wait"><Spinner size={22} /></div>;
  return <Workspace />;
}

function Workspace() {
  const sizes = useUi((s) => s.sizes), tab = useUi((s) => s.tab), dialog = useUi((s) => s.dialog), [dropping, setDropping] = useState(false);
  const Panel = PANELS[tab], close = () => setUi({ dialog: null });
  useShortcuts();
  // Mesin preview selalu melihat dokumen yang sama dengan yang tampil, termasuk draft saat menggeser.
  useEffect(() => {
    player.setProject(useEditor.getState().project);
    return useEditor.subscribe((s, p) => { if (s.project !== p.project) player.setProject(s.project); });
  }, []);
  // Pegangan kecil untuk AI agent yang mengendalikan lewat browser dan untuk uji otomatis.
  useEffect(() => { Object.assign(window, { editor360: { player, editor: useEditor } }); }, []);
  useEffect(() => useApp.subscribe((s, p) => { if (s.media !== p.media) player.invalidate(); }), []);
  const files = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <div
      className="editor"
      style={{ '--left': `${sizes.left}px`, '--right': `${sizes.right}px`, '--timeline': `${sizes.timeline}px` } as CSSProperties}
      onDragOver={(e) => { if (files(e)) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
      onDrop={(e) => { if (files(e)) { e.preventDefault(); setDropping(false); setUi({ tab: 'media' }); void uploadAll(e.dataTransfer.files).then(offerFill); } }}
    >
      <EditorBar />
      <Offline />
      <div className="workspace">
        <nav className="rail" aria-label="Alat">
          {TABS.map((t) => <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setUi({ tab: t.id })}><t.icon size={19} strokeWidth={1.8} />{t.label}</button>)}
        </nav>
        <aside className="left"><Panel /></aside>
        <Splitter panel="left" label="Lebar panel kiri" />
        <div className="center"><div className="stage-row"><Stage /><LevelMeter /></div><Transport /></div>
        <Splitter panel="right" label="Lebar panel kanan" />
        <aside className="right"><Inspector /></aside>
      </div>
      <Splitter panel="timeline" label="Tinggi timeline" />
      <Timeline />
      {dropping && <div className="drop-cover">Lepaskan untuk memasukkan file</div>}
      {dialog === 'export' && <ExportDialog onClose={close} />}
      <FeatureDialogs />
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={close} />}
    </div>
  );
}
