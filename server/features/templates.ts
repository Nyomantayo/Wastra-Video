/** Template judul: bawaan dan buatan pemakai. */
import { builtinTemplates } from '../../shared/templates.ts';
import { body, on } from '../http.ts';
import { listTemplates, removeTemplate, saveTemplate } from '../lib/templates.ts';

on('GET', '/api/templates', ({ q }) => ({ mine: listTemplates(), ...(q.get('builtin') === '1' && { builtin: builtinTemplates() }) }));
on('POST', '/api/templates', async ({ req }) => saveTemplate(await body(req)));
on('DELETE', '/api/templates/:id', ({ p }) => { removeTemplate(p[0]!); return { ok: true }; });
