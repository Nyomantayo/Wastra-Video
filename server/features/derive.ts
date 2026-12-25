/** Putar mundur dan gerak lambat halus: membuat media turunan untuk potongan sebuah klip. */
import { body, on, json, oneOf } from '../http.ts';
import { deriveMedia } from '../lib/derive.ts';
import { UserError } from '../lib/errors.ts';
import { rifeReady } from '../lib/rife.ts';
import { getMedia } from '../lib/store.ts';

on('GET', '/api/slowmo', () => ({ ai: rifeReady() }));
on('POST', '/api/media/:id/derive', async ({ req, res, p }) => {
  const b = await body(req), m = getMedia(p[0]!), at = (k: string, d: number) => { const v = b[k] === undefined ? d : Number(b[k]); if (!Number.isFinite(v)) throw new UserError(`${k} harus angka (detik pada rekaman)`); return v; };
  const start = Math.max(0, at('start', 0)), end = Math.min(m.duration, at('end', m.duration));
  if (end - start < 0.05) throw new UserError('end harus lebih besar dari start');
  json(res, deriveMedia(m, { kind: oneOf(b.kind, ['smooth', 'reverse'], 'kind'), start, end, factor: Math.max(2, Math.min(8, Math.round(at('factor', 2)))), sound: b.sound === true, ai: b.method !== 'basic' }), 202);
});
