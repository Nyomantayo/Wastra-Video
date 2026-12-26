import type { z } from 'zod';
import type { ExportOptions, OutputFormat, Preview } from '../../../../shared/deliver.ts';
import type { Job } from '../../../../shared/project.ts';
import { call } from '../common/api.ts';

export type Wanted = z.input<typeof ExportOptions>;
export interface FormatInfo { id: OutputFormat; ready: boolean; /** encodernya hanya di prosesor, jadi jauh lebih lama */ slow: boolean }
export interface QueueState { paused: boolean; order: string[] }
const project = (p: string) => `/projects/${encodeURIComponent(p)}/export`;

let formats: Promise<FormatInfo[]> | null = null;
export const exportApi = {
  /** Diuji sekali saja; encodernya tidak berubah selama aplikasi berjalan. */
  formats: () => (formats ??= call<{ formats: FormatInfo[] }>('GET', '/export/formats').then((r) => r.formats).catch((e) => { formats = null; throw e; })),
  start: (p: string, o: Wanted) => call<Job>('POST', project(p), o),
  preview: (p: string, o: Wanted) => call<Preview>('POST', `${project(p)}/estimate`, o),
  queue: () => call<QueueState>('GET', '/queue'),
  setQueue: (o: { paused?: boolean; order?: string[] }) => call<QueueState>('POST', '/queue', o),
  forget: (ids?: string[]) => call<{ removed: string[] }>('POST', '/jobs/forget', { ids }),
};
