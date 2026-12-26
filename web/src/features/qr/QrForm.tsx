import { QrCode, ScanLine } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ShapeOverlay } from '../../../../shared/project.ts';
import { drawShape } from '../../../../shared/shapes.ts';
import type { Pen } from '../../../../shared/pen.ts';
import { QR_KINDS, QR_MIN, QR_QUIET, qrFields, qrOf, qrText, qrWarnings, type QrFields, type QrKind } from '../../../../shared/qr.ts';
import { addOverlay } from '../../lib/actions.ts';
import { useEditor } from '../../state/editor.ts';
import { toastError } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, ColorField, Section, Slider, Switch } from '../../ui/kit.tsx';
import type { SetOverlay } from '../titles/fields.ts';
import { poseNow } from '../../lib/overlay-keys.ts';
import './qr.css';

const HELP: Record<QrKind, { main: string; hint: string; sample: string; extra?: string; extraSample?: string }> = {
  link: { main: 'Alamat tautan', hint: 'Halaman pemesanan, profil Instagram, atau situs desa', sample: 'instagram.com/namadesa' },
  wa: { main: 'Nomor WhatsApp', hint: 'Penonton langsung masuk ke obrolan denganmu', sample: '0812 3456 7890', extra: 'Pesan yang sudah tertulis (boleh kosong)', extraSample: 'Halo, saya mau pesan' },
  wifi: { main: 'Nama wifi', hint: 'Tamu tersambung tanpa mengetik sandi. Sandinya bisa dibaca siapa pun yang memindai, jadi jangan dipasang di video yang ditonton umum', sample: 'Homestay Melati', extra: 'Sandi', extraSample: 'kosongkan bila tanpa sandi' },
  lokasi: { main: 'Nama tempat atau koordinat', hint: 'Membuka peta di ponsel penonton. Koordinat paling tepat, misalnya -7.2048, 109.9061. Tautan Google Maps juga bisa', sample: 'Desa Wisata Dieng Kulon' },
  telepon: { main: 'Nomor telepon', hint: 'Penonton langsung bisa menelepon', sample: '0812 3456 7890' },
  teks: { main: 'Teks', hint: 'Muncul di layar ponsel penonton', sample: 'Kode diskon: LIBURAN' },
};
/** Isian sesuai jenisnya. Nomor lokal diubah sendiri ke bentuk internasional. */
export function QrForm({ v, onChange, focus }: { v: QrFields; onChange: (v: QrFields) => void; focus?: boolean }) {
  const h = HELP[v.kind], Main = v.kind === 'teks' ? 'textarea' : 'input';
  return (
    <div className="stack">
      <div className="cat-chips" role="group" aria-label="Jenis isi">{(Object.keys(QR_KINDS) as QrKind[]).map((k) => <button key={k} type="button" aria-pressed={v.kind === k} onClick={() => onChange({ ...v, kind: k })}>{QR_KINDS[k]}</button>)}</div>
      <label className="qr-field"><span className="label">{h.main}</span><Main className="field" autoFocus={focus} value={v.main} maxLength={600} placeholder={h.sample} onChange={(e) => onChange({ ...v, main: e.target.value })} /></label>
      {h.extra && <label className="qr-field"><span className="label">{h.extra}</span><input className="field" value={v.extra} maxLength={300} placeholder={h.extraSample} onChange={(e) => onChange({ ...v, extra: e.target.value })} /></label>}
      <p className="hint">{h.hint}.</p>
    </div>
  );
}

const LOOK = { type: 'shape', shape: 'qr', fill: '#14171a', motifColor: '#ffffff', radius: 0.05, shadow: true, animIn: 'pop', animOut: 'zoom' } as const;
/** Lebar yang aman dipindai untuk isi ini, dalam pecahan sisi terpendek layar. */
function goodWidth(code: string): number { try { return Math.max(0.32, Math.ceil(((QR_MIN + 1) * (qrOf(code).size + QR_QUIET * 2) * 100) / 1080) / 100); } catch { return 0.32; } }

function Picture({ code }: { code: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, ctx = c.getContext('2d')!, S = c.width;
    ctx.clearRect(0, 0, S, S);
    ctx.save(); ctx.translate(S / 2, S / 2);
    drawShape(ctx as unknown as Pen, ShapeOverlay.parse({ ...LOOK, shadow: false, id: 'x', start: 0, duration: 5, width: 1, height: 1, code }), S, { drawn: 1, progress: 1 });
    ctx.restore();
  }, [code]);
  return <canvas ref={ref} width={420} height={420} aria-label="Gambar kode QR" />;
}

