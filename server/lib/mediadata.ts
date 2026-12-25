/** Data turunan per media (gerakan, sambungan, info teknis) yang dibuat saat impor. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOTION_FILE } from '../../shared/camera.ts';
import type { Media } from '../../shared/project.ts';
import type { SeamTrack } from './calibrate.ts';
import { DIR } from './paths.ts';
import { upgradeMotion } from './stabilize.ts';

export interface Tech {
  /** blok parameter lensa siap pakai (insv) */
  lensA?: number[];
  lensB?: number[];
  seam?: SeamTrack;
  fullRange: boolean;
  /** filter normalisasi warna untuk sumber non-BT.709 / HDR; kosong bila tidak perlu */
  colorFix: string;
  /** video biasa: penyatu garis TV, dan filter supaya pikselnya persegi dan ukurannya genap */
  deinterlace?: string;
  shape?: string;
  /** piksel per radian di tengah lensa, untuk memilih supersampling */
  density: number;
}
export const mediaDir = (id: string) => join(DIR.media, id);
export const mediaFile = (id: string, name: string) => join(DIR.media, id, name);

const LIMIT = 24;
function memo<T>(load: (id: string) => T) {
  const m = new Map<string, T>();
  return (id: string, stamp: string): T => {
    const key = `${id}|${stamp}`;
    if (!m.has(key)) { if (m.size >= LIMIT) m.delete(m.keys().next().value!); m.set(key, load(id)); }
    return m.get(key)!;
  };
}
const loadTech = memo((id) => JSON.parse(readFileSync(mediaFile(id, 'tech.json'), 'utf8')) as Tech);
const loadMotion = memo((id) => {
  const f = mediaFile(id, MOTION_FILE);
  if (!existsSync(f)) return upgradeMotion(mediaDir(id));
  const b = readFileSync(f);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
});
export const techOf = (m: Media) => loadTech(m.id, m.createdAt);
export const motionOf = (m: Media) => (m.hasMotion ? loadMotion(m.id, m.createdAt) : null);
