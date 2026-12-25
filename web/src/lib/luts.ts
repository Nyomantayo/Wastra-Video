/** Daftar file LUT milik pengguna. */
import { create } from 'zustand';

export const useLuts = create<{ list: string[] | null }>(() => ({ list: null }));
export const loadLuts = () => fetch('/api/luts').then((r) => (r.ok ? r.json() : { luts: [] })).then((d: { luts: string[] }) => useLuts.setState({ list: d.luts })).catch(() => useLuts.setState({ list: [] }));
export async function addLut(file: File): Promise<string> {
  const res = await fetch(`/api/luts?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file }), data = await res.json().catch(() => ({ error: 'Server tidak menjawab' }));
  if (!res.ok) throw new Error(data.error);
  await loadLuts();
  return data.name as string;
}
