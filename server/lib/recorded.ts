/** Kapan dan di mana sebuah rekaman diambil, menurut catatan di dalam filenya. */
import { existsSync } from 'node:fs';
import type { Fix } from '../../shared/gpx.ts';
import type { Media, Project } from '../../shared/project.ts';
import { mediaOf } from '../../shared/project.ts';
import { probe } from './ffmpeg.ts';
import { insvGps } from './insv.ts';
import { findMedia, saveMedia } from './store.ts';

/** Jam mulai rekaman dari hasil ffprobe, detik unix. Kamera yang jamnya belum disetel menulis tahun 1904 atau 1970, jadi diabaikan. */
export function recordedAt(info: any): number | undefined {
  const tags = [info.format?.tags, ...(info.streams ?? []).map((s: any) => s.tags)].filter(Boolean), text = tags.map((t: any) => t['com.apple.quicktime.creationdate'] ?? t.creation_time).find(Boolean), v = text ? Date.parse(String(text).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) / 1000 : NaN;
  return v > 1e9 ? v : undefined;
}
/** Media yang diimpor sebelum jam rekaman dicatat dibaca sekarang. */
export async function fillTimes(p: Project): Promise<void> {
  const ids = new Set([...p.clips.map((c) => c.mediaId), ...p.overlays.flatMap((o) => mediaOf(o) ?? [])]);
  for (const id of ids) {
    const m = findMedia(id);
    if (!m || m.recordedAt !== undefined || (m.kind !== 'insv' && m.kind !== 'equirect' && m.kind !== 'video')) continue;
    // Versi mundur dan gerak lambat tidak lagi berjalan searah dengan jam aslinya.
    if (m.derived || !existsSync(m.path)) continue;
    const at = await probe(m.path).then(recordedAt, () => undefined);
    if (at !== undefined) saveMedia(Object.assign(m, { recordedAt: at }));
  }
}
export async function gpsOf(m: Media): Promise<Fix[]> { return m.kind === 'insv' && existsSync(m.path) ? insvGps(m.path) : []; }
