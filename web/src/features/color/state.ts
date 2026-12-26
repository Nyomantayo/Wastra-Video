/** Alat warna di preview: banding sebelum/sesudah, area yang sedang diatur, dan pipet. */
import { create } from 'zustand';
import type { Mask } from '../../../../shared/project.ts';
import { whiteFrom } from '../../../../shared/match.ts';
import { pickFrom } from '../../../../shared/mask.ts';
import { player } from '../../engine/player.ts';
import { currentClip } from '../../lib/actions.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';

interface ColorUi {
  /** letak garis banding, 0..1; null = tidak membandingkan */
  split: number | null;
  /** tombol "lihat aslinya" sedang ditahan */
  held: boolean;
  zebra: boolean;
  /** area warna yang sedang diatur */
  mask: { clip: string; mask: string } | null;
  /** batas area itu sedang diperlihatkan sebagai warna merah */
  area: boolean;
  /** klik berikutnya di preview mengambil warna */
  pipette: { kind: 'white' } | { kind: 'mask'; mask: string } | null;
}
export const useColor = create<ColorUi>(() => ({ split: null, held: false, zebra: false, mask: null, area: false, pipette: null }));
const set = useColor.setState;

/** Pemutar mengikuti keadaan di atas; satu tempat supaya tidak ada tombol yang lupa mengembalikannya. */
useColor.subscribe((s, old) => {
  if (s.split !== old.split || s.held !== old.held) player.setBefore(s.held ? 'all' : s.split);
  if (s.mask !== old.mask || s.area !== old.area) player.setShowMask(s.area ? s.mask : null);
  if (s.zebra !== old.zebra) player.setZebra(s.zebra);
});
export const resetColor = () => set({ split: null, held: false, zebra: false, mask: null, area: false, pipette: null });

export const chooseMask = (mask: ColorUi['mask']) => set((s) => ({ mask, area: mask ? s.area : false, pipette: null }));
export function startPipette(pipette: ColorUi['pipette']) {
  if (!currentClip()) { toast('Letakkan playhead di atas klipnya dulu, lalu ambil warnanya.'); return; }
  player.pause();
  set({ pipette, held: false });
}
export const stopPipette = () => set({ pipette: null });

/** Klik pipet pada titik x,y (0..1) di preview. */
export function pickAt(x: number, y: number) {
  const c = currentClip(), p = useColor.getState().pipette;
  if (!c || !p) return;
  if (p.kind === 'white') {
    const rgb = player.sample(x, y, 'white'), white = rgb && whiteFrom(rgb);
    // Pipet tetap aktif supaya pemakai tinggal mencoba titik lain.
    if (!white) { toast('Bagian itu terlalu gelap atau terlalu terang untuk dijadikan patokan. Coba klik benda putih atau abu-abu lain.'); return; }
    commit([{ op: 'clip.update', id: c.clip.id, patch: { color: { white } } }]);
    toast('Warna disesuaikan dari titik itu. Belum pas? Klik titik lain.', { key: 'white' });
    return;
  }
  const i = c.clip.masks.findIndex((m) => m.id === p.mask), rgb = i < 0 ? null : player.sample(x, y, i);
  if (!rgb) return;
  putMask(c.clip, p.mask, { pick: pickFrom(rgb) });
  set({ pipette: null, area: true });
}

/** Ubah satu area warna milik klip. */
export const maskOps = (clip: { id: string; masks: Mask[] }, id: string, patch: Partial<Omit<Mask, 'id'>>) =>
  [{ op: 'clip.update' as const, id: clip.id, patch: { masks: clip.masks.map((m) => (m.id === id ? { ...m, ...patch } : m)) } }];
export const putMask = (clip: { id: string; masks: Mask[] }, id: string, patch: Partial<Omit<Mask, 'id'>>) => commit(maskOps(clip, id, patch));

// Area yang dipilih dilepas begitu pemakai memilih hal lain atau klipnya hilang.
useEditor.subscribe((s) => {
  const m = useColor.getState().mask;
  if (m && (s.selection?.id !== m.clip || !s.project?.clips.some((c) => c.id === m.clip && c.masks.some((x) => x.id === m.mask)))) chooseMask(null);
});
