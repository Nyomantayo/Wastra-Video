import type { Job, Media } from '../../../../shared/project.ts';
import { call } from '../common/api.ts';

export interface Match { id: string; name: string; path: string; verdict: 'same' | 'similar' | 'different'; reasons: string[] }
export interface Located { cancelled?: undefined; path: string; matches: Match[]; different: Match | null; left: string[] }
export interface Details {
  path: string; size: number; missing?: boolean; projects: { id: string; name: string; uses: number }[];
  codec?: string | null; depth?: number | null; bitrate?: number | null; audio?: { codec: string; channels: number; rate: number | null; tracks: number } | null; recordedAt?: string | null; modifiedAt?: string;
}
export interface FolderFile { path: string; name: string; size: number; kind: Media['kind']; known: boolean }
export interface FolderContent { cancelled?: undefined; path: string; name: string; files: FolderFile[]; sequences: { dir: string; count: number; first: string; last: string }[] }
type Cancelled = { cancelled: true };

export const mediaApi = {
  locate: (o: { id?: string; path?: string; pick?: 'file' | 'folder' }) => call<Located | Cancelled>('POST', '/media/locate', o),
  relink: (items: { id: string; path: string }[]) => call<{ media: Media[]; failed: { id: string; error: string }[] }>('POST', '/media/relink', { items }),
  organize: (ids: string[], o: { folder?: string | null; favorite?: boolean; mark?: { from: number; to: number } | null }) => call<Media[]>('POST', '/media/organize', { ids, ...o }),
  details: (id: string) => call<Details>('GET', `/media/${encodeURIComponent(id)}/details`),
  folder: (path?: string) => call<FolderContent | Cancelled>('POST', '/media/folder', { path }),
  importMany: (paths: string[], folder?: string) => call<{ media: Media[]; failed: { path: string; error: string }[] }>('POST', '/media/import-many', { paths, folder }),
  timelapse: (o: { dir: string; rate: number; even: boolean; name?: string; folder?: string }) => call<Job>('POST', '/media/timelapse', o),
};
