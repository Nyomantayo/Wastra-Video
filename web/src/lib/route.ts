import { useSyncExternalStore } from 'react';

export type Route = { page: 'home' } | { page: 'convert' } | { page: 'project'; id: string };
const read = () => location.hash;
const subscribe = (fn: () => void) => { window.addEventListener('hashchange', fn); return () => window.removeEventListener('hashchange', fn); };

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, read);
  const project = /^#\/proyek\/(.+)$/.exec(hash);
  if (project) return { page: 'project', id: decodeURIComponent(project[1]!) };
  return hash === '#/konversi' ? { page: 'convert' } : { page: 'home' };
}
export const go = {
  home: () => { location.hash = '#/'; },
  convert: () => { location.hash = '#/konversi'; },
  project: (id: string) => { location.hash = `#/proyek/${encodeURIComponent(id)}`; },
};
