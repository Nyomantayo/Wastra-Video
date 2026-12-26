import { Clapperboard, ScanFace, SunMedium } from 'lucide-react';
import { useState } from 'react';
import { useEditor } from '../../state/editor.ts';
import { setUi } from '../../state/ui.ts';
import { Button, Segmented } from '../../ui/kit.tsx';
import { Tool } from '../common/bits.tsx';
import { TaskStatus, useTask } from '../common/tasks.tsx';
import { SpeechTool } from '../speech/SpeechTool.tsx';
import { ZoomTool } from '../rekam/ZoomTool.tsx';
import { censorFaces, fixColors, type Scope } from './auto.ts';
import { FollowObject } from './FollowObject.tsx';

export function SmartPanel() {
  const clips = useEditor((s) => s.project!.clips.length), [face, setFace] = useState<Scope>('clip'), [color, setColor] = useState<Scope>('clip');
  const censor = useTask('censor').task, grade = useTask('grade').task;
  return (
    <div className="panel">
      <div className="panel-head"><h2>Alat pintar</h2></div>
      <div className="panel-body tools">
        <SpeechTool />
        <FollowObject />
        <ZoomTool />
        <Tool icon={ScanFace} title="Tutup wajah otomatis" text="Semua wajah dicari lalu diburamkan, dan ikut bergerak.">
          {clips > 1 && !censor && <ScopePick value={face} onChange={setFace} />}
          {censor ? <TaskStatus of="censor" onRetry={() => void censorFaces(face)} /> : <Button block icon={ScanFace} disabled={!clips} onClick={() => void censorFaces(face)}>Cari dan tutup wajah</Button>}
          <p className="hint">Wajah kecil atau menyamping bisa terlewat. Periksa lagi sebelum diunggah.</p>
        </Tool>
        <Tool icon={SunMedium} title="Perbaiki warna otomatis" text="Terang, kontras, dan warna disesuaikan dengan isi gambar.">
          {clips > 1 && !grade && <ScopePick value={color} onChange={setColor} />}
          {grade ? <TaskStatus of="grade" onRetry={() => void fixColors(color)} /> : <Button block icon={SunMedium} disabled={!clips} onClick={() => void fixColors(color)}>Perbaiki warna</Button>}
        </Tool>
        <Tool icon={Clapperboard} title="Edit otomatis" text="Pilih rekaman dan lama video. Bagian terbaik dipilih dan disusun untukmu.">
          <Button block icon={Clapperboard} onClick={() => setUi({ dialog: 'autoedit' })}>Susun video otomatis</Button>
        </Tool>
      </div>
    </div>
  );
}
const ScopePick = ({ value, onChange }: { value: Scope; onChange: (v: Scope) => void }) => <Segmented label="Berlaku untuk" value={value} onChange={onChange} options={[{ value: 'clip', label: 'Klip ini' }, { value: 'all', label: 'Semua klip' }]} />;
