import type { OwnBrief } from '../../../../shared/contoh.ts';
import { ApiError, type ProjectState } from '../../lib/api.ts';

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/examples${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }).catch(() => { throw new ApiError('Server editor tidak bisa dihubungi. Pastikan aplikasinya masih berjalan.', 0); });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(data?.error ?? `Permintaan gagal (${r.status})`, r.status);
  return data as T;
}
export const examples = {
  mine: () => call<{ mine: OwnBrief[] }>('GET', '').then((x) => x.mine),
  start: (id: string, o: { goal?: string; values?: Record<string, string>; name?: string }) => call<ProjectState>('POST', `/${encodeURIComponent(id)}/start`, o),
  save: (projectId: string, name: string) => call<OwnBrief>('POST', '', { projectId, name }),
  remove: (id: string) => call<unknown>('DELETE', `/${encodeURIComponent(id)}`),
};

const KEY = 'wastra.goal';
/** Jenis video yang terakhir dipilih di beranda. */
export const lastGoal = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const rememberGoal = (id: string) => { try { localStorage.setItem(KEY, id); } catch { /* penyimpanan penuh */ } };
