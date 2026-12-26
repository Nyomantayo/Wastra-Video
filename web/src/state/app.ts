/** Data milik server yang tidak terikat pada satu proyek: media, pekerjaan render, daftar proyek. */
import { create } from 'zustand';
import type { Job, Media } from '../../../shared/project.ts';
import { api, type Health, type LibraryFile, type ProjectState, type ProjectSummary, type StorageBrief, type StorageStatus } from '../lib/api.ts';
import { toast } from './ui.ts';

interface AppState {
  media: Media[];
  mediaLoaded: boolean;
  jobs: Job[];
  projects: ProjectSummary[] | null;
  library: LibraryFile[] | null;
  health: Health | null;
  storage: StorageStatus | null;
  online: boolean;
  /** perubahan yang masih tertahan di halaman ini karena server tidak menjawab */
  unsaved: number;
}
export const useApp = create<AppState>(() => ({ media: [], mediaLoaded: false, jobs: [], projects: null, library: null, health: null, storage: null, online: true, unsaved: 0 }));
const set = useApp.setState;

export const getMedia = (id: string | null | undefined) => useApp.getState().media.find((m) => m.id === id);
export const useMedia = (id: string | null | undefined) => useApp((s) => s.media.find((m) => m.id === id));

const upsert = <T extends { id: string }>(list: T[], item: T, front = false) => {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return front ? [item, ...list] : [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
};
export const putMedia = (m: Media) => set((s) => ({ media: upsert(s.media, m) }));
export const putJob = (j: Job) => set((s) => ({ jobs: upsert(s.jobs, j, true) }));

type ProjectEvent = ProjectState & { origin?: string };
let onProject: ((e: ProjectEvent) => void) | null = null;
let onReconnect: (() => void) | null = null;
export function listenProject(handler: typeof onProject, reconnect: typeof onReconnect) {
  onProject = handler;
  onReconnect = reconnect;
}

export const refreshLibrary = () => api.library().then((library) => set({ library })).catch(() => set({ library: [] }));

export async function refresh() {
  const [media, jobs, projects, health, storage] = await Promise.allSettled([api.media(), api.jobs(), api.projects(), api.health(), api.storage()]);
  set({
    ...(media.status === 'fulfilled' ? { media: media.value, mediaLoaded: true } : {}),
    ...(jobs.status === 'fulfilled' ? { jobs: jobs.value } : {}),
    ...(projects.status === 'fulfilled' ? { projects: projects.value } : {}),
    ...(health.status === 'fulfilled' ? { health: health.value } : {}),
    ...(storage.status === 'fulfilled' ? { storage: storage.value } : {}),
  });
}

/** Siaran server untuk fitur tambahan; daftarkan sebelum startSync(). */
export const listeners = new Map<string, (data: never) => void>();
/** Server yang menyala ulang tidak ingat pekerjaan sebelumnya. Tanpa ini batang kemajuannya berhenti selamanya. */
function closeLostJobs(before: readonly Job[]): void {
  const now = useApp.getState().jobs, lost = before.filter((j) => (j.status === 'running' || j.status === 'queued') && !now.some((x) => x.id === j.id));
  if (!lost.length) return;
  set({ jobs: [...now, ...lost.map((j) => ({ ...j, status: 'error' as const, message: 'Gagal', error: j.type === 'export' ? 'Aplikasi sempat berhenti. Klik ekspor lagi: bagian yang sudah jadi dipakai ulang.' : 'Aplikasi sempat berhenti. Jalankan lagi.' }))] });
}

export function startSync(dropped = false) {
  const source = new EventSource('/api/events');
  const on = <T>(name: string, fn: (data: T) => void) => source.addEventListener(name, (e) => fn(JSON.parse((e as MessageEvent<string>).data)));
  on<Media>('media', putMedia);
  on<{ id: string }>('media-removed', ({ id }) => set((s) => ({ media: s.media.filter((m) => m.id !== id) })));
  on<Job>('job', putJob);
  for (const [name, fn] of listeners) on(name, fn);
  on<string[]>('jobs-removed', (ids) => set((s) => ({ jobs: s.jobs.filter((j) => !ids.includes(j.id)) })));
  on<ProjectSummary[]>('projects', (projects) => set({ projects }));
  on<ProjectEvent>('project', (e) => onProject?.(e));
  on<StorageBrief>('storage', (now) => {
    const before = useApp.getState().storage;
    if (before) set({ storage: { ...before, ...now } });
    // Selesai (atau gagal) dipindah: semua data dibaca lagi dari tempat yang sekarang dipakai.
    if (now.moving) return;
    const changed = !!before && before.path !== now.path;
    if (changed) toast(`Selesai. Semua data sekarang disimpan di ${now.path}`, { tone: 'success', ms: 9000 });
    else if (now.error && before?.moving) toast(now.error, { tone: 'error' });
    void refresh().then(() => { if (changed) onReconnect?.(); });
  });
  source.onopen = () => {
    set({ online: true });
    const before = useApp.getState().jobs;
    void refresh().then(() => { if (before.length) closeLostJobs(before); });
    if (dropped) onReconnect?.();
    dropped = false;
  };
  source.onerror = () => {
    dropped = true;
    set({ online: false });
    // Browser berhenti mencoba bila jawabannya bukan siaran, misalnya server yang belum selesai menyala.
    if (source.readyState === EventSource.CLOSED) setTimeout(() => startSync(true), 2000);
  };
  if (!dropped) void refresh();
}

/** Menunggu media selesai diproses (kemajuan datang lewat SSE). */
export function whenReady(id: string): Promise<Media> {
  return new Promise((resolve, reject) => {
    const check = (list: Media[]) => {
      const m = list.find((x) => x.id === id);
      if (m?.status === 'ready') { stop(); resolve(m); }
      if (m?.status === 'error') { stop(); reject(new Error(m.error ?? 'File gagal diproses')); }
    };
    const stop = useApp.subscribe((s) => check(s.media));
    check(useApp.getState().media);
  });
}
