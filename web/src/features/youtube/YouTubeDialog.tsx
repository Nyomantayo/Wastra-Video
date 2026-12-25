import { Check } from 'lucide-react';
import { useEffect } from 'react';
import { player } from '../../engine/player.ts';
import { useEditor } from '../../state/editor.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, cx } from '../../ui/kit.tsx';
import { useDraft } from './draft.ts';
import { ExportStep } from './ExportStep.tsx';
import { FormatStep } from './FormatStep.tsx';
import { TextStep } from './TextStep.tsx';
import { ThumbStep } from './ThumbStep.tsx';

const STEPS = ['Jenis video', 'Sampul', 'Judul dan deskripsi', 'Ekspor'];

/** Panduan menyiapkan video untuk YouTube, langkah demi langkah. Tidak ada yang diunggah dari sini. */
export function YouTubeDialog({ onClose }: { onClose: () => void }) {
  const [d, set] = useDraft(), empty = useEditor((s) => !s.project!.clips.length), step = Math.min(d.step, STEPS.length - 1), go = (n: number) => set({ step: n });
  useEffect(() => player.pause(), []);
  if (empty) return <Dialog title="Siapkan untuk YouTube" onClose={onClose} footer={<Button onClick={onClose}>Tutup</Button>}><p>Masukkan rekaman ke timeline dulu. Setelah videonya jadi, buka lagi panduan ini.</p></Dialog>;
  return (
    <Dialog wide title="Siapkan untuk YouTube" onClose={onClose} footer={<>
      <span className="grow hint">Tidak ada yang diunggah otomatis. Kamu sendiri yang mengunggahnya nanti.</span>
      {step > 0 && <Button tone="ghost" onClick={() => go(step - 1)}>Kembali</Button>}
      {step < STEPS.length - 1 && <Button tone="primary" onClick={() => go(step + 1)}>Lanjut</Button>}
      {step === STEPS.length - 1 && <Button onClick={onClose}>Tutup</Button>}
    </>}>
      <ol className="steps">
        {STEPS.map((name, i) => <li key={name}><button type="button" className={cx(i === step && 'on', i < step && 'past')} aria-current={i === step ? 'step' : undefined} onClick={() => go(i)}><i>{i < step ? <Check size={12} strokeWidth={3} /> : i + 1}</i>{name}</button></li>)}
      </ol>
      <div className="step-body">
        {step === 0 && <FormatStep />}
        {step === 1 && <ThumbStep />}
        {step === 2 && <TextStep />}
        {step === 3 && <ExportStep />}
      </div>
    </Dialog>
  );
}
