/** "Mulai dari contoh": kerangka proyek siap isi, bawaan dan buatan pemakai. */
import { CONTOH, contohSeconds } from '../../shared/contoh.ts';
import { body, on } from '../http.ts';
import { ensureSlotMedia, listOwn, removeOwn, saveOwn, startFrom } from '../lib/contoh.ts';
import { workspaceReady } from '../lib/paths.ts';
import { projectSummaries } from '../lib/store.ts';

// Proyek yang dibawa dari komputer lain bisa datang tanpa gambar penggantinya.
if (workspaceReady() && projectSummaries().some((p) => p.empty)) ensureSlotMedia();

on('GET', '/api/examples', () => ({ builtin: CONTOH.map((t) => ({ id: t.id, name: t.name, about: t.about, goal: t.goal, fields: t.fields, duration: contohSeconds(t), sections: t.sections.map(({ name, hint, seconds }) => ({ name, hint, seconds })) })), mine: listOwn() }));
on('POST', '/api/examples/:id/start', async ({ req, p }) => { const b = await body(req); return startFrom(p[0]!, { name: b.name && String(b.name), goal: b.goal && String(b.goal), values: b.values && typeof b.values === 'object' ? b.values : undefined }); });
on('POST', '/api/examples', async ({ req }) => { const b = await body(req); return saveOwn(String(b.projectId ?? ''), String(b.name ?? '')); });
on('DELETE', '/api/examples/:id', ({ p }) => { removeOwn(p[0]!); return { ok: true }; });
