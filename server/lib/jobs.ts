/**
 * Antrean pekerjaan. Yang berat (ekspor, konversi) berjalan satu per satu supaya RAM dan GPU tidak kewalahan;
 * analisis (teks otomatis, pelacakan) punya jalur sendiri supaya tidak menunggu ekspor yang lama.
 */
import { publish } from './events.ts';
import { newId } from '../../shared/ops.ts';
import type { Job } from '../../shared/project.ts';
import { UserError } from './errors.ts';

export interface JobContext { signal: AbortSignal; progress(p: number, message?: string): void }
type Work = (ctx: JobContext) => Promise<Partial<Job> | void>;

const jobs = new Map<string, Job>();
const control = new Map<string, AbortController>();
type Lane = { busy: boolean; queue: { job: Job; work: Work }[] };
const lanes: Record<'heavy' | 'analyze' | 'install', Lane> = { heavy: { busy: false, queue: [] }, analyze: { busy: false, queue: [] }, install: { busy: false, queue: [] } };
/** Pemasangan fitur tidak menyentuh media, cache, dan hasil ekspor, jadi tidak menghalangi pekerjaan lain. */
export const working = () => listJobs().some((j) => j.type !== 'install' && (j.status === 'running' || j.status === 'queued'));

/** Perkiraan sisa waktu dari laju 45 detik terakhir (potongan yang sudah tersimpan melompat cepat, jadi rata-rata sejak awal menyesatkan). */
export function remaining(samples: [ms: number, p: number][]): string {
  const [t1, p1] = samples.at(-1)!, [t0, p0] = samples.find(([t]) => t >= t1 - 45_000)!;
  if (t1 - t0 < 8000 || p1 <= p0) return '';
  const s = ((1 - p1) * (t1 - t0)) / (p1 - p0) / 1000;
  return s < 60 ? ' · sisa kurang dari 1 menit' : s < 5400 ? ` · sisa sekitar ${Math.round(s / 60)} menit` : ` · sisa sekitar ${(s / 3600).toFixed(1).replace('.', ',')} jam`;
}

export const listJobs = () => [...jobs.values()].reverse();
export const getJob = (id: string) => { const j = jobs.get(id); if (!j) throw new UserError('Pekerjaan tidak ditemukan', 404); return j; };

export function enqueue(type: Job['type'], title: string, extra: Partial<Job>, work: Work): Job {
  const job: Job = { id: newId('job'), type, title, status: 'queued', progress: 0, message: 'Menunggu giliran', createdAt: new Date().toISOString(), ...extra };
  jobs.set(job.id, job);
  control.set(job.id, new AbortController());
  const lane = type === 'analyze' ? lanes.analyze : type === 'install' ? lanes.install : lanes.heavy;
  lane.queue.push({ job, work });
  publish('job', job);
  void pump(lane);
  return job;
}
export function cancelJob(id: string): Job {
  const job = getJob(id);
  if (job.status === 'queued') { job.status = 'cancelled'; job.message = 'Dibatalkan'; publish('job', job); }
  else if (job.status === 'running') control.get(id)!.abort();
  return job;
}
async function pump(lane: Lane): Promise<void> {
  if (lane.busy) return;
  lane.busy = true;
  for (let next = lane.queue.shift(); next; next = lane.queue.shift()) {
    const { job, work } = next;
    if (job.status !== 'queued') continue;
    const signal = control.get(job.id)!.signal;
    let last = 0, text = '';
    const samples: [number, number][] = [];
    job.status = 'running';
    job.message = 'Memulai';
    publish('job', job);
    try {
      const extra = await work({
        signal,
        progress: (p, message) => {
          job.progress = Math.max(0, Math.min(1, p));
          if (message) text = message;
          const now = Date.now();
          if (now - (samples.at(-1)?.[0] ?? 0) > 1000) { samples.push([now, job.progress]); if (samples.length > 60) samples.shift(); }
          job.message = text + (job.type === 'analyze' || job.type === 'import' ? '' : remaining(samples));
          if (now - last > 200) { last = now; publish('job', job); }
        },
      });
      Object.assign(job, extra, { status: 'done', progress: 1, message: 'Selesai' });
    } catch (e) {
      if (signal.aborted) Object.assign(job, { status: 'cancelled', message: 'Dibatalkan' });
      else {
        console.error(`[job ${job.id}]`, e);
        Object.assign(job, { status: 'error', message: 'Gagal', error: (e as Error).message });
      }
    }
    job.finishedAt = new Date().toISOString();
    publish('job', job);
  }
  lane.busy = false;
}
