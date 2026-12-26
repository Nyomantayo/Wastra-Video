import { Download, Languages } from 'lucide-react';
import { useEffect, useState } from 'react';
import { guessLanguage, LANG_NAME, type Lang } from '../../../../shared/language.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { Button, Segmented } from '../../ui/kit.tsx';
import { v2 } from '../common/api.ts';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { NeedsExtra } from '../setup/ExtraCard.tsx';
import { exportCaptions, translateCaptions, type CaptionFile } from './actions.ts';

let format: CaptionFile = 'srt';

/** Bahasa kedua untuk teks otomatis: menerjemahkan, memilih yang tampil di video, dan menyimpan file subtitle-nya. */
export function Translation() {
  const { items, second, show } = useEditor((s) => s.project!.captions), { task, running } = useTask('translate'), [kind, setKind] = useState(format), [status, setStatus] = useState<{ ready: boolean; hint: string | null } | null>(null);
  const load = () => void v2.translateStatus().then(setStatus, () => setStatus({ ready: true, hint: null }));
  useEffect(load, []);
  const own = guessLanguage(items.map((c) => c.text).join(' ')), to: Lang = own === 'id' ? 'en' : 'id', made = second === to, missing = items.filter((c) => !c.translation).length, some = made && missing < items.length;
  const start = (all = false) => void translateCaptions(to, all);
  const save = (text: 'main' | 'second' | 'both') => void exportCaptions(kind, text);
  return (
    <div className="stack" style={{ gap: 14 }}>
      {!some && !task && <p className="hint">Tiap teks diterjemahkan ke bahasa {LANG_NAME[to]} dan tetap muncul pada waktu yang sama. Tulisan aslinya tidak berubah.</p>}
      {status && !status.ready && <NeedsExtra id="translate" onReady={load} />}
      {task && <TaskStatus of="translate" onRetry={() => start()} note="Kamu boleh lanjut mengedit. Diterjemahkan di komputermu sendiri, tidak dikirim ke internet." />}
      {!running && status?.ready && (!made || missing > 0) && <Button tone={some ? undefined : 'primary'} size={some ? undefined : 'big'} block icon={Languages} onClick={() => start()}>{some ? `Terjemahkan ${missing} teks yang belum` : `Terjemahkan ke ${LANG_NAME[to]}`}</Button>}
      {some && <>
        <div className="stack" style={{ gap: 7 }}>
          <span className="label">Yang tampil di video</span>
          <Segmented label="Yang tampil di video" value={show} onChange={(v) => commit([{ op: 'captions.update', patch: { show: v, visible: true } }])} options={[{ value: 'main', label: LANG_NAME[own] }, { value: 'second', label: LANG_NAME[to] }, { value: 'both', label: 'Keduanya' }]} />
        </div>
        <div className="stack" style={{ gap: 7 }}>
          <span className="label">Simpan file subtitle</span>
          <Segmented label="Jenis file" value={kind} onChange={(v) => { format = v; setKind(v); }} options={[{ value: 'srt', label: 'SRT', tip: 'Untuk YouTube, TikTok, dan kebanyakan aplikasi' }, { value: 'vtt', label: 'VTT', tip: 'Untuk pemutar video di situs web' }]} />
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Button size="small" icon={Download} onClick={() => save('main')}>{LANG_NAME[own]}</Button>
            <Button size="small" icon={Download} onClick={() => save('second')}>{LANG_NAME[to]}</Button>
            <Button size="small" icon={Download} onClick={() => save('both')}>Dua bahasa</Button>
          </div>
          <p className="hint">Di YouTube, unggah satu file untuk tiap bahasa. Penonton lalu bisa memilih sendiri.</p>
        </div>
        <p className="hint">Terjemahan bisa dibetulkan di bagian Isi teks. Bacalah sekali lagi, terutama nama, angka, dan candaan.</p>
        {!running && status?.ready && <Button tone="ghost" block onClick={() => start(true)}>Terjemahkan ulang semuanya</Button>}
      </>}
    </div>
  );
}
