import { Music, Upload } from 'lucide-react';
import { useEffect } from 'react';
import type { Media } from '../../../shared/project.ts';
import { addAudio } from '../lib/actions.ts';
import { useApp } from '../state/app.ts';
import { ACCEPT_AUDIO, pickFiles, uploadAll, useUploads } from '../state/uploads.ts';
import { Button, Empty, Progress } from '../ui/kit.tsx';
import { AudioRow, stopListening } from './AudioRow.tsx';
import { Ducking } from './Ducking.tsx';

export const VOICE_NAME = 'Rekaman suara';
export const isVoice = (m: Media) => m.kind === 'audio' && (m.transcript !== undefined || m.name.startsWith(VOICE_NAME));

/** Efek suara bawaan punya panelnya sendiri. */
const isEffect = (m: Media) => /[\\/]assets[\\/]sfx[\\/]/.test(m.path);

export function MusicPanel() {
  const media = useApp((s) => s.media), uploads = useUploads((s) => s.list), list = media.filter((m) => m.kind === 'audio' && !isVoice(m) && !isEffect(m));
  useEffect(() => stopListening, []);
  return (
    <div className="panel">
      <div className="panel-head"><h2>Musik</h2></div>
      <div className="panel-body">
        <Button block icon={Upload} onClick={() => void pickFiles(ACCEPT_AUDIO).then(uploadAll)}>Tambah lagu</Button>
        {uploads.map((u) => <div key={u.id}><span className="ellipsis">{u.name}</span><Progress value={u.progress} /></div>)}
        {!list.length && <Empty icon={Music} title="Belum ada lagu"><p>Masukkan MP3 atau WAV. Untuk TikTok dan YouTube, pakai lagu yang bebas hak cipta supaya video tidak dibisukan.</p></Empty>}
        <p className="hint">Lagu gratis yang aman untuk YouTube ada di <a href="https://www.youtube.com/audiolibrary" target="_blank" rel="noreferrer">Koleksi Audio YouTube</a>. Unduh di sana, lalu tekan Tambah lagu.</p>
        <ul className="rows">{list.map((m) => <AudioRow key={m.id} m={m} addLabel="Tambah di playhead" onAdd={() => { stopListening(); addAudio(m, 'music'); }} />)}</ul>
        <Ducking />
      </div>
    </div>
  );
}
