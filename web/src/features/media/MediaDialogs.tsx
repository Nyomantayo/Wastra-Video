import { Folder, FolderInput, FolderPlus, Images } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { bytes, clock } from '../../lib/format.ts';
import { putJob, putMedia, refreshLibrary, useApp, useMedia } from '../../state/app.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, Options, Segmented, Spinner, Switch } from '../../ui/kit.tsx';
import { mediaApi, type Details, type FolderContent } from './api.ts';
import { FindDialog } from './FindDialog.tsx';
import { ReplaceDialog } from './ReplaceDialog.tsx';
import { SourceDialog } from './SourceDialog.tsx';
import { openMediaDialog, organize, setPanel, useMediaDialog } from './state.ts';

const close = () => openMediaDialog(null);
export function MediaDialogs() {
  const now = useMediaDialog((s) => s.now);
  if (now?.kind === 'find') return <FindDialog id={now.id} />;
  if (now?.kind === 'replace') return <ReplaceDialog id={now.id} {...(now.clipId && { clipId: now.clipId })} />;
  if (now?.kind === 'source') return <SourceDialog key={now.id} id={now.id} />;
  if (now?.kind === 'details') return <DetailsDialog id={now.id} />;
  if (now?.kind === 'move') return <MoveDialog ids={now.ids} />;
  if (now?.kind === 'folder') return <FolderDialog />;
  return null;
}

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : null);
const CODEC: Record<string, string> = { h264: 'H.264', hevc: 'H.265 (HEVC)', av1: 'AV1', prores: 'ProRes', vp9: 'VP9', vp8: 'VP8', mjpeg: 'JPEG', png: 'PNG', webp: 'WebP', aac: 'AAC', mp3: 'MP3', opus: 'Opus', flac: 'FLAC' };
const codec = (c: string) => CODEC[c] ?? (c.startsWith('pcm') ? 'WAV (PCM)' : c.toUpperCase());

function DetailsDialog({ id }: { id: string }) {
  const m = useMedia(id), [d, setD] = useState<Details | null>(null);
  useEffect(() => { mediaApi.details(id).then(setD).catch((e) => { toastError(e); close(); }); }, [id]);
  if (!m) return null;
  const rows: [string, ReactNode][] = d ? [
    ['Tempat file', <span key="p" className="path">{d.path}</span>],
    ...(m.kind !== 'audio' ? [['Gambar', `${m.width}×${m.height}${m.fps ? `, ${String(Math.round(m.fps * 100) / 100).replace('.', ',')} fps` : ''}`] as [string, ReactNode]] : []),
    ...(d.codec ? [['Jenis file', `${codec(d.codec)}${d.depth && d.depth > 8 ? `, warna ${d.depth}-bit` : ''}${d.bitrate ? `, ${(d.bitrate / 1e6).toFixed(1).replace('.', ',')} Mbps` : ''}`] as [string, ReactNode]] : []),
    ...(m.duration ? [['Panjang', clock(m.duration)] as [string, ReactNode]] : []),
    ...(d.audio ? [['Suara', `${codec(d.audio.codec)}, ${d.audio.channels === 1 ? 'mono' : d.audio.channels === 2 ? 'stereo' : `${d.audio.channels} saluran`}${d.audio.tracks > 1 ? `, ${d.audio.tracks} jalur` : ''}`] as [string, ReactNode]] : []),
    ['Ukuran', bytes(d.size)],
    ...(day(d.recordedAt) ? [['Direkam', day(d.recordedAt)] as [string, ReactNode]] : day(d.modifiedAt) ? [['Tanggal file', day(d.modifiedAt)] as [string, ReactNode]] : []),
    ...(m.camera ? [['Kamera', m.camera] as [string, ReactNode]] : []),
    ['Dipakai di', d.projects.length ? d.projects.map((p) => `${p.name} (${p.uses}×)`).join(', ') : 'belum dipakai'],
  ] : [];
  return (
    <Dialog title={m.name} onClose={close}>
      {!d ? <div className="row muted"><Spinner />Membaca file</div> : <>{d.missing && <p className="note">File aslinya tidak ada lagi di sana. <button type="button" className="link" onClick={() => openMediaDialog({ kind: 'find', id })}>Cari filenya</button></p>}<dl className="details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>}
    </Dialog>
  );
}

function MoveDialog({ ids }: { ids: string[] }) {
  const media = useApp((s) => s.media), folders = [...new Set(media.flatMap((m) => m.folder ?? []))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true })), [name, setName] = useState(''), inside = ids.some((id) => media.find((m) => m.id === id)?.folder);
  const move = (folder: string | null) => void organize(ids, { folder }).then((l) => { if (!l.length) return; setPanel({ picked: new Set() }); toast(folder ? `${l.length === 1 ? l[0]!.name : `${l.length} media`} masuk ke folder ${folder}` : 'Dikeluarkan dari folder'); close(); });
  return (
    <Dialog title={ids.length > 1 ? `Pindahkan ${ids.length} media` : 'Pindah ke folder'} onClose={close}>
      <div className="stack">
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) move(name.trim()); }}><input className="field grow" autoFocus maxLength={60} placeholder="Nama folder baru, misalnya Hari 1" aria-label="Nama folder baru" value={name} onChange={(e) => setName(e.target.value)} /><Button icon={FolderPlus} disabled={!name.trim()} onClick={() => move(name.trim())}>Buat</Button></form>
        {folders.length > 0 && <div className="folders wide">{folders.map((f) => <button key={f} type="button" className="folder" onClick={() => move(f)}><Folder size={15} /><span className="ellipsis grow">{f}</span></button>)}</div>}
        {inside && <Button tone="ghost" icon={FolderInput} onClick={() => move(null)}>Keluarkan dari folder</Button>}
        <p className="hint">Folder ini hanya untuk merapikan daftar di aplikasi. File di komputermu tidak dipindah.</p>
      </div>
    </Dialog>
  );
}

