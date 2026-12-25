/** Papan klip: semua klip berdampingan dengan warnanya sekarang, untuk menyamakan atau menyalin warna dari satu acuan. */
import { Check, Copy, ImageUp, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { blendLook } from '../../../../shared/color.ts';
import type { ColorMatch } from '../../../../shared/match.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import type { Clip, Project } from '../../../../shared/project.ts';
import { currentClip } from '../../lib/actions.ts';
import { ApiError } from '../../lib/api.ts';
import { getMedia, useApp } from '../../state/app.ts';
import { commit, commitDraft, setDraft, settled, useEditor } from '../../state/editor.ts';
import { toast, toastError } from '../../state/ui.ts';
import { pickFiles, uploadFile } from '../../state/uploads.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, cx, Slider, Spinner } from '../../ui/kit.tsx';
import { More } from '../common/bits.tsx';

type Goal = { clip: string } | { media: string };
type Matched = ({ id: string } & ColorMatch)[];
const visible = (c: Clip) => { const m = getMedia(c.mediaId); return !!m && m.kind !== 'audio' && m.status === 'ready'; };

/** Alamat gambar klip. Isinya hanya berubah bila warnanya berubah, jadi penanda itu ikut di alamat supaya browser memakai simpanannya. */
function shotOf(p: Project, c: Clip): string {
  const text = JSON.stringify([c.mediaId, c.in, c.out, c.grade, c.color, c.masks, c.fx, c.camera, p.master, p.groups.find((g) => g.id === c.group), getMedia(c.mediaId)?.log]);
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `/api/projects/${p.id}/clips/${encodeURIComponent(c.id)}/frame?at=0.5&w=320&k=${(h >>> 0).toString(36)}`;
}

/** Gambar klip dimuat bergantian; yang lama tetap tampil sampai yang baru siap. */
function Shot({ src, alt }: { src: string; alt: string }) {
  const [shown, setShown] = useState(''), [bad, setBad] = useState(false);
  useEffect(() => {
    let live = true, tries = 0;
    const load = () => {
      const img = new Image();
      img.onload = () => { if (live) { setShown(src); setBad(false); } };
      // Perubahan warna dikirim ke server beberapa saat sebelum gambarnya diminta; sekali gagal belum berarti rusak.
      img.onerror = () => { if (live && ++tries < 3) setTimeout(load, 600); else if (live) setBad(true); };
      img.src = src;
    };
    const wait = () => { if (!live) return; if (settled()) load(); else setTimeout(wait, 120); };
    wait();
    return () => { live = false; };
  }, [src]);
  return <span className="shot" aria-busy={shown !== src}>{shown && <img src={shown} alt={alt} />}{shown !== src && (bad ? <span className="hint">Gambar tidak tersedia</span> : <Spinner />)}</span>;
}

export function BoardDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project!), clips = useMemo(() => project.clips.filter(visible), [project.clips]), media = useApp((s) => s.media);
  const [goal, setGoal] = useState<Goal>(() => { const here = currentClip()?.clip.id; return { clip: here && clips.some((c) => c.id === here) ? here : clips[0]?.id ?? '' }; });
  const from = 'clip' in goal ? goal.clip : null, [chosen, setChosen] = useState<string[]>(() => clips.map((c) => c.id).filter((id) => id !== from)), [busy, setBusy] = useState<'match' | 'file' | null>(null);
  /** hasil hitungan terakhir pada kekuatan penuh, supaya penggesernya langsung terasa tanpa menghitung ulang */
  const [last, setLast] = useState<{ clips: Matched; k: number } | null>(null), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const targets = chosen.filter((id) => id !== from && clips.some((c) => c.id === id)), pictures = media.filter((m) => m.status === 'ready' && m.kind === 'image'), index = (id: string) => project.clips.findIndex((c) => c.id === id) + 1;
  const ready = targets.length > 0 && !busy && (!('clip' in goal) || !!goal.clip);

  const ops = (list: Matched, k: number): OpInput[] => list.flatMap((m): OpInput[] => {
    const c = useEditor.getState().project?.clips.find((x) => x.id === m.id), b = blendLook(m.grade, m.color, k);
    return c ? [{ op: 'clip.update', id: m.id, patch: { grade: b.grade, color: { ...b.color, lut: m.color.lut } } }] : [];
  });
  const match = async () => {
    setBusy('match');
    try {
      for (let i = 0; !settled() && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
      const res = await fetch(`/api/projects/${project.id}/match-color`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clipIds: targets, ...('clip' in goal ? { clipId: goal.clip } : { mediaId: goal.media }) }) });
      const data = await res.json() as { clips: Matched; error?: string };
      if (!res.ok) throw new ApiError(data.error ?? 'Warnanya tidak bisa dihitung', res.status);
      if (!live.current) return;
      if (commit(ops(data.clips, 1))) { setLast({ clips: data.clips, k: 1 }); toast(`Warna ${data.clips.length} klip disamakan. Kulit dijaga supaya tidak berubah aneh.`, { tone: 'success' }); }
    } catch (e) { toastError(e); } finally { if (live.current) setBusy(null); }
  };
  const copy = () => {
    const src = clips.find((c) => c.id === from);
    if (src && commit(targets.map((id) => ({ op: 'clip.update', id, patch: { grade: src.grade, color: src.color, denoise: src.denoise } })))) { setLast(null); toast(`Pengaturan warna disalin ke ${targets.length} klip`, { tone: 'success' }); }
  };
  const group = () => { if (commit([{ op: 'group.add', group: { name: `Grup ${project.groups.length + 1}` }, clipIds: [...(from ? [from] : []), ...targets] }])) toast('Klip-klip itu sekarang satu grup warna. Atur warnanya di bagian Warna pada salah satu klipnya.', { tone: 'success' }); };
  const file = async () => {
    const [f] = await pickFiles('.jpg,.jpeg,.png,.webp', false);
    if (!f) return;
    setBusy('file');
    try {
      const m = await uploadFile(f, f.name);
      for (let i = 0; i < 100 && getMedia(m.id)?.status !== 'ready' && getMedia(m.id)?.status !== 'error'; i++) await new Promise((r) => setTimeout(r, 200));
      if (getMedia(m.id)?.status !== 'ready') throw new Error('Gambar itu tidak bisa dibaca. Coba file JPG atau PNG lain.');
      if (live.current) { setGoal({ media: m.id }); setLast(null); }
    } catch (e) { toastError(e); } finally { if (live.current) setBusy(null); }
  };

  return (
    <Dialog title="Papan klip" wide onClose={onClose} footer={<>
      <span className="grow muted">{targets.length ? `${targets.length} klip akan diubah` : 'Pilih klip yang akan diubah'}</span>
      {'clip' in goal && <Button icon={Copy} disabled={!ready} onClick={copy}>Salin pengaturan</Button>}
      <Button tone="primary" icon={WandSparkles} busy={busy === 'match'} disabled={!ready} onClick={() => void match()}>Samakan otomatis</Button>
    </>}>
      <div className="stack board">
        <p className="hint">Tekan <b>Acuan</b> pada klip yang warnanya sudah bagus, lalu pilih klip lain yang harus mengikutinya.</p>
        <div className="board-grid" role="group" aria-label="Klip">
          {clips.map((c) => { const on = chosen.includes(c.id) && c.id !== from, name = c.name || `Scene ${index(c.id)}`, g = project.groups.find((x) => x.id === c.group); return (
            <div key={c.id} className={cx('board-clip', on && 'on', c.id === from && 'goal')}>
              <button type="button" aria-pressed={on} disabled={c.id === from} aria-label={`${name}${c.id === from ? ', acuan' : ''}`} onClick={() => setChosen(on ? chosen.filter((x) => x !== c.id) : [...chosen, c.id])}><Shot src={shotOf(project, c)} alt="" />{on && <i className="tick"><Check size={13} strokeWidth={3} /></i>}</button>
              <div className="row"><span className="grow ellipsis">{name}</span>{g && <span className="hint ellipsis">{g.name}</span>}<button type="button" className="goal-btn" aria-pressed={c.id === from} onClick={() => { setGoal({ clip: c.id }); setLast(null); if (from && !chosen.includes(from)) setChosen([...chosen, from]); }}>Acuan</button></div>
            </div>
          ); })}
        </div>
        {last && <Slider label="Kekuatan penyamaan" value={last.k} min={0} max={1} mul={100} unit="%" onChange={(k, final) => { setLast({ ...last, k }); setDraft(ops(last.clips, k)); if (final) commitDraft(); }} />}
        <More label="Pilihan lain">
          <div className="row wrap">
            <Button size="small" onClick={() => setChosen(clips.map((c) => c.id))}>Pilih semua</Button>
            <Button size="small" onClick={() => setChosen([])}>Lepas semua</Button>
            <Button size="small" disabled={!targets.length || project.groups.length >= 20} onClick={group}>Jadikan satu grup warna</Button>
          </div>
          <p className="hint">Acuannya juga bisa sebuah gambar, misalnya foto dengan suasana yang kamu suka.</p>
          <div className="row wrap">
            {pictures.length > 0 && <select className="field grow" aria-label="Gambar acuan" value={'media' in goal ? goal.media : ''} onChange={(e) => { setGoal(e.target.value ? { media: e.target.value } : { clip: clips[0]?.id ?? '' }); setLast(null); }}><option value="">Pilih gambar dari panel Media</option>{pictures.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
            <Button size="small" icon={ImageUp} busy={busy === 'file'} onClick={() => void file()}>Ambil gambar</Button>
          </div>
          {'media' in goal && <div className="row"><img className="goal-image" src={`/api/media/${encodeURIComponent(goal.media)}/frame?t=0&w=320&h=180`} alt="Gambar acuan" /><span className="hint">Suasana gambar ini yang diikuti.</span></div>}
        </More>
      </div>
    </Dialog>
  );
}
