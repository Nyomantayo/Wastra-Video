import { Bot, HardDrive } from 'lucide-react';
import type { ReactNode } from 'react';
import { bytes } from '../lib/format.ts';
import { useApp } from '../state/app.ts';
import { setUi } from '../state/ui.ts';
import { Button } from '../ui/kit.tsx';

/** Cincin berundak khas tenun (juga 360 derajat) dengan tombol putar. Gambar yang sama ada di assets/brand. */
export const Logo = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="52 52 408 408" aria-hidden>
    <path fill="#d14b32" fillRule="evenodd" d="M202 58h108v36h36v36h36v36h36v36h36v108h-36v36h-36v36h-36v36h-36v36h-108v-36h-36v-36h-36v-36h-36v-36h-36v-108h36v-36h36v-36h36v-36h36v-36zM202 94h108v36h36v36h36v36h36v108h-36v36h-36v36h-36v36h-108v-36h-36v-36h-36v-36h-36v-108h36v-36h36v-36h36v-36z" />
    <path fill="#f2b632" fillRule="evenodd" d="M202 94h108v36h36v36h36v36h36v108h-36v36h-36v36h-36v36h-108v-36h-36v-36h-36v-36h-36v-108h36v-36h36v-36h36v-36zM202 130h108v36h36v36h36v108h-36v36h-36v36h-108v-36h-36v-36h-36v-108h36v-36h36v-36z" />
    <path fill="#f6ecdc" d="M238 94h36v36h-36zM238 382h36v36h-36zM94 238h36v36h-36zM382 238h36v36h-36z" />
    <path fill="#f6ecdc" stroke="#f6ecdc" strokeWidth="18" strokeLinejoin="round" d="M222 202l92 54-92 54z" />
  </svg>
);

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
