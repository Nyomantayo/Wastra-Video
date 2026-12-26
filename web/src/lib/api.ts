import type { Job, LogKind, Media, Project } from '../../../shared/project.ts';
import type { OpInput } from '../../../shared/ops.ts';

export interface ProjectState { project: Project; canUndo: boolean; canRedo: boolean }
export interface ProjectSummary { id: string; name: string; updatedAt: string; duration: number; clips: number; width: number; height: number; coverMediaId: string | null; /** bagian contoh yang belum diisi */ empty: number }
export interface LibraryFile { path: string; name: string; size: number; kind: Media['kind']; mediaId: string | null }
export interface Health { ok: boolean; version: string; ffmpeg: 'ok' | 'partial' | 'broken' | 'missing'; gpu: { opencl: boolean; onCpu: boolean; nvenc: boolean; name: string }; disk: { freeBytes: number }; cacheBytes: number; mcpUrl: string }
export interface ThumbInfo { count: number; cols: number; tileW: number; tileH: number; interval: number }
/** rms = rata-rata per petak; tidak ada pada media yang disiapkan versi lama */
export interface Peaks { rate: number; peaks: number[]; rms?: number[] }
export interface StorageMove { to: string; stage: 'copy' | 'activate'; done: number; total: number }
export interface StorageBrief { path: string; missing: boolean; moving: StorageMove | null; error: string | null }
export interface StorageStatus extends StorageBrief {
  defaultPath: string; locked: boolean; usedBytes: number; freeBytes: number;
  drives: { root: string; freeBytes: number; totalBytes: number; suggest: string }[];
  old: { path: string; bytes: number; exists: boolean }[];
}
export interface StorageTarget { path: string; state: 'empty' | 'existing' | 'same'; freeBytes: number; needBytes: number; projects: number }
export interface ExportFile { file: string; path: string; url: string; size: number; createdAt: string }
export interface Voices { ready: boolean; hint: string; voices: { id: string; label: string; lang: string; license?: string; paid?: boolean | null }[] }
export type ConvertFormat = 'mp4-360-4k' | 'mp4-360-8k' | 'mov-prores-360' | 'mp4-flat-1080';
export type Stabilization = 'lock' | 'follow' | 'off';

/** Pengenal tab ini, supaya perubahan dari luar (AI agent, tab lain) bisa dibedakan. */
export const CLIENT_ID = `ui-${Math.random().toString(36).slice(2, 10)}`;

export class ApiError extends Error {
  status: number;
  /** fitur pilihan yang perlu dipasang dulu; pesan galatnya ditampilkan bersama tombol pasang */
  extra?: string;
  constructor(message: string, status: number, extra?: string) { super(message); this.status = status; this.extra = extra; }
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiError('Server editor tidak bisa dihubungi. Pastikan aplikasinya masih berjalan.', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* bukan JSON */ }
  if (!res.ok) { const e = data as { error?: string; extra?: string } | null; throw new ApiError(e?.error ?? `Permintaan gagal (${res.status})`, res.status, e?.extra); }
  return data as T;
}
const id = encodeURIComponent;

