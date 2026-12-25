import type { Media } from '../../../../shared/project.ts';
import { getMedia, putMedia, whenReady } from '../../state/app.ts';

/** Media baru dari server sampai siap dipakai. Kabar "siap" bisa tiba lebih dulu lewat SSE, jadi keadaan lama tidak boleh menimpanya. */
export async function mediaReady(m: Media): Promise<Media> {
  if (getMedia(m.id)?.status !== 'ready') putMedia(m);
  const timer = setInterval(() => void fetch(`/api/media/${encodeURIComponent(m.id)}`).then((r) => (r.ok ? r.json() : null)).then((x: Media | null) => { if (x && x.status !== 'processing') putMedia(x); }).catch(() => {}), 2500);
  try { return await whenReady(m.id); } finally { clearInterval(timer); }
}
