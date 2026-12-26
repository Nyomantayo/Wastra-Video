/** Penghalus goyangan rekaman biasa: membaca goyangannya sekali per rekaman, dan mengirimkannya ke preview. */
import { STEADY_FILE } from '../../shared/steady.ts';
import type { Media } from '../../shared/project.ts';
import { json, on, sendFile } from '../http.ts';
import { enqueue, listJobs } from '../lib/jobs.ts';
import { mediaFile, shakeStamp } from '../lib/mediadata.ts';
import { analyzeShake, unreadShake } from '../lib/shake.ts';
import { getMedia, onProjectChange } from '../lib/store.ts';

const title = (m: Media) => `Membaca goyangan ${m.name}`;
const running = (m: Media) => listJobs().find((j) => j.mediaId === m.id && j.title === title(m) && (j.status === 'queued' || j.status === 'running'));
const read = (m: Media) => running(m) ?? enqueue('analyze', title(m), { mediaId: m.id }, async ({ signal, progress }) => {
  if (!shakeStamp(m.id)) await analyzeShake(m, (p) => progress(p, 'Membaca goyangan kamera'), signal);
});

// Dari mana pun penghalusnya dinyalakan (tombol, undo, AI agent), datanya langsung disiapkan supaya preview ikut halus.
onProjectChange.push((p) => { for (const m of unreadShake(p)) if (!listJobs().some((j) => j.mediaId === m.id && j.title === title(m) && j.status === 'error')) read(m); });

on('POST', '/api/media/:id/steady', ({ res, p }) => json(res, read(getMedia(p[0]!)), 202));
on('GET', '/api/media/:id/steady', ({ req, res, p }) => sendFile(req, res, mediaFile(getMedia(p[0]!).id, STEADY_FILE)));
