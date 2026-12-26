import { CircleAlert, CircleCheck, Clock, ExternalLink, MessageSquareWarning, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkPc, summary, type Finding } from '../../../../shared/pc.ts';
import { useApp } from '../../state/app.ts';
import { setUi } from '../../state/ui.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Button, cx, Section, Spinner, Switch } from '../../ui/kit.tsx';
import { ExtraCard } from './ExtraCard.tsx';
import { browserInfo, checkUpdate, greeted, loadSetup, loadUpdate, setUpdates, useSetup } from './setup.ts';

const ICONS = { ok: CircleCheck, warn: TriangleAlert, bad: CircleAlert, wait: Clock }, SPOKEN = { ok: 'Aman', warn: 'Catatan', bad: 'Perlu dibereskan', wait: 'Belum diperiksa' };
function Item({ f }: { f: Finding }) {
  const Icon = ICONS[f.tone];
  return (
    <li className={cx('finding', f.tone)}>
      <Icon size={17} aria-label={SPOKEN[f.tone]} />
      <div>
        <b>{f.title}</b>
        <p className="hint">{f.text}</p>
        {f.todo && <p className="hint todo">{f.todo}</p>}
        {f.link && <a className="btn small" href={f.link.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />{f.link.label}</a>}
      </div>
    </li>
  );
}

/** Dibuka otomatis sebagai sambutan pada kali pertama, lalu lewat tombol di halaman depan. */
export function SetupDialog({ onClose }: { onClose: () => void }) {
  const [welcome] = useState(() => !greeted.get() && !useApp.getState().projects?.length), { pc, extras, checking, error, update } = useSetup();
  useEffect(() => { greeted.set('1'); void loadSetup(); loadUpdate(); }, []);
  const list = pc ? checkPc(pc, browserInfo()) : [], sum = summary(list), trouble = list.filter((f) => f.tone !== 'ok'), fine = list.filter((f) => f.tone === 'ok');
  // Yang menyelesaikan masalah ditaruh di atas; sisanya boleh kapan saja.
  const needed = extras?.filter((x) => x.offered && !x.ready && list.some((f) => f.extra === x.id && (f.tone !== 'ok'))) ?? [], others = extras?.filter((x) => x.offered && !x.required && !needed.includes(x)) ?? [];
  const blocked = sum.tone === 'bad';
  return (
    <Dialog title={welcome ? 'Selamat datang di Wastra Video' : 'Komputer & fitur'} onClose={onClose} wide footer={<>
      <Button tone="ghost" icon={MessageSquareWarning} onClick={() => setUi({ dialog: 'report' })}>Laporkan masalah</Button>
      <span className="grow" />
      <Button tone="ghost" icon={RefreshCw} busy={checking && !!pc} onClick={() => void loadSetup(true)}>Periksa lagi</Button>
      <Button tone={blocked ? undefined : 'primary'} onClick={onClose}>{welcome ? (blocked ? 'Nanti saja' : 'Mulai mengedit') : 'Tutup'}</Button>
    </>}>
      <div className="setup">
        {welcome && <p>Semua diproses di komputermu: tanpa akun, tanpa unggah, dan proyekmu tersimpan sendiri. Sebelum mulai, ini hasil pemeriksaan komputernya.</p>}
        {error && !pc && <p className="note bad" role="alert">{error}</p>}
        {!pc ? !error && <div className="empty"><Spinner size={20} /><p>Memeriksa komputer…</p></div> : <>
          <p className={cx('setup-sum', sum.tone)} role="status">{sum.text}</p>
          {trouble.length > 0 && <ul className="findings">{trouble.map((f) => <Item key={f.id} f={f} />)}</ul>}
          {needed.map((x) => <ExtraCard key={x.id} x={x} primary />)}
          {fine.length > 0 && <Section title="Yang sudah beres" aside={fine.length} open={!trouble.length}><ul className="findings">{fine.map((f) => <Item key={f.id} f={f} />)}</ul></Section>}
          {others.length > 0 && <Section title="Fitur pilihan" aside={`${others.filter((x) => x.ready).length} dari ${others.length} terpasang`} open={!blocked}>
            <p className="hint">Boleh dipasang kapan saja. Setelah terpasang, semuanya jalan tanpa internet.</p>
            <div className="extras">{others.map((x) => <ExtraCard key={x.id} x={x} />)}</div>
          </Section>}
          {update && <Section title="Versi aplikasi" aside={update.current} open={!!update.latest}>
            {update.latest && <p>Versi {update.latest.version} sudah ada. <a href={update.latest.url} target="_blank" rel="noreferrer">Lihat dan unduh</a></p>}
            <Switch checked={update.enabled} onChange={(v) => void setUpdates(v)} label="Beri tahu kalau ada versi baru" hint="Paling banyak sekali sehari aplikasi membaca daftar versi di GitHub. Tidak ada data tentangmu atau proyekmu yang dikirim." />
            {update.enabled && <div><Button size="small" icon={RefreshCw} onClick={() => void checkUpdate()}>Cek sekarang</Button></div>}
          </Section>}
        </>}
      </div>
    </Dialog>
  );
}
