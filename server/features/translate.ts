/** Teks otomatis dalam dua bahasa: menerjemahkan di komputer sendiri, dan menyimpannya sebagai SRT atau VTT. */
import { body, on, oneOf } from '../http.ts';
import { captionText, guessLanguage, toSrt, toVtt, type Lang } from '../lib/captions.ts';
import { UserError } from '../lib/errors.ts';
import { enqueue, listJobs } from '../lib/jobs.ts';
import { editProject, getProject } from '../lib/store.ts';
import { TRANSLATE_HINT, translateReady } from '../lib/translate-models.ts';
import { translateTexts } from '../lib/translate.ts';

on('GET', '/api/translate', () => ({ ready: translateReady(), hint: translateReady() ? null : TRANSLATE_HINT }));
/** `to` = bahasa tujuan (bawaan: kebalikan bahasa teksnya). Yang sudah diterjemahkan dilewati, kecuali `all`. */
on('POST', '/api/projects/:id/captions/translate', async ({ req, p }) => {
  const b = await body(req), id = p[0]!, { project } = getProject(id), said = project.captions.items.map((c) => c.text).join(' ');
  if (!project.captions.items.length) throw new UserError('Proyek ini belum punya teks. Buat dulu lewat Teks otomatis.', 409);
  const from = guessLanguage(said), to: Lang = oneOf(b.to, ['id', 'en'], 'to', from === 'id' ? 'en' : 'id'), all = b.all === true;
  if (to === from) throw new UserError(`Teksnya sudah berbahasa ${to === 'id' ? 'Indonesia' : 'Inggris'}. Pilih bahasa yang satunya.`);
  if (!translateReady()) throw new UserError(TRANSLATE_HINT, 503, 'translate');
  const title = `Menerjemahkan teks: ${project.name}`, same = listJobs().find((j) => j.projectId === id && j.title === title && (j.status === 'queued' || j.status === 'running'));
  if (same) return same;
  return enqueue('analyze', title, { projectId: id }, async ({ signal, progress }) => {
    const { captions } = getProject(id).project, todo = captions.items.filter((c) => all || captions.second !== to || !c.translation);
    const got = await translateTexts(todo.map((c) => c.text), to, { signal, onProgress: (v) => progress(v * 0.98) });
    // Teks bisa diubah selama menunggu: hanya yang tulisannya masih sama yang diisi, waktunya tidak pernah disentuh.
    const made = new Map(todo.map((c, i) => [c.id, { text: c.text, translation: got[i]! }])), now = getProject(id).project.captions;
    let count = 0;
    const items = now.items.map(({ translation, ...c }) => {
      const x = made.get(c.id);
      if (x?.text === c.text) { count++; return { ...c, translation: x.translation.slice(0, 500) }; }
      return { ...c, ...(translation && now.second === to ? { translation } : {}) };
    });
    if (count) editProject(id, [{ op: 'captions.set', items }, { op: 'captions.update', patch: { second: to } }], b.origin);
    return { result: { count, language: to } };
  });
});

for (const [kind, type] of [['srt', 'application/x-subrip'], ['vtt', 'text/vtt']] as const) {
  // text=main (bawaan) | second | both
  on('GET', `/api/projects/:id/captions.${kind}`, ({ res, p, q }) => {
    const { project } = getProject(p[0]!), c = project.captions, which = oneOf(q.get('text') ?? undefined, ['main', 'second', 'both'], 'text', 'main');
    if (!c.items.length) throw new UserError('Proyek ini belum punya teks. Buat dulu lewat Teks otomatis.', 409);
    if (which !== 'main' && !c.items.some((x) => x.translation)) throw new UserError('Teksnya belum diterjemahkan. Klik Terjemahkan di Teks otomatis dulu.', 409);
    const items = captionText(c.items, which), data = Buffer.from(kind === 'srt' ? toSrt(items) : toVtt(items), 'utf8');
    const main = guessLanguage(c.items.map((x) => x.text).join(' ')), tail = which === 'both' ? '.dua-bahasa' : c.second ? `.${which === 'main' ? main : c.second}` : '', name = `${project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}${tail}.${kind}`;
    res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'content-length': data.length, 'cache-control': 'no-store', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
    res.end(data);
  });
}
