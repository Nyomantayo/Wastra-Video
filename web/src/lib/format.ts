import type { Media } from '../../../shared/project.ts';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 75.5 -> "1:15.5" */
export function clock(sec: number, digits = 1): string {
  const f = 10 ** digits, total = Math.round(Math.max(0, sec) * f) / f;
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const ss = digits ? s.toFixed(digits).padStart(digits + 3, '0') : pad(Math.floor(s));
  return h ? `${h}:${pad(m)}:${ss}` : `${m}:${ss}`;
}
/** Kode waktu menit:detik:frame. */
export function timecode(sec: number, fps: number): string {
  const rate = Math.round(fps), frames = Math.round(Math.max(0, sec) * fps);
  const s = Math.floor(frames / rate);
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}:${pad(frames % rate)}`;
}
export function bytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace('.', ',')} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  return `${n > 0 ? Math.max(1, Math.round(n / 1e3)) : 0} KB`;
}
export function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'baru saja';
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} hari lalu`;
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}
export const percent = (v: number) => `${Math.round(v * 100)}%`;
export const baseName = (name: string) => name.replace(/\.[^.]+$/, '');

export function mediaDetail(m: Media): string {
  const parts: string[] = [];
  if (m.is360) parts.push('360°');
  if (m.kind !== 'image' && m.duration) parts.push(clock(m.duration, 0));
  if (m.kind === 'image' && m.width) parts.push(`${m.width}×${m.height}`);
  if (m.size) parts.push(bytes(m.size));
  return parts.join(' · ');
}
