import { Bot, HardDrive, MonitorCheck } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { QueueButton } from '../features/export/Chip.tsx';
import { bytes } from '../lib/format.ts';
import { useApp } from '../state/app.ts';
import { setUi } from '../state/ui.ts';
import { Button } from '../ui/kit.tsx';

/** Tiga helai kain yang saling menindih tanpa ujung (360 derajat), dengan tombol putar di tengahnya. Sumbernya ada di assets/brand. */
export const Logo = ({ size = 26 }: { size?: number }) => <img src="/logo.svg" width={size} height={size} alt="" />;

export function TopBar({ children }: { children?: ReactNode }) {
  const free = useApp((s) => s.health?.disk.freeBytes);
  return (
    <header className="home-bar">
      {children ?? <span className="brand"><Logo />Wastra Video</span>}
      <span className="grow" />
      <QueueButton />
      <Button tone="ghost" icon={Bot} onClick={() => setUi({ dialog: 'agent' })}>AI agent</Button>
      <Button tone="ghost" icon={MonitorCheck} onClick={() => setUi({ dialog: 'setup' })}>Komputer & fitur</Button>
      <Button tone="ghost" icon={HardDrive} onClick={() => setUi({ dialog: 'storage' })}>{free ? `Sisa ${bytes(free)}` : 'Penyimpanan'}</Button>
    </header>
  );
}

export function Offline() {
  const online = useApp((s) => s.online), unsaved = useApp((s) => s.unsaved), [long, setLong] = useState(false);
  useEffect(() => {
    setLong(false);
    if (online) return;
    const timer = setTimeout(() => setLong(true), 12_000);
    return () => clearTimeout(timer);
  }, [online]);
  if (online && !unsaved) return null;
  return (
    <div className="offline" role="status">
      {online ? 'Menyimpan perubahan yang tertunda…' : long ? 'Aplikasi Wastra Video tidak berjalan. Buka lagi dengan klik dua kali Wastra Video; halaman ini menyambung sendiri.' : 'Terputus sebentar. Menyambung lagi otomatis…'}
      {unsaved > 0 && ` ${unsaved} perubahan belum tersimpan, jangan tutup halaman ini.`}
    </div>
  );
}
