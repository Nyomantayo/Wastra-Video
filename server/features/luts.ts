/** Daftar, isi, dan penambahan file LUT (.cube) milik pengguna. */
import { on, readBody, sendFile } from '../http.ts';
import { listLuts, lutPath, saveLut } from '../lib/luts.ts';

on('GET', '/api/luts', () => ({ luts: listLuts() }));
on('GET', '/api/luts/:name', ({ req, res, p }) => sendFile(req, res, lutPath(p[0]!)));
on('PUT', '/api/luts', async ({ req, q }) => ({ name: saveLut(q.get('name') ?? '', await readBody(req, 40e6)) }));
