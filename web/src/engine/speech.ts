/** Letak ucapan di rekaman, untuk pengecilan musik otomatis di preview. Dicari server, lalu diingat selama halaman terbuka. */
import { speechNeeds, type Span, type SpeechLookup } from '../../../shared/sound.ts';
import type { Project } from '../../../shared/project.ts';
import { getMedia } from '../state/app.ts';

/** panjang satu bagian; harus sama dengan VOICE_PART di server */
const PART = 120;
const known = new Map<string, Map<number, Span[]>>(), asking = new Set<string>();
const parts = (from: number, to: number) => Array.from({ length: Math.floor(Math.max(from, to - 1e-6) / PART) - Math.floor(from / PART) + 1 }, (_, i) => Math.floor(from / PART) + i);
const keyOf = (id: string, track: number) => `${id}@${getMedia(id)?.createdAt ?? ''}/${track}`;

/** Ucapan yang sudah diketahui untuk proyek ini. Yang belum diminta sekarang; `ready` dipanggil setiap ada yang baru. */
export function speechFor(p: Project, ready: () => void): SpeechLookup {
  const whole = new Map<string, boolean>();
  for (const n of speechNeeds(p, getMedia)) {
    const key = keyOf(n.mediaId, n.track), have = known.get(key);
    for (const part of parts(n.start, n.end)) {
      if (have?.has(part)) { whole.set(key, whole.get(key) ?? true); continue; }
      whole.set(key, false);
      const ask = `${key}/${part}`;
      if (asking.has(ask)) continue;
      asking.add(ask);
      void fetch(`/api/media/${encodeURIComponent(n.mediaId)}/voice?track=${n.track}&from=${part * PART}&to=${(part + 1) * PART}`).then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const { spans } = await r.json() as { spans: Span[] }, map = known.get(key) ?? new Map<number, Span[]>();
        map.set(part, spans);
        known.set(key, map);
        asking.delete(ask);
        ready();
        // Gagal: jangan ditanya terus-menerus; sampai berhasil, voice over dianggap berbicara sepanjang baloknya.
      }).catch(() => setTimeout(() => asking.delete(ask), 10_000));
    }
  }
  return (id, track) => { const key = keyOf(id, track); return whole.get(key) ? [...known.get(key)!.entries()].sort((a, b) => a[0] - b[0]).flatMap(([, s]) => s) : null; };
}
