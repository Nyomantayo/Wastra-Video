import type { RecLook, RecPart, Recording } from '../../../../shared/rekam.ts';
import { call } from '../common/api.ts';

export interface Script { id: string; name: string; text: string; updatedAt: string }
export interface RecList { recordings: Recording[]; freeBytes: number; reserve: number }
const at = (id: string) => `/rekam/${encodeURIComponent(id)}`;
export const recApi = {
  list: () => call<RecList>('GET', '/rekam'),
  get: (id: string) => call<Recording>('GET', at(id)),
  create: (o: { parts: RecPart[]; projectId: string | null; look: RecLook; cursor?: { label: string; width: number; height: number } }) => call<Recording>('POST', '/rekam', o),
  patch: (id: string, o: Partial<Pick<Recording, 'marks' | 'ignore' | 'name'>>) => call<Recording>('PATCH', at(id), o),
  finish: (id: string) => call<Recording>('POST', `${at(id)}/selesai`, {}),
  place: (id: string, projectId: string | null) => call<{ projectId: string; clipId: string | null; start: number }>('POST', `${at(id)}/pasang`, { projectId }),
  discard: (id: string) => call<unknown>('DELETE', at(id)),
  scripts: () => call<Script[]>('GET', '/naskah'),
  saveScript: (id: string | null, o: { name?: string; text?: string }) => (id ? call<Script>('PUT', `/naskah/${encodeURIComponent(id)}`, o) : call<Script>('POST', '/naskah', o)),
  removeScript: (id: string) => call<unknown>('DELETE', `/naskah/${encodeURIComponent(id)}`),
};
