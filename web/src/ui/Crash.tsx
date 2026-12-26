import { TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button, Empty } from './kit.tsx';

/** Tanpa ini, satu galat di mana pun membuat seluruh halaman kosong dan pemakai mengira proyeknya hilang. */
export class Crash extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="page-wait">
        <Empty icon={TriangleAlert} title="Tampilannya berhenti">
          <p>Proyekmu aman, semua yang sudah tersimpan tetap ada. Muat ulang untuk melanjutkan. Kalau terjadi lagi, buka beranda, lalu Komputer & fitur, Laporkan masalah.</p>
          <div className="row" style={{ justifyContent: 'center' }}><Button onClick={() => { location.hash = ''; location.reload(); }}>Ke beranda</Button><Button tone="primary" onClick={() => location.reload()}>Muat ulang</Button></div>
        </Empty>
      </div>
    );
  }
}
