/** Edit lewat teks: kata yang diucapkan di klip-klip timeline. Potongannya sendiri dihitung shared/speech.ts. */
import { body, on, oneOf } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { enqueue } from '../lib/jobs.ts';
import { findMedia, getProject } from '../lib/store.ts';
import { whisperReady, type Language } from '../lib/whisper.ts';
import { knownSpeech, learnSpeech } from '../lib/words.ts';
import type { Project } from '../../shared/project.ts';
import { hasSound } from '../../shared/sound.ts';
import type { MediaSpeech } from '../../shared/speech.ts';

const LANGUAGES = ['id', 'en', 'auto'] as const;
/** Bagian rekaman yang terdengar di timeline, per media. */
function heard(p: Project): { id: string; ranges: [number, number][] }[] {
  const all = new Map<string, [number, number][]>();
  // Suara yang dipisahkan tetap milik klipnya: memotong katanya memotong keduanya.
  for (const c of p.clips) if (hasSound(c, p.audio) && findMedia(c.mediaId)?.hasAudio) all.set(c.mediaId, [...(all.get(c.mediaId) ?? []), [c.in, c.out]]);
  return [...all].map(([id, ranges]) => ({ id, ranges }));
}
function speechOf(p: Project, language: Language) {
  const media: Record<string, MediaSpeech> = {};
  let missing = 0;
  for (const { id, ranges } of heard(p)) { const { missing: m, ...s } = knownSpeech(id, ranges, language); media[id] = s; missing += m; }
  return { language, media, /** detik rekaman yang belum pernah didengarkan */ missing: Math.round(missing), exact: Object.values(media).every((m) => m.exact) };
}

on('GET', '/api/projects/:id/speech', ({ p, q }) => speechOf(getProject(p[0]!).project, oneOf(q.get('language'), LANGUAGES, 'language', 'id')));
on('POST', '/api/projects/:id/speech', async ({ req, p }) => {
  const b = await body(req), id = p[0]!, { project } = getProject(id), language = oneOf(b.language, LANGUAGES, 'language', 'id');
  if (!heard(project).length) throw new UserError('Belum ada klip yang bersuara di timeline. Tambahkan klip dulu, atau naikkan volume suara aslinya.');
  if (!whisperReady()) throw new UserError('Pengenal ucapan belum terpasang. Jalankan sekali: npm run setup-whisper (mengunduh sekitar 635 MB).', 503);
  return enqueue('analyze', `Mendengarkan ucapan: ${project.name}`, { projectId: id }, async ({ signal, progress }) => {
    // Dibaca lagi saat giliran tiba, karena proyek bisa berubah selama mengantre.
    const now = getProject(id).project;
    await learnSpeech(heard(now), language, { signal, progress });
    const s = speechOf(now, language);
    return { result: { language, words: Object.values(s.media).reduce((n, m) => n + m.words.length, 0), missing: s.missing } };
  });
});
