/** Daftar font dan font tambahan milik pengguna. */
import { on, readBody } from '../http.ts';
import { allFonts, saveFont } from '../lib/fonts.ts';

on('GET', '/api/fonts', () => allFonts());
on('PUT', '/api/fonts', async ({ req, q }) => saveFont(q.get('name') ?? '', await readBody(req, 40e6)));
