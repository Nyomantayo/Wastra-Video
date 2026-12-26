/** Ekspor: jenis file yang tersedia, perkiraan, antrean yang bertahan walaupun aplikasi ditutup, dan daftar hasil. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ExportOptions, OUTPUTS, SIZES, TARGETS, type OutputFormat } from '../../shared/deliver.ts';
import { exportProject, preview, sweepSamples } from '../export.ts';
import { body, on } from '../http.ts';
import { codecs } from '../lib/codecs.ts';
import { enqueue, forgetJobs, listJobs, onQueueChange, orderQueue, pauseQueue, queueState } from '../lib/jobs.ts';
import { DIR, WORKSPACE, workspaceReady } from '../lib/paths.ts';
import { findProject, writeJson } from '../lib/store.ts';
import { valid } from '../lib/valid.ts';
import { exportInfo } from '../render.ts';

on('GET', '/api/export/formats', async () => {
  const has = await codecs(), ready: Partial<Record<OutputFormat, boolean>> = { hevc: !!has.hevc, av1: !!has.av1, prores: has.prores, webp: has.webp, mp3: has.mp3 };
  return { formats: Object.entries(OUTPUTS).map(([id, o]) => ({ id, ...o, ready: ready[id as OutputFormat] ?? true, slow: id === 'av1' && !has.av1Fast })), targets: TARGETS, sizes: SIZES };
});
on('POST', '/api/projects/:id/export', async ({ req, p }) => exportProject(p[0]!, valid(ExportOptions, await body(req))));
on('POST', '/api/projects/:id/export/estimate', async ({ req, p }) => preview(p[0]!, valid(ExportOptions, await body(req))));
on('GET', '/api/exports', () => readdirSync(DIR.exports).filter((f) => /\.(mp4|mov|jpg|png|gif|webp|mp3|m4a|wav)$/.test(f) && !f.includes('.part.')).map(exportInfo).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));

// ---------- antrean ----------
on('GET', '/api/queue', () => queueState());
const Queue = z.object({ paused: z.boolean().optional(), order: z.array(z.string()).optional() });
on('POST', '/api/queue', async ({ req }) => {
  const b = valid(Queue, await body(req));
  if (b.order) orderQueue(b.order);
  if (b.paused !== undefined && b.paused !== queueState().paused) pauseQueue(b.paused);
  return queueState();
});
on('POST', '/api/jobs/forget', async ({ req }) => ({ removed: forgetJobs(valid(z.object({ ids: z.array(z.string()).optional() }), await body(req)).ids) }));

const FILE = () => join(WORKSPACE, 'antrean.json');
interface Saved { id: string; projectId: string; title: string; request: unknown; createdAt: string }
let restoring = true, saved = '';
/** Yang belum selesai dicatat, supaya menutup aplikasi di tengah antrean tidak membuangnya. */
function save(): void {
  if (restoring || !workspaceReady()) return;
  const { order } = queueState(), place = (id: string) => order.indexOf(id), list: Saved[] = listJobs().filter((j) => j.type === 'export' && j.projectId && j.request && (j.status === 'queued' || j.status === 'running')).sort((a, b) => place(a.id) - place(b.id)).map((j) => ({ id: j.id, projectId: j.projectId!, title: j.title, request: j.request, createdAt: j.createdAt })), text = JSON.stringify(list);
  if (text !== saved) { saved = text; writeJson(FILE(), list); }
}
onQueueChange.push(save);
/** Antrean yang tertinggal dimuat dalam keadaan dijeda: membuka aplikasi tidak boleh langsung memakai kartu grafis tanpa diminta. */
async function restore(): Promise<void> {
  try {
    if (workspaceReady()) sweepSamples();
    if (!workspaceReady() || !existsSync(FILE())) return;
    const list = (JSON.parse(readFileSync(FILE(), 'utf8')) as Saved[]).filter((x) => findProject(x.projectId));
    if (list.length) pauseQueue(true);
    for (const x of list) {
      const o = ExportOptions.safeParse(x.request);
      if (o.success) try { await exportProject(x.projectId, o.data, { id: x.id, createdAt: x.createdAt }); } catch (e) { enqueue('export', x.title, { id: x.id, projectId: x.projectId, createdAt: x.createdAt }, () => Promise.reject(e as Error)); }
    }
  } catch (e) { console.error('[antrean]', e); } finally { restoring = false; }
}
void restore();
