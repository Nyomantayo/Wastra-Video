/** Memasukkan file ke aplikasi: upload dari browser atau memakai file yang sudah ada di folder. */
import { create } from 'zustand';
import type { Media } from '../../../shared/project.ts';
import { api, upload } from '../lib/api.ts';
import { putMedia, refreshLibrary } from './app.ts';
import { setUi, toast, toastError } from './ui.ts';

export interface Upload { id: number; name: string; size: number; progress: number }
/** picking: jendela pilih file Windows sedang terbuka */
export const useUploads = create<{ list: Upload[]; picking: boolean }>(() => ({ list: [], picking: false }));
let seq = 0;

export const ACCEPT = '.insv,.mp4,.mov,.mkv,.webm,.m4v,.jpg,.jpeg,.png,.webp,.gif,.apng,.mp3,.wav,.m4a,.aac,.ogg,.flac';
export const ACCEPT_AUDIO = '.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm,.opus';

export async function uploadFile(file: Blob, name: string, transcript?: string): Promise<Media> {
  const id = ++seq;
  useUploads.setState((s) => ({ list: [...s.list, { id, name, size: file.size, progress: 0 }] }));
  try {
    const media = await upload(file, name, (progress) => useUploads.setState((s) => ({ list: s.list.map((u) => (u.id === id ? { ...u, progress } : u)) })), transcript);
    putMedia(media);
    return media;
  } finally {
    useUploads.setState((s) => ({ list: s.list.filter((u) => u.id !== id) }));
  }
}
/** Satu per satu supaya disk dan memori tidak terbebani. */
export async function uploadAll(files: Iterable<File>): Promise<Media[]> {
  const done: Media[] = [];
  for (const f of files) {
    try { done.push(await uploadFile(f, f.name)); } catch (e) { toastError(e); }
  }
  return done;
}
/** File suara tidak tampil di daftar rekaman, jadi letaknya disebutkan. */
export function tellSound(list: readonly Media[]): void {
  const l = list.filter((m) => m.kind === 'audio');
  if (l.length) toast(l.length === 1 ? `“${l[0]!.name}” ada di panel Musik` : `${l.length} file suara ada di panel Musik`, { ms: 9000, action: { label: 'Buka Musik', run: () => setUi({ tab: 'music' }) } });
}
/** Pilih file lewat jendela Windows. File besar dipakai dari tempatnya, tidak disalin. */
export async function pickMedia(): Promise<Media[]> {
  if (useUploads.getState().picking) return [];
  useUploads.setState({ picking: true });
  try {
    const { media, failed } = await api.pickMedia();
    media.forEach(putMedia);
    for (const f of failed) toast(`${f.path.split(/[\\/]/).at(-1)}: ${f.error}`, { tone: 'error' });
    void refreshLibrary();
    return media;
  } catch (e) {
    toastError(e);
    return [];
  } finally {
    useUploads.setState({ picking: false });
  }
}
export async function importPath(path: string): Promise<Media | null> {
  try {
    const media = await api.importPath(path);
    putMedia(media);
    void refreshLibrary();
    return media;
  } catch (e) {
    toastError(e);
    return null;
  }
}
export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = accept;
    el.multiple = multiple;
    el.onchange = () => resolve([...(el.files ?? [])]);
    el.oncancel = () => resolve([]);
    el.click();
  });
}
