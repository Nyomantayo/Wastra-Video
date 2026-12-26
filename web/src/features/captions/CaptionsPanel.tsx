import { Captions as CaptionsIcon, EllipsisVertical, FileDown, FileUp, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { getMedia, useApp } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { Button, Empty, IconButton, Segmented } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { clearCaptions, exportCaptions, importSrt, makeCaptions, type Language, type Source } from './actions.ts';
import { CaptionList } from './CaptionList.tsx';
import { StylePicker } from './StylePicker.tsx';
import { Translation } from './Translation.tsx';

type Tab = 'list' | 'translate' | 'style';
/** Pilihan terakhir tetap diingat selama aplikasi terbuka. */
let last: { language: Language; source: Source; tab: Tab } = { language: 'id', source: 'all', tab: 'list' };

export function CaptionsPanel() {
  const count = useEditor((s) => s.project!.captions.items.length), { task, running } = useTask('captions'), [tab, setTab] = useState(last.tab), [again, setAgain] = useState(false);
  const menu = (e: React.MouseEvent) => openMenu(e, [
    { label: 'Buat ulang dari suara', icon: RefreshCw, disabled: !count || running, run: () => setAgain(true) },
    'line',
    { label: 'Masukkan file SRT', icon: FileUp, disabled: running, run: () => void importSrt() },
    { label: 'Simpan sebagai SRT', icon: FileDown, disabled: !count, run: () => void exportCaptions('srt') },
    { label: 'Simpan sebagai VTT', icon: FileDown, disabled: !count, run: () => void exportCaptions('vtt') },
    'line',
    { label: 'Hapus semua teks', icon: Trash2, danger: true, disabled: !count, run: clearCaptions },
  ]);
  const switchTab = (t: Tab) => { last.tab = t; setTab(t); };
  return (
    <div className="panel">
      <div className="panel-head"><h2>Teks otomatis</h2>{count > 0 && <span className="hint num">{count} teks</span>}<IconButton icon={EllipsisVertical} tip="Pilihan lain" onClick={menu} /></div>
      <div className="panel-body">
        {(task || !count || again) && <Maker first={!count} onDone={() => setAgain(false)} onCancel={again && count ? () => setAgain(false) : undefined} />}
        {count > 0 && !running && <>
          <Segmented label="Bagian" value={tab} onChange={switchTab} options={[{ value: 'list', label: 'Isi teks' }, { value: 'translate', label: 'Terjemahan' }, { value: 'style', label: 'Gaya' }]} />
          {tab === 'list' ? <CaptionList /> : tab === 'translate' ? <Translation /> : <StylePicker />}
        </>}
      </div>
    </div>
  );
}

function Maker({ first, onDone, onCancel }: { first: boolean; onDone: () => void; onCancel?: () => void }) {
  const [language, setLanguage] = useState(last.language), [source, setSource] = useState(last.source), { task } = useTask('captions');
  const project = useEditor((s) => s.project!), voice = project.audio.some((a) => a.kind === 'voice'), clips = useApp(() => project.clips.some((c) => c.volume > 0 && getMedia(c.mediaId)?.hasAudio));
  const start = () => { last = { ...last, language, source }; void makeCaptions(language, source).then(onDone); };
  if (task) return <TaskStatus of="captions" onRetry={start} note="Kamu boleh lanjut mengedit. Biasanya selesai jauh lebih cepat daripada panjang videonya." />;
  if (!voice && !clips) return <Empty icon={CaptionsIcon} title="Belum ada suara"><p>Masukkan rekaman yang ada suaranya ke timeline, atau buat voice over dulu. Setelah itu teksnya bisa dibuat otomatis di sini.</p></Empty>;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <p className="hint">{first ? 'Ucapan di video diubah menjadi teks yang muncul mengikuti suara.' : 'Teks yang sekarang akan diganti dengan hasil baru. Bisa diurungkan dengan Ctrl Z.'}</p>
      <div className="stack" style={{ gap: 7 }}>
        <span className="label">Bahasa yang diucapkan</span>
        <Segmented label="Bahasa" value={language} onChange={setLanguage} options={[{ value: 'id', label: 'Indonesia' }, { value: 'en', label: 'Inggris' }, { value: 'auto', label: 'Otomatis' }]} />
      </div>
      {voice && clips && <div className="stack" style={{ gap: 7 }}>
        <span className="label">Suara yang dibaca</span>
        <Segmented label="Sumber suara" value={source} onChange={setSource} options={[{ value: 'all', label: 'Semua' }, { value: 'voice', label: 'Voice over' }, { value: 'clips', label: 'Rekaman' }]} />
      </div>}
      <Button tone="primary" size="big" block icon={CaptionsIcon} onClick={start}>Buat teks otomatis</Button>
      {onCancel && <Button tone="ghost" block onClick={onCancel}>Batal</Button>}
      <p className="hint">Suara dikenali di komputermu sendiri, tidak dikirim ke internet.</p>
      {first && <Button tone="ghost" block icon={FileUp} onClick={() => void importSrt()}>Sudah punya file SRT</Button>}
    </div>
  );
}
