/** Kemas proyek beserta rekamannya. Membukanya kembali ada di interchange.ts, bersama timeline dari aplikasi lain. */
import { z } from 'zod';
import { body, on } from '../http.ts';
import { packProject, planPackage } from '../lib/package.ts';
import { valid } from '../lib/valid.ts';
import { choose } from './media.ts';

on('GET', '/api/projects/:id/package', ({ p }) => ({ whole: planPackage(p[0]!, false), used: planPackage(p[0]!, true) }));
on('POST', '/api/projects/:id/package', async ({ req, p }) => {
  const b = valid(z.object({ onlyUsed: z.boolean().default(false), folder: z.string().min(1).optional(), pick: z.boolean().optional() }), await body(req));
  const folder = b.pick ? await choose('folder', 'Simpan paket proyek di folder mana?') : b.folder;
  return folder === null ? { cancelled: true } : packProject(p[0]!, { onlyUsed: b.onlyUsed, folder });
});
