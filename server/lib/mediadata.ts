/** Data turunan per media (gerakan, sambungan, info teknis) yang dibuat saat impor. */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOTION_FILE } from '../../shared/camera.ts';
import type { Media } from '../../shared/project.ts';
import { STEADY_FILE, steadyValid } from '../../shared/steady.ts';
import { provideShake } from '../../shared/warp.ts';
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
  /** jumlah bit per warna pada rekaman asli; kosong = 8 */
  depth?: number;
  /** piksel per radian di tengah lensa, untuk memilih supersampling */
  density: number;
}
export const mediaDir = (id: string) => join(DIR.media, id);
export const mediaFile = (id: string, name: string) => join(DIR.media, id, name);
/** Topeng penghapus latar; `preview` = gambar kecil dan topengnya bertumpuk dalam satu video (lihat matte.ts). */
export const matteFile = (id: string, file: string, preview = false) => mediaFile(id, `matte-${file}${preview ? '.lihat' : ''}.mp4`);

const LIMIT = 24;
function memo<T>(load: (id: string) => T) {
  const m = new Map<string, T>();
  return Object.assign((id: string, stamp: string): T => {
    const key = `${id}|${stamp}`;
    if (!m.has(key)) { if (m.size >= LIMIT) m.delete(m.keys().next().value!); m.set(key, load(id)); }
    return m.get(key)!;
  }, { clear: () => m.clear() });
}
const loadTech = memo((id) => JSON.parse(readFileSync(mediaFile(id, 'tech.json'), 'utf8')) as Tech);
const loadMotion = memo((id) => {
  const f = mediaFile(id, MOTION_FILE);
  if (!existsSync(f)) return upgradeMotion(mediaDir(id));
  const b = readFileSync(f);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
});
export function saveTech(id: string, t: Tech): void { writeFileSync(mediaFile(id, 'tech.json'), JSON.stringify(t)); loadTech.clear(); }
export const techOf = (m: Media) => loadTech(m.id, m.createdAt);
export const motionOf = (m: Media) => (m.hasMotion ? loadMotion(m.id, m.createdAt) : null);

const loadShake = memo((id) => {
  const b = readFileSync(mediaFile(id, STEADY_FILE)), d = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4)));
  return steadyValid(d) ? d : null;
});
/** Tanda waktu data goyangan rekaman biasa; 0 = belum dibaca (lihat shake.ts). Ikut kunci potongan ekspor. */
export const shakeStamp = (id: string): number => { const f = mediaFile(id, STEADY_FILE); return existsSync(f) ? statSync(f).mtimeMs : 0; };
provideShake((id) => { const at = shakeStamp(id); return at ? loadShake(id, String(at)) : null; });
