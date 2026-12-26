import type { RouteReport } from '../../../../server/features/rute.ts';
import { ApiError, CLIENT_ID } from '../../lib/api.ts';
import { useEditor } from '../../state/editor.ts';

async function call<T>(method: string, path: string, body?: Blob): Promise<T> {
  const res = await fetch(`/api/projects/${encodeURIComponent(useEditor.getState().project!.id)}${path}`, { method, body }), data = await res.json().catch(() => ({ error: 'Server tidak menjawab' }));
  if (!res.ok) throw new ApiError(data.error, res.status);
  return data as T;
}
/** Rutenya ditambahkan server dan datang lewat siaran perubahan proyek; ditunggu supaya langsung bisa dipakai. */
async function arrived(r: RouteReport): Promise<RouteReport> {
  for (let i = 0; i < 60 && !useEditor.getState().project?.routes.some((x) => x.id === r.id); i++) await new Promise((ok) => setTimeout(ok, 50));
  return r;
}
export const addRouteFile = async (f: File) => arrived(await call<RouteReport>('PUT', `/route?origin=${CLIENT_ID}&name=${encodeURIComponent(f.name)}`, f));
export const addRouteFrom = async (mediaId: string) => arrived(await call<RouteReport>('POST', `/route/from/${encodeURIComponent(mediaId)}?origin=${CLIENT_ID}`));
export const findGps = () => call<{ media: { mediaId: string; name: string; points: number }[] }>('GET', '/gps');
