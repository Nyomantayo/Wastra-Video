import type { Project } from '../../../shared/project.ts';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function diff<T extends { id: string }>(before: T[], after: T[], noun: string): string[] {
  const old = new Map(before.map((x) => [x.id, x])), out: string[] = [];
  const added = after.filter((x) => !old.has(x.id)).length;
  const removed = before.filter((x) => !after.some((y) => y.id === x.id)).length;
  const changed = after.filter((x) => old.has(x.id) && !same(old.get(x.id), x)).length;
  if (added) out.push(`${added} ${noun} ditambah`);
  if (removed) out.push(`${removed} ${noun} dihapus`);
  if (changed) out.push(`${changed} ${noun} diubah`);
  return out;
}

/** Ringkasan singkat perbedaan dua versi proyek, untuk pemberitahuan perubahan dari luar. */
export function describeChange(a: Project, b: Project): string {
  const parts = [...diff(a.clips, b.clips, 'klip'), ...diff(a.overlays, b.overlays, 'teks/gambar'), ...diff(a.audio, b.audio, 'audio'), ...diff(a.captions.items, b.captions.items, 'teks otomatis'), ...diff(a.markers, b.markers, 'penanda')];
  const order = (p: Project) => p.clips.map((c) => c.id).join();
  if (!parts.length && order(a) !== order(b)) parts.push('urutan klip');
  if (!parts.length && a.overlays.map((o) => o.id).join() !== b.overlays.map((o) => o.id).join()) parts.push('urutan lapisan');
  if (!same(a.canvas, b.canvas)) parts.push('kanvas');
  if (a.output !== b.output) parts.push('tujuan video');
  const { items: _a, ...styleA } = a.captions, { items: _b, ...styleB } = b.captions;
  if (!same(styleA, styleB)) parts.push('gaya teks otomatis');
  if (!same(a.ducking, b.ducking)) parts.push('peredam musik');
  if (!same(a.tracks, b.tracks)) parts.push('kontrol trek');
  if (!same(a.range, b.range)) parts.push('bagian yang ditandai');
  if (a.name !== b.name) parts.push('nama proyek');
  return parts.slice(0, 3).join(', ');
}
