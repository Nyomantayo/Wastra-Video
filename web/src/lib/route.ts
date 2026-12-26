import { useSyncExternalStore } from 'react';

export type Route = { page: 'home' } | { page: 'convert' } | { page: 'project'; id: string } | { page: 'record'; project: string | null };
const read = () => location.hash;
const subscribe = (fn: () => void) => { window.addEventListener('hashchange', fn); return () => window.removeEventListener('hashchange', fn); };

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, read);
  const project = /^#\/proyek\/(.+)$/.exec(hash);
  if (project) return { page: 'project', id: decodeURIComponent(project[1]!) };
  const record = /^#\/rekam(?:\?proyek=(.+))?$/.exec(hash);
  if (record) return { page: 'record', project: record[1] ? decodeURIComponent(record[1]) : null };
  return hash === '#/konversi' ? { page: 'convert' } : { page: 'home' };
}
export const go = {
  home: () => { location.hash = '#/'; },
  convert: () => { location.hash = '#/konversi'; },
  /** project = rekamannya masuk ke proyek ini; tanpa itu dibuatkan proyek baru */
  record: (project: string | null = null) => { location.hash = project ? `#/rekam?proyek=${encodeURIComponent(project)}` : '#/rekam'; },
  project: (id: string) => { location.hash = `#/proyek/${encodeURIComponent(id)}`; },
};