export function QrDialog({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState<QrFields>({ kind: 'link', main: '', extra: '' }), code = qrText(v);
  const problem = useMemo(() => { try { if (code) qrOf(code); return null; } catch (e) { return (e as Error).message; } }, [code]);
  const add = () => { const width = goodWidth(code); addOverlay({ ...LOOK, code, width, height: width, x: 0.84, y: 0.68, duration: 8 }); onClose(); };
  return (
    <Dialog title="Kode QR" onClose={onClose} footer={<><Button tone="ghost" onClick={onClose}>Batal</Button><Button tone="primary" icon={QrCode} disabled={!code || !!problem} onClick={add}>Pasang di video</Button></>}>
      <div className="qr-dialog">
        <QrForm v={v} onChange={setV} focus />
        <div className="stack">
          <Picture code={problem ? '' : code} />
          {problem ? <p className="note bad">{problem}</p> : code ? <p className="hint qr-text">{code}</p> : <p className="hint">Kodenya muncul begitu isiannya lengkap.</p>}
        </div>
      </div>
      <p className="hint" style={{ marginTop: 14 }}>Dibuat di komputermu, tidak dikirim ke mana pun. Orang yang menonton di ponsel tidak bisa memindai layarnya sendiri, jadi tulis juga tautannya di keterangan video.</p>
    </Dialog>
  );
}

interface Check { id: string; ok: boolean; problem: string | null; damage: number }
/** Panel kanan untuk kode yang sudah terpasang. */
export function QrInspector({ o, set }: { o: ShapeOverlay; set: SetOverlay }) {
  const [v, setV] = useState(() => qrFields(o.code)), [check, setCheck] = useState<{ rev: number; r: Check } | 'busy' | null>(null), id = useEditor((s) => s.project!.id), rev = useEditor((s) => s.project!.rev), size = Math.min(o.width, o.height), warnings = qrWarnings({ ...o, opacity: poseNow(o).opacity });
  // Undo atau perubahan dari AI agent mengganti isinya dari luar.
  useEffect(() => { if (qrText(v) !== o.code) setV(qrFields(o.code)); }, [o.code]);
  const timer = useRef(0);
  const edit = (n: QrFields) => { setV(n); clearTimeout(timer.current); const code = qrText(n); if (!code || code === o.code) return; try { qrOf(code); } catch { return; } set({ code }, false); timer.current = window.setTimeout(() => set({ code }), 600); };
  const test = async () => { setCheck('busy'); try { const { codes } = (await (await fetch(`/api/projects/${encodeURIComponent(id)}/qr`)).json()) as { codes: Check[] }, r = codes.find((c) => c.id === o.id); setCheck(r ? { rev, r } : null); } catch (e) { setCheck(null); toastError(e); } };
  const now = check && check !== 'busy' && check.rev === rev ? check.r : null;
  return (
    <>
      <Section title="Isi kode">
        <QrForm v={v} onChange={edit} />
        {warnings.map((w) => <p key={w} className="note bad" role="status">{w}</p>)}
        <Button size="small" icon={ScanLine} busy={check === 'busy'} onClick={() => void test()}>Uji terbaca</Button>
        {now && <p className={now.ok ? 'note' : 'note bad'} role="status">{now.ok ? (now.damage > 0.3 ? 'Terbaca, tetapi hampir gagal. Perbesar atau jauhkan dari gambar yang ramai.' : 'Terbaca dengan jelas pada gambar hasil ekspor.') : now.problem}</p>}
      </Section>
      <Section title="Tampilan">
        <Slider label="Ukuran" value={size} min={0.1} max={Math.max(1, size)} step={0.005} mul={100} onChange={(s, f) => set({ width: s, height: s }, f)} />
        <ColorField label="Warna kode" value={o.fill ?? '#14171a'} onChange={(fill, f) => set({ fill }, f)} />
        <ColorField label="Warna dasar" value={o.motifColor} onChange={(motifColor, f) => set({ motifColor }, f)} />
        <Slider label="Sudut membulat" value={o.radius} min={0} max={0.12} step={0.005} mul={800} unit="%" onChange={(radius, f) => set({ radius }, f)} />
        <Switch label="Bayangan" checked={o.shadow} onChange={(shadow) => set({ shadow })} />
      </Section>
    </>
  );
}
