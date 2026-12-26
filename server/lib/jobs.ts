/**
 * Antrean pekerjaan. Yang berat (ekspor, konversi) berjalan satu per satu supaya RAM dan GPU tidak kewalahan;
 * analisis (teks otomatis, pelacakan) punya jalur sendiri supaya tidak menunggu ekspor yang lama.
 */
import { publish } from './events.ts';
import { newId } from '../../shared/ops.ts';
import type { Job } from '../../shared/project.ts';
import { plainError, UserError } from './errors.ts';

export interface JobContext { signal: AbortSignal; progress(p: number, message?: string): void }
type Work = (ctx: JobContext) => Promise<Partial<Job> | void>;

const jobs = new Map<string, Job>();
const control = new Map<string, AbortController>();
type Entry = { job: Job; work: Work };
type Lane = { busy: boolean; paused: boolean; now: Entry | null; queue: Entry[] };
const lane = (): Lane => ({ busy: false, paused: false, now: null, queue: [] });
const lanes: Record<'heavy' | 'analyze' | 'install', Lane> = { heavy: lane(), analyze: lane(), install: lane() };
/** Ekspor yang dihentikan karena antreannya dijeda, bukan dibatalkan. */
const held = new Set<string>();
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
/** Antrean ekspor: dijeda atau tidak, dan urutan yang sedang menunggu. */
export const queueState = () => ({ paused: lanes.heavy.paused, order: lanes.heavy.queue.filter((x) => x.job.status === 'queued').map((x) => x.job.id) });
/** Dipanggil setiap kali isi, urutan, atau jeda antrean berubah. */
export const onQueueChange: (() => void)[] = [];
const changed = () => { publish('queue', queueState()); for (const f of onQueueChange) f(); };
export const getJob = (id: string) => { const j = jobs.get(id); if (!j) throw new UserError('Pekerjaan tidak ditemukan', 404); return j; };

export function enqueue(type: Job['type'], title: string, extra: Partial<Job>, work: Work): Job {
  const job: Job = { id: newId('job'), type, title, status: 'queued', progress: 0, message: 'Menunggu giliran', createdAt: new Date().toISOString(), ...extra };
  jobs.set(job.id, job);
  control.set(job.id, new AbortController());
  const lane = type === 'analyze' ? lanes.analyze : type === 'install' ? lanes.install : lanes.heavy;
  // Antrean dijeda yang sudah kosong tidak boleh diam-diam menahan ekspor baru.
  if (lane.paused && type === 'export' && !extra.id && !lane.queue.some((x) => x.job.type === 'export' && x.job.status === 'queued')) lane.paused = false;
  if (lane.paused && type === 'export') job.message = 'Antrean dijeda';
  lane.queue.push({ job, work });
  publish('job', job);
  void pump(lane);
  if (lane === lanes.heavy) changed();
  return job;
}
export function cancelJob(id: string): Job {
  const job = getJob(id);
  if (job.status === 'queued') { Object.assign(job, { status: 'cancelled', message: 'Dibatalkan', finishedAt: new Date().toISOString() }); publish('job', job); changed(); }
  else if (job.status === 'running') { held.delete(id); control.get(id)!.abort(); }
  return job;
}
/**
 * Jeda atau lanjutkan antrean berat. Ekspor yang sedang jalan dihentikan dan kembali ke depan antrean; bagian yang sudah dirender tersimpan,
 * jadi waktu dilanjutkan ia meneruskan dari situ. Konversi tidak punya potongan seperti itu dan biasanya sedang ditunggu, jadi tidak ikut dijeda.
 */
export function pauseQueue(paused: boolean): ReturnType<typeof queueState> {
  const l = lanes.heavy, now = l.now?.job;
  l.paused = paused;
  if (paused && now?.type === 'export') { held.add(now.id); control.get(now.id)!.abort(); }
  for (const { job } of l.queue) if (job.type === 'export' && job.status === 'queued') { job.message = paused ? 'Antrean dijeda' : 'Menunggu giliran'; publish('job', job); }
  changed();
  if (!paused) void pump(l);
  return queueState();
}
/** Urutan baru antrean; yang tidak disebut tetap di belakang. */
export function orderQueue(ids: readonly string[]): ReturnType<typeof queueState> {
  const place = (x: Entry) => { const i = ids.indexOf(x.job.id); return i < 0 ? ids.length : i; };
  lanes.heavy.queue.sort((a, b) => place(a) - place(b));
  changed();
  return queueState();
}
/** Hilangkan pekerjaan yang sudah selesai dari daftar. File hasilnya tidak disentuh. */
export function forgetJobs(ids?: readonly string[]): string[] {
  const gone = [...jobs.values()].filter((j) => (ids ? ids.includes(j.id) : j.type === 'export') && j.status !== 'queued' && j.status !== 'running').map((j) => j.id);
  for (const id of gone) { jobs.delete(id); control.delete(id); }
  if (gone.length) publish('jobs-removed', gone);
  return gone;
}
async function pump(lane: Lane): Promise<void> {
  if (lane.busy) return;
  lane.busy = true;
  const ready = (x: Entry) => !lane.paused || x.job.type !== 'export' || x.job.status !== 'queued';
  for (let i = lane.queue.findIndex(ready); i >= 0; i = lane.queue.findIndex(ready)) {
    const next = lane.queue.splice(i, 1)[0]!, { job, work } = next;
    if (job.status !== 'queued') continue;
    lane.now = next;
    const signal = control.get(job.id)!.signal;
    let last = 0, text = '';
    const samples: [number, number][] = [];
    job.status = 'running';
    job.message = 'Memulai';
    publish('job', job);
    if (lane === lanes.heavy) changed();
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
      if (signal.aborted && held.has(job.id)) {
        // Dijeda: kembali ke depan antrean dengan pembatal yang baru.
        control.set(job.id, new AbortController());
        Object.assign(job, { status: 'queued', message: lane.paused ? 'Antrean dijeda' : 'Menunggu giliran' });
        lane.queue.unshift(next);
      } else if (signal.aborted) Object.assign(job, { status: 'cancelled', message: 'Dibatalkan' });
      else {
        console.error(`[job ${job.id}]`, e);
        Object.assign(job, { status: 'error', message: 'Gagal', error: plainError(e) });
      }
    }
    held.delete(job.id);
    lane.now = null;
    if ((job.status as Job['status']) !== 'queued') job.finishedAt = new Date().toISOString();
    publish('job', job);
    if (lane === lanes.heavy) changed();
  }
  lane.busy = false;
}
