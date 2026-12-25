/** Data milik server yang tidak terikat pada satu proyek: media, pekerjaan render, daftar proyek. */
import { create } from 'zustand';
import type { Job, Media } from '../../../shared/project.ts';
import { api, type Health, type LibraryFile, type ProjectState, type ProjectSummary } from '../lib/api.ts';

interface AppState {
  media: Media[];
  mediaLoaded: boolean;
  jobs: Job[];
  projects: ProjectSummary[] | null;
  library: LibraryFile[] | null;
  health: Health | null;
  online: boolean;
}
export const useApp = create<AppState>(() => ({ media: [], mediaLoaded: false, jobs: [], projects: null, library: null, health: null, online: true }));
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

async function refresh() {
  const [media, jobs, projects, health] = await Promise.allSettled([api.media(), api.jobs(), api.projects(), api.health()]);
  set({
    ...(media.status === 'fulfilled' ? { media: media.value, mediaLoaded: true } : {}),
    ...(jobs.status === 'fulfilled' ? { jobs: jobs.value } : {}),
    ...(projects.status === 'fulfilled' ? { projects: projects.value } : {}),
    ...(health.status === 'fulfilled' ? { health: health.value } : {}),
  });
}

export function startSync() {
  const source = new EventSource('/api/events');
  const on = <T>(name: string, fn: (data: T) => void) => source.addEventListener(name, (e) => fn(JSON.parse((e as MessageEvent<string>).data)));
  on<Media>('media', putMedia);
  on<{ id: string }>('media-removed', ({ id }) => set((s) => ({ media: s.media.filter((m) => m.id !== id) })));
  on<Job>('job', putJob);
  on<ProjectSummary[]>('projects', (projects) => set({ projects }));
  on<ProjectEvent>('project', (e) => onProject?.(e));
  let dropped = false;
  source.onopen = () => {
    set({ online: true });
    void refresh();
    if (dropped) onReconnect?.();
    dropped = false;
  };
  source.onerror = () => { dropped = true; set({ online: false }); };
  void refresh();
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
