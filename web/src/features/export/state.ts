/** Keadaan antrean ekspor, bunyi tanda selesai, dan perkiraan hasil. */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { OUTPUTS, type OutputFormat, type Preview } from '../../../../shared/deliver.ts';
import type { Job } from '../../../../shared/project.ts';
import { listeners, useApp } from '../../state/app.ts';
import { setUi, toast, useUi } from '../../state/ui.ts';
import { exportApi, type QueueState, type Wanted } from './api.ts';

const KEY = 'wastra.bunyi';
const quiet = () => { try { return localStorage.getItem(KEY) === 'mati'; } catch { return false; } };
export const useQueue = create<QueueState & { sound: boolean }>(() => ({ paused: false, order: [], sound: !quiet() }));
export const setQueue = useQueue.setState;
export function setSound(sound: boolean): void {
  setQueue({ sound });
  try { localStorage.setItem(KEY, sound ? 'nyala' : 'mati'); } catch { /* penyimpanan penuh */ }
  if (sound) chime(true);
}
export const refreshQueue = () => exportApi.queue().then(setQueue).catch(() => { /* server lama */ });

export const isActive = (j: Job) => j.status === 'running' || j.status === 'queued';
/** Ekspor yang berjalan dulu, lalu yang menunggu sesuai urutannya, lalu yang sudah selesai (terbaru di atas). */
export function ordered(jobs: readonly Job[], order: readonly string[]): Job[] {
  const rank = (j: Job) => (j.status === 'running' ? 0 : j.status === 'queued' ? 1 + (order.indexOf(j.id) + 1 || order.length + 1) : 1e6);
  return jobs.filter((j) => j.type === 'export').sort((a, b) => rank(a) - rank(b) || (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt));
}
export const formatName = (j: Job) => OUTPUTS[j.format as OutputFormat]?.label ?? 'MP4';

/** Dua nada pendek. Bila aplikasi terbuka di beberapa tab, hanya satu yang berbunyi. */
function chime(good: boolean): void {
  void navigator.locks?.request('wastra-bunyi', { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    const ctx = new AudioContext(), t0 = ctx.currentTime + 0.05;
    (good ? [659, 988] : [392, 294]).forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * 0.17;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.6);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.65);
    });
    await new Promise((r) => setTimeout(r, 1200));
    await ctx.close();
  }).catch(() => { /* browser menahan suara sebelum halaman disentuh */ });
}
/** Memantau ekspor yang baru selesai selama halaman ini terbuka. */
export function watchExports(): () => void {
  listeners.set('queue', setQueue);
  void refreshQueue();
  // Sambungan yang sempat putus bisa melewatkan perubahan antrean.
  useApp.subscribe((s, before) => { if (s.online && !before.online) void refreshQueue(); });
  const active = new Set(useApp.getState().jobs.filter((j) => j.type === 'export' && isActive(j)).map((j) => j.id));
  return useApp.subscribe((s) => {
    for (const j of s.jobs) {
      if (j.type !== 'export') continue;
      if (isActive(j)) { active.add(j.id); continue; }
      if (!active.delete(j.id) || j.status === 'cancelled') continue;
      if (useQueue.getState().sound) chime(j.status === 'done');
      const { dialog } = useUi.getState();
      if (dialog === 'export' || dialog === 'queue' || dialog === 'youtube') continue;
      toast(j.status === 'done' ? `Ekspor "${j.title}" selesai` : `Ekspor "${j.title}" gagal`, { tone: j.status === 'done' ? 'success' : 'error', key: 'ekspor', ms: 12000, action: { label: 'Lihat', run: () => setUi({ dialog: 'queue' }) } });
    }
  });
}

export interface Guess { loading: boolean; data: Preview | null; error: string }
/** Ukuran dan waktu hasil. Diukur di server dari contoh yang dirender sungguhan, jadi menunggu pilihannya berhenti berubah dulu. */
export function usePreview(id: string, rev: number, options: Wanted): Guess {
  const [guess, set] = useState<Guess>({ loading: true, data: null, error: '' }), key = JSON.stringify(options), busy = useApp((s) => s.jobs.some((j) => j.status === 'running' && j.type !== 'analyze'));
  useEffect(() => {
    let stale = false;
    set((g) => ({ ...g, loading: true }));
    const timer = setTimeout(() => exportApi.preview(id, JSON.parse(key) as Wanted).then((data) => { if (!stale) set({ loading: false, data, error: '' }); }, (e: Error) => { if (!stale) set({ loading: false, data: null, error: e.message }); }), 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [id, rev, key, busy]);
  return guess;
}
export const lasts = (s: number) => (s < 8 ? 'beberapa detik' : s < 55 ? `sekitar ${Math.ceil(s / 5) * 5} detik` : s < 5400 ? `sekitar ${Math.round(s / 60)} menit` : `sekitar ${(s / 3600).toFixed(1).replace('.', ',')} jam`);