export const api = {
  health: () => call<Health>('GET', '/health'),
  library: () => call<LibraryFile[]>('GET', '/library'),
  media: () => call<Media[]>('GET', '/media'),
  /** Membuka jendela "Buka file" Windows; baru selesai saat jendelanya ditutup. */
  pickMedia: () => call<{ media: Media[]; failed: { path: string; error: string }[] }>('POST', '/media/pick', {}),
  importPath: (path: string) => call<Media>('POST', '/media/import', { path }),
  renameMedia: (m: string, name: string) => call<Media>('PATCH', `/media/${id(m)}`, { name }),
  setLog: (m: string, log: LogKind | null) => call<Media>('PATCH', `/media/${id(m)}`, { log }),
  rebuildMedia: (m: string) => call<unknown>('POST', `/media/${id(m)}/rebuild`, {}),
  removeMedia: (m: string) => call<unknown>('DELETE', `/media/${id(m)}`),
  thumbs: (m: string) => call<ThumbInfo>('GET', `/media/${id(m)}/thumbs.json`),
  peaks: (m: string, track = 0) => call<Peaks>('GET', `/media/${id(m)}/peaks${track ? `/${track}` : ''}`),

  projects: () => call<ProjectSummary[]>('GET', '/projects'),
  createProject: (name: string, preset?: string) => call<ProjectState>('POST', '/projects', { name, preset }),
  project: (p: string) => call<ProjectState>('GET', `/projects/${id(p)}`),
  ops: (p: string, ops: readonly OpInput[]) => call<ProjectState>('POST', `/projects/${id(p)}/ops`, { ops, origin: CLIENT_ID }),
  undo: (p: string) => call<ProjectState>('POST', `/projects/${id(p)}/undo`, { origin: CLIENT_ID }),
  redo: (p: string) => call<ProjectState>('POST', `/projects/${id(p)}/redo`, { origin: CLIENT_ID }),
  duplicateProject: (p: string) => call<ProjectState>('POST', `/projects/${id(p)}/duplicate`, {}),
  deleteProject: (p: string) => call<unknown>('DELETE', `/projects/${id(p)}`),

  exportProject: (p: string, o: { quality: 'high' | 'medium' | 'small'; mode: 'flat' | '360'; scale?: 0.5 | 1 | 2; depth?: 8 | 10; /** 'marked' = hanya bagian yang ditandai di timeline */ range?: 'marked' | { from: number; to: number } }) => call<Job>('POST', `/projects/${id(p)}/export`, o),
  convert: (o: { mediaId: string; format: ConvertFormat; stabilization: Stabilization }) => call<Job>('POST', '/convert', o),
  jobs: () => call<Job[]>('GET', '/jobs'),
  cancelJob: (j: string) => call<unknown>('POST', `/jobs/${id(j)}/cancel`, {}),
  exports: () => call<ExportFile[]>('GET', '/exports'),
  clearCache: () => call<{ freed: number }>('POST', '/cache/clear', {}),
  openFolder: (which: 'exports' | 'inbox' | 'storage') => call<unknown>('POST', '/open-folder', { which }),

  storage: () => call<StorageStatus>('GET', '/storage'),
  /** Membuka jendela pilih folder Windows; null bila dibatalkan. */
  pickFolder: () => call<{ path: string | null }>('POST', '/storage/pick', {}),
  checkStorage: (path: string) => call<StorageTarget>('POST', '/storage/check', { path }),
  moveStorage: (path: string) => call<StorageStatus>('POST', '/storage/move', { path }),
  useStorage: (path: string) => call<StorageStatus>('POST', '/storage/use', { path }),
  cancelStorageMove: () => call<unknown>('POST', '/storage/cancel', {}),
  removeOldStorage: (path: string) => call<{ freed: number; kept: number }>('POST', '/storage/remove-old', { path }),

  voices: () => call<Voices>('GET', '/tts/voices'),
  voiceSample: (id: string) => `/api/tts/voices/${encodeURIComponent(id)}/sample`,
  tts: (o: { text: string; voice?: string; speed?: number }) => call<Media>('POST', '/tts', o),
};

/** Upload memakai XHR karena fetch belum bisa melaporkan kemajuan kirim. */
export function upload(file: Blob, name: string, onProgress?: (p: number) => void, transcript?: string): Promise<Media> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    const q = new URLSearchParams({ name, ...(transcript ? { transcript } : {}) });
    x.open('PUT', `/api/media/upload?${q}`);
    x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onerror = () => reject(new ApiError('File gagal dikirim ke server editor.', 0));
    x.onload = () => {
      let data: (Media & { error?: string }) | null = null;
      try { data = JSON.parse(x.responseText); } catch { /* bukan JSON */ }
      if (x.status < 300 && data) resolve(data);
      else reject(new ApiError(data?.error ?? `File gagal diimpor (${x.status})`, x.status));
    };
    x.send(file);
  });
}

export const mediaUrl = {
  proxy: (m: string) => `/api/media/${id(m)}/proxy`,
  matte: (m: string, file: string) => `/api/media/${id(m)}/matte/${id(file)}`,
  motion: (m: string) => `/api/media/${id(m)}/motion?v=2`,
  steady: (m: string) => `/api/media/${id(m)}/steady`,
  thumbs: (m: string) => `/api/media/${id(m)}/thumbs`,
  anim: (m: string, sheet: number) => `/api/media/${id(m)}/anim/${sheet}`,
};
