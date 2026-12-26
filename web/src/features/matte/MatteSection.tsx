/** Bagian "Hapus latar" di pengaturan klip dan video kecil. */
import { ScanFace } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { matteGap } from '../../../../shared/matte.ts';
import type { Background, Clip, Matte, Media, VideoOverlay } from '../../../../shared/project.ts';
import { changeClip } from '../../inspector/change.ts';
import { BackgroundFields } from '../../panels/BackgroundPanel.tsx';
import { Button, Section, Segmented, Slider } from '../../ui/kit.tsx';
import { v2 } from '../common/api.ts';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { about } from '../motion/derive.ts';
import { NeedsExtra } from '../setup/ExtraCard.tsx';
import { cutClip, cutPip, cutSeconds, pipSpan, type Cutter } from './matte.ts';

let known: Awaited<ReturnType<typeof v2.matteStatus>> | null = null;
function useStatus() {
  const [status, set] = useState(known), load = () => void v2.matteStatus().then((x) => { known = x; set(x); }).catch(() => {});
  useEffect(() => { if (!known?.ready) load(); }, []);
  return { status, load };
}
function Maker({ matte, media, span, start, small }: { matte: Matte | null; media: Media; span: { start: number; end: number }; start: (model: Cutter) => void; small?: boolean }) {
  const [model, setModel] = useState<Cutter>(matte?.model ?? 'orang'), { running } = useTask('matte'), { status, load } = useStatus(), fresh = !matte || model !== matte.model, gap = matte ? matteGap(matte, span.start, span.end) : 0;
  if (status && !status.ready && fresh) return <NeedsExtra id="matte" onReady={load} />;
  const wait = about(cutSeconds(span.end - span.start, media.fps, model, status?.gpu ?? true));
  return (
    <>
      <Segmented label="Yang dipertahankan" value={model} onChange={setModel} options={[{ value: 'orang', label: 'Orang', tip: 'Cepat. Untuk orang yang berbicara atau bergerak' }, { value: 'teliti', label: 'Teliti', tip: 'Lebih rapi dan bisa untuk benda, tetapi jauh lebih lama. Paling cocok untuk kartu grafis dengan memori 12 GB ke atas' }]} />
      <p className="hint">{model === 'orang' ? 'Mengenali orang. Pas untuk rekaman berbicara di depan kamera.' : 'Mempertahankan benda utama di gambar: orang dengan aksesori, hewan, atau produk.'}{fresh && ` Perkiraan: ${wait}.`}</p>
      {!running && fresh && <Button block tone={matte ? undefined : 'primary'} icon={ScanFace} onClick={() => start(model)}>{matte ? `Proses ulang dengan cara ${model === 'orang' ? 'Orang' : 'Teliti'}` : small ? 'Hapus latar video ini' : 'Hapus latar klip ini'}</Button>}
      {!fresh && gap > 0 && !running && <div className="problem-box" role="status"><p>{gap.toFixed(1).replace('.', ',')} detik dari klip ini belum diproses, jadi latarnya masih terlihat di sana.</p><div className="row"><Button size="small" tone="primary" onClick={() => start(model)}>Proses bagian itu</Button></div></div>}
      <TaskStatus of="matte" onRetry={() => start(model)} note="Kamu bisa tetap mengedit sambil menunggu." />
      {status && !status.gpu && fresh && <p className="hint">Kartu grafis belum dipakai, jadi prosesnya lama. Pastikan driver kartu grafisnya terbaru.</p>}
    </>
  );
}
const Edge = ({ matte, put }: { matte: Matte; put: (edge: number, final: boolean) => void }) => <Slider label="Rapikan tepi" hint="Naikkan kalau masih ada garis sisa latar, turunkan kalau rambut atau jarinya terpotong" value={matte.edge} min={-1} max={1} step={0.05} mul={100} origin={0} onChange={put} />;
const Wrap = ({ matte, children }: { matte: boolean; children: ReactNode }) => <Section title="Hapus latar" aside={matte ? 'aktif' : undefined} open={matte}>{children}</Section>;

const FIRST: Background = { type: 'blur', amount: 0.6 };
export function MatteSection({ clip, media }: { clip: Clip; media: Media }) {
  const m = clip.matte, set = changeClip(clip.id), start = (model: Cutter) => void cutClip(clip, media, model, m ? m.background : FIRST);
  return (
    <Wrap matte={!!m}>
      {!m && <p className="hint">Mengganti latar di belakang orang, tanpa layar hijau.</p>}
      {m && <>
        <Segmented label="Latar" value={m.background ? 'baru' : 'asli'} onChange={(v) => set({ matte: { ...m, background: v === 'baru' ? FIRST : null } })} options={[{ value: 'baru', label: 'Latar baru' }, { value: 'asli', label: 'Latar asli' }]} />
        {m.background && <BackgroundFields bg={m.background} put={(background, f) => set({ matte: { ...m, background } }, f)} />}
        {m.background && <Edge matte={m} put={(edge, f) => set({ matte: { ...m, edge } }, f)} />}
        {m.background?.type === 'image' && <p className="hint">Mau latarnya video? Taruh video latarnya di jalur utama, lalu pasang rekaman ini sebagai video kecil dan hapus latarnya di sana.</p>}
      </>}
      <Maker matte={m} media={media} span={{ start: clip.in, end: clip.out }} start={start} />
      {m && <Button size="small" tone="ghost" onClick={() => set({ matte: null })}>Kembalikan seperti semula</Button>}
    </Wrap>
  );
}
export function PipMatteSection({ o, media, set }: { o: VideoOverlay; media: Media; set: (patch: Partial<Omit<VideoOverlay, 'id' | 'type'>>, final?: boolean) => void }) {
  const m = o.matte;
  return (
    <Wrap matte={!!m}>
      {!m && <p className="hint">Hanya orangnya yang tampil di atas video, tanpa layar hijau.</p>}
      {m && <Edge matte={m} put={(edge, f) => set({ matte: { ...m, edge } }, f)} />}
      <Maker matte={m} media={media} span={pipSpan(o, media)} start={(model) => void cutPip(o, media, model)} small />
      {m && <Button size="small" tone="ghost" onClick={() => set({ matte: null })}>Tampilkan lagi latarnya</Button>}
    </Wrap>
  );
}
