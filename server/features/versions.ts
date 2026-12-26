/** Riwayat dan versi bernama untuk tiap proyek. */
import { z } from 'zod';
import { body, on } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { workspaceReady } from '../lib/paths.ts';
import { getProject, onProjectChange } from '../lib/store.ts';
import { valid } from '../lib/valid.ts';
import { dropVersion, listVersions, nameVersion, restoreVersion, saveVersion, tidyVersions, track } from '../lib/versions.ts';

// Riwayat yang gagal ditulis (disk penuh, misalnya) tidak boleh menggagalkan perubahannya sendiri.
onProjectChange.push((_p, before) => { try { if (before.rev > 0) track(before); } catch (e) { console.error('[versi]', e); } });
try { if (workspaceReady()) tidyVersions(); } catch (e) { console.error('[versi]', e); }

const Name = z.object({ name: z.string().trim().min(1).max(80) });
on('GET', '/api/projects/:id/versions', ({ p }) => { getProject(p[0]!); return listVersions(p[0]!); });
on('POST', '/api/projects/:id/versions', async ({ req, p }) => {
  const { name } = valid(Name, await body(req)), { project } = getProject(p[0]!);
  if (!project.clips.length && !project.overlays.length && !project.audio.length) throw new UserError('Proyeknya masih kosong, belum ada yang perlu disimpan.');
  saveVersion(project, 'named', name);
  return listVersions(p[0]!);
});
on('PATCH', '/api/projects/:id/versions/:version', async ({ req, p }) => nameVersion(p[0]!, p[1]!, valid(Name, await body(req)).name));
on('DELETE', '/api/projects/:id/versions/:version', ({ p }) => dropVersion(p[0]!, p[1]!));
on('POST', '/api/projects/:id/versions/:version/restore', async ({ req, p }) => { const b = valid(z.object({ as: z.enum(['copy', 'replace']), origin: z.string().optional() }), await body(req)); return restoreVersion(p[0]!, p[1]!, b.as, b.origin); });