/** Memasukkan satu folder sekaligus, atau menyusun fotonya menjadi timelapse. */
function FolderDialog() {
  const [d, setD] = useState<FolderContent | null>(null), [how, setHow] = useState<'files' | 'timelapse'>('files'), [rate, setRate] = useState<'10' | '15' | '24' | '30'>('24'), [even, setEven] = useState(false), [group, setGroup] = useState(true), [busy, setBusy] = useState(false);
  useEffect(() => { mediaApi.folder().then((r) => { if (r.cancelled) { close(); return; } setD(r); if (r.sequences.length) setHow('timelapse'); }).catch((e) => { toastError(e); close(); }); }, []);
  if (!d) return <Dialog title="Masukkan satu folder" onClose={close}><div className="row muted"><Spinner />Pilih foldernya di jendela yang terbuka</div></Dialog>;
  const fresh = d.files.filter((f) => !f.known), count = (kinds: string[]) => fresh.filter((f) => kinds.includes(f.kind)).length, seq = d.sequences[0], parts = ([['video', count(['video', 'insv', 'equirect'])], ['foto', count(['image'])], ['suara', count(['audio'])]] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ');
  const run = async () => {
    setBusy(true);
    try {
      if (how === 'timelapse' && seq) { putJob(await mediaApi.timelapse({ dir: seq.dir, rate: Number(rate), even, name: `Timelapse ${d.name}` })); toast(`Menyusun ${seq.count} foto menjadi timelapse. Hasilnya muncul di panel Media.`); }
      else {
        const { media, failed } = await mediaApi.importMany(fresh.map((f) => f.path), group && fresh.length > 1 ? d.name : undefined);
        media.forEach(putMedia);
        void refreshLibrary();
        toast(`${media.length} file dimasukkan${failed.length ? `, ${failed.length} tidak bisa dibaca (${failed[0]!.path.split(/[\\/]/).at(-1)}: ${failed[0]!.error})` : ''}.`, { tone: failed.length ? 'error' : 'success' });
      }
      close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  return (
    <Dialog title={`Folder ${d.name}`} onClose={close} footer={<Button tone="primary" busy={busy} disabled={how === 'files' && !fresh.length} icon={how === 'timelapse' ? Images : Folder} onClick={() => void run()}>{how === 'timelapse' ? 'Buat timelapse' : `Masukkan ${fresh.length} file`}</Button>}>
      <div className="stack">
        {!d.files.length ? <p>Tidak ada video, foto, atau suara di folder ini.</p> : !fresh.length && !seq ? <p>Semua file di folder ini sudah ada di daftar media.</p> : <>
          {seq && <Options label="Cara memasukkan" value={how} onChange={setHow} options={[
            { value: 'timelapse', label: `Jadikan timelapse (${seq.count} foto)`, hint: `${seq.first} sampai ${seq.last} disusun menjadi satu video` },
            { value: 'files', label: 'Masukkan satu per satu', hint: parts || 'semuanya sudah ada di daftar', disabled: !fresh.length },
          ]} />}
          {!seq && <p>{parts}. File aslinya dipakai di tempatnya, tidak disalin.</p>}
          {how === 'timelapse' && seq ? <>
            <Segmented label="Foto per detik" value={rate} onChange={setRate} options={(['10', '15', '24', '30'] as const).map((v) => ({ value: v, label: `${v}/dtk`, tip: `${v} foto tiap detik` }))} />
            <p className="hint num">{seq.count} foto menjadi video {clock(seq.count / Number(rate))}. Makin banyak foto per detik, makin cepat geraknya.</p>
            <Switch label="Ratakan terangnya" hint="Mengurangi kedip bila cahaya tiap foto sedikit berbeda" checked={even} onChange={setEven} />
          </> : fresh.length > 1 && <Switch label={`Kumpulkan di folder “${d.name}”`} hint="Supaya panel Media tetap rapi" checked={group} onChange={setGroup} />}
        </>}
      </div>
    </Dialog>
  );
}
