import { Bot, HardDrive } from 'lucide-react';
import type { ReactNode } from 'react';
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
      <Button tone="ghost" icon={Bot} onClick={() => setUi({ dialog: 'agent' })}>AI agent</Button>
      <Button tone="ghost" icon={HardDrive} onClick={() => setUi({ dialog: 'storage' })}>{free ? `Sisa ${bytes(free)}` : 'Penyimpanan'}</Button>
    </header>
  );
}

export function Offline() {
  const online = useApp((s) => s.online);
  return online ? null : <div className="offline" role="status">Terputus dari server editor. Menyambung lagi otomatis…</div>;
}
