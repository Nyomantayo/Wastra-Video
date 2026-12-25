import { ListPlus, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { layoutClips } from '../../../../shared/timeline.ts';
import { clock } from '../../lib/format.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { Button, IconButton, Segmented, TextField } from '../../ui/kit.tsx';
import { CopyButton } from '../common/bits.tsx';
import { v2 } from '../common/api.ts';
import { runTask, TaskStatus, useTask } from '../common/tasks.tsx';
import { useDraft } from './draft.ts';
import { useFormat } from './FormatStep.tsx';

export function TextStep() {
  const [d, set] = useDraft(), { kind } = useFormat(), id = useEditor((s) => s.project!.id), chapters = useEditor((s) => s.project!.markers).filter((m) => m.kind === 'chapter'), [language, setLanguage] = useState<'id' | 'en'>('id'), { task } = useTask('youtube');
  const filled = !!(d.title || d.description);
  const make = async () => {
    const own = d.title.trim() !== d.autoTitle ? d.title.trim() : '';
    const pack = await runTask('youtube', 'Menulis judul dan deskripsi', () => v2.youtube(id, { is360: kind === '360', language, ...(own && { title: own }), ...(d.about.trim() && { about: d.about.trim() }) }));
    if (pack) set({ title: pack.title, autoTitle: own ? '' : pack.title, description: pack.description, tags: Array.isArray(pack.tags) ? pack.tags.join(', ') : pack.tags });
  };
  return (
    <div className="text-step">
      <div className="stack">
        <label className="stack" style={{ gap: 7 }}><span className="label">Video ini tentang apa? (boleh dikosongkan)</span><textarea className="field" rows={2} maxLength={500} placeholder="Contoh: jalan-jalan ke air terjun Jasan bareng keluarga, tiket 25 ribu" value={d.about} onChange={(e) => set({ about: e.target.value })} /></label>
        <div className="row">
          <div style={{ width: 190 }}><Segmented label="Bahasa" value={language} onChange={setLanguage} options={[{ value: 'id', label: 'Indonesia' }, { value: 'en', label: 'Inggris' }]} /></div>
          <Button className="grow" tone={filled ? undefined : 'primary'} icon={Sparkles} busy={!!task && !task.error} onClick={() => void make()}>{filled ? 'Tulis ulang' : 'Tuliskan untukku'}</Button>
        </div>
        {task?.error && <TaskStatus of="youtube" onRetry={() => void make()} />}
        <Chapters />
      </div>
      <div className="stack">
        <Copyable label="Judul" text={d.title} max={100}><input className="field" maxLength={100} aria-label="Judul" value={d.title} onChange={(e) => set({ title: e.target.value })} /></Copyable>
        <Copyable label="Deskripsi" text={d.description} max={5000}><textarea className="field" rows={9} maxLength={5000} aria-label="Deskripsi" value={d.description} onChange={(e) => set({ description: e.target.value })} /></Copyable>
        <Copyable label="Tag" text={d.tags} max={500}><textarea className="field" rows={2} maxLength={500} aria-label="Tag" value={d.tags} onChange={(e) => set({ tags: e.target.value })} /></Copyable>
        {chapters.length > 0 && filled && <p className="hint">Setelah mengubah bab, tekan “Tulis ulang” supaya daftarnya di deskripsi ikut berubah.</p>}
      </div>
    </div>
  );
}

function Copyable({ label, text, max, children }: { label: string; text: string; max: number; children: React.ReactNode }) {
  return <div className="stack" style={{ gap: 4 }}><div className="row between"><span className="label">{label} <span className="hint num">{text.length}/{max}</span></span><CopyButton text={text} /></div>{children}</div>;
}

/** Bab = penanda jenis 'chapter' di timeline. YouTube butuh minimal tiga, yang pertama di 0:00, masing-masing 10 detik. */
function Chapters() {
  const project = useEditor((s) => s.project!), list = project.markers.filter((m) => m.kind === 'chapter'), layout = layoutClips(project.clips), end = layout.at(-1)?.end ?? 0;
  const fromScenes = () => {
    const items: { t: number; name: string }[] = [];
    for (const p of layout) if (!items.length || (p.start - items.at(-1)!.t >= 10 && end - p.start >= 10)) items.push({ t: items.length ? Math.round(p.start * 10) / 10 : 0, name: p.clip.name || `Bagian ${items.length + 1}` });
    commit([{ op: 'markers.set', kind: 'chapter', items }]);
  };
  const problem = !list.length ? '' : list[0]!.t > 0.5 ? 'Bab pertama harus mulai di 0:00.' : list.length < 3 ? 'YouTube baru menampilkan bab bila ada minimal tiga.' : list.some((m, i) => (list[i + 1]?.t ?? end) - m.t < 10) ? 'Ada bab yang lebih pendek dari 10 detik, YouTube akan mengabaikan semuanya.' : '';
  return (
    <div className="stack" style={{ gap: 7 }}>
      <div className="row between"><span className="label">Bab</span>{list.length > 0 && <CopyButton text={list.map((m) => `${clock(m.t, 0)} ${m.name}`).join('\n')} />}</div>
      {!list.length ? (end >= 30 && project.clips.length > 2
        ? <><p className="hint">Bab memudahkan penonton melompat ke bagian tertentu.</p><Button size="small" icon={ListPlus} onClick={fromScenes}>Buat bab dari urutan klip</Button></>
        : <p className="hint">Belum ada bab. Untuk video pendek memang tidak perlu.</p>)
        : <ul className="chapters">{list.map((m) => <li key={m.id}><span className="num muted">{clock(m.t, 0)}</span><TextField label={`Nama bab ${clock(m.t, 0)}`} value={m.name} max={100} placeholder="Nama bab" onCommit={(name) => commit([{ op: 'marker.update', id: m.id, patch: { name: name.trim() } }])} /><IconButton icon={Trash2} size={14} tip="Hapus bab" onClick={() => commit([{ op: 'marker.remove', id: m.id }])} /></li>)}</ul>}
      {problem && <p className="hint warn">{problem}</p>}
    </div>
  );
}
