/** Hapus latar tanpa layar hijau: membuat topeng orang untuk sepotong rekaman, dan mengirimkannya ke preview. */
import { MATTE_MODELS } from '../../shared/project.ts';
import { body, json, on, oneOf, sendFile } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { MATTE_HINT, matteGpu, matteReady } from '../lib/matte-models.ts';
import { makeMatte } from '../lib/matte.ts';
import { matteFile } from '../lib/mediadata.ts';
import { getMedia } from '../lib/store.ts';

on('GET', '/api/matte', () => ({ ready: matteReady(), gpu: matteGpu(), hint: matteReady() ? null : MATTE_HINT }));
on('POST', '/api/media/:id/matte', async ({ req, res, p }) => {
  const b = await body(req), m = getMedia(p[0]!), at = (k: string, d: number) => { const v = b[k] === undefined ? d : Number(b[k]); if (!Number.isFinite(v)) throw new UserError(`${k} harus angka (detik pada rekaman)`); return v; };
  const start = Math.max(0, at('start', 0)), end = Math.min(m.duration, at('end', m.duration));
  if (end - start < 0.05) throw new UserError('end harus lebih besar dari start');
  json(res, makeMatte(m, { model: oneOf(b.model, MATTE_MODELS, 'model', 'orang'), start, end }), 202);
});
on('GET', '/api/media/:id/matte/:file', ({ req, res, p }) => {
  if (!/^[a-z0-9]{8,40}$/.test(p[1]!)) throw new UserError('Nama topeng tidak dikenal', 404);
  sendFile(req, res, matteFile(getMedia(p[0]!).id, p[1]!, true), { cache: 'private, max-age=31536000, immutable' });
});
