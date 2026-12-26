/** Pekerjaan panjang di server. Statusnya disimpan di luar panel, jadi tetap terlihat setelah pindah panel. */
import { TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { Job } from '../../../../shared/project.ts';
import { api } from '../../lib/api.ts';
import { putJob, useApp } from '../../state/app.ts';
import { useEditor } from '../../state/editor.ts';
import { toast, toastError } from '../../state/ui.ts';
import { Button, Progress } from '../../ui/kit.tsx';
import { NeedsExtra } from '../setup/ExtraCard.tsx';
import { v2 } from './api.ts';

export type TaskKey = 'captions' | 'track' | 'censor' | 'grade' | 'autoedit' | 'beats' | 'thumbnail' | 'youtube' | 'photo' | 'freeze' | 'shorts' | 'speech' | 'mask' | 'match' | 'loudness' | 'sync' | 'motion' | 'matte' | 'translate';
interface Task { projectId: string; jobId: string | null; message: string; progress: number | null; error: string | null; /** fitur pilihan yang harus dipasang dulu */ extra?: string }
type Tasks = Partial<Record<TaskKey, Task | null>>;
const useTasks = create<Tasks>(() => ({}));
const put = (key: TaskKey, patch: Partial<Task> | null) => useTasks.setState((s) => ({ [key]: patch && { ...s[key], ...patch } }) as Tasks);

/** Keadaan tugas untuk proyek yang sedang dibuka. */
export function useTask(key: TaskKey) {
  const id = useEditor((s) => s.project?.id), task = useTasks((s) => s[key]);
  const mine = task && task.projectId === id ? task : null;
  return { task: mine, running: !!mine && !mine.error, error: mine?.error ?? null };
}
export const clearTask = (key: TaskKey) => put(key, null);
const cancelled = new Set<TaskKey>();
export function cancelTask(key: TaskKey) {
  cancelled.add(key);
  const id = useTasks.getState()[key]?.jobId;
  if (id) void api.cancelJob(id).catch(toastError);
}

class Cancelled extends Error {}
export interface TaskContext {
  /** melempar bila tugas dibatalkan atau proyeknya sudah ditutup; panggil sebelum memasang hasil */
  guard: () => void;
  /** ganti keterangan yang tampil */
  say: (message: string, progress?: number | null) => void;
  /** jalankan job server dan tunggu selesai; from/span = bagian dari batang kemajuan */
  job: (start: () => Promise<Job>, o?: { from?: number; span?: number; message?: string }) => Promise<Job>;
}

/** Menunggu job selesai lewat SSE; sesekali bertanya langsung kalau-kalau siarannya terlewat. */
function follow(first: Job, onUpdate: (j: Job) => void): Promise<Job> {
  return new Promise((resolve, reject) => {
    // Siaran SSE bisa tiba sebelum balasan POST: jangan timpa dengan keadaan yang lebih lama.
    const known = useApp.getState().jobs.find((j) => j.id === first.id);
    if (!known) putJob(first);
    let done = false, off = () => {}, timer = 0;
    const check = (j: Job | undefined) => {
      if (!j || done) return;
      onUpdate(j);
      if (j.status === 'running' || j.status === 'queued') return;
      done = true;
      off();
      clearInterval(timer);
      if (j.status === 'done') resolve(j);
      else reject(j.status === 'cancelled' ? new Cancelled() : new Error(j.error ?? 'Pekerjaan gagal'));
    };
    check(known ?? first);
    if (done) return;
    off = useApp.subscribe((s) => check(s.jobs.find((j) => j.id === first.id)));
    timer = window.setInterval(() => void v2.job(first.id).then(putJob).catch(() => {}), 4000);
  });
}

/**
 * Menjalankan satu tugas panjang. `work` memasang hasilnya sendiri lewat commit();
 * hasil dibuang bila pengguna membatalkan atau sudah pindah ke proyek lain.
 */
export async function runTask<T>(key: TaskKey, message: string, work: (c: TaskContext) => Promise<T>): Promise<T | null> {
  const projectId = useEditor.getState().project?.id, current = useTasks.getState()[key];
  if (!projectId) return null;
  if (current && !current.error) { toast('Yang tadi masih berjalan. Tunggu sebentar.'); return null; }
  cancelled.delete(key);
  put(key, { projectId, jobId: null, message, progress: null, error: null, extra: undefined });
  const gone = () => useEditor.getState().project?.id !== projectId;
  const guard = () => { if (cancelled.has(key) || gone()) throw new Cancelled(); };
  try {
    const out = await work({
      guard,
      say: (m, progress = null) => { guard(); put(key, { message: m, progress }); },
      job: async (start, { from = 0, span = 1, message: fixed } = {}) => {
        guard();
        const j = await start();
        put(key, { jobId: j.id });
        if (cancelled.has(key)) void api.cancelJob(j.id).catch(() => {});
        const end = await follow(j, (x) => put(key, x.status === 'queued' ? { message: 'Menunggu pekerjaan lain selesai' } : { message: fixed ?? (x.message || message), progress: from + x.progress * span }));
        guard();
        return end;
      },
    });
    put(key, null);
    return out;
  } catch (e) {
    put(key, e instanceof Cancelled || gone() ? null : { error: e instanceof Error ? e.message : String(e), extra: (e as { extra?: string }).extra });
    return null;
  }
}

const kept = new Map<string, string>(), shown = new Set<string>(), busy = (j: Job) => j.status === 'running' || j.status === 'queued';
/** Pekerjaan `key` dimulai dari jendela yang sudah ditutup dan masih berjalan. */
export const stillRunning = (key: string) => kept.has(key);
/**
 * Pekerjaan yang dimulai dari sebuah jendela. Jendelanya boleh ditutup: saat dibuka lagi kemajuannya tampil kembali,
 * dan bila selesai selagi tertutup ada pesannya.
 */
export function useKeptJob(key: string) {
  const [id, set] = useState<string | null>(() => kept.get(key) ?? null), job = useApp((s) => s.jobs.find((j) => j.id === id));
  useEffect(() => { shown.add(key); return () => { shown.delete(key); }; }, [key]);
  const follow = (first: Job) => {
    if (!useApp.getState().jobs.some((j) => j.id === first.id)) putJob(first);
    kept.set(key, first.id);
    set(first.id);
    let off = () => {};
    const check = () => {
      const j = useApp.getState().jobs.find((x) => x.id === first.id);
      if (!j || busy(j)) return;
      off();
      kept.delete(key);
      if (shown.has(key) || j.status === 'cancelled') return;
      if (j.status === 'done') toast(`“${j.title}” selesai`, { tone: 'success', ms: 12000, action: { label: 'Buka folder', run: () => void api.openFolder('exports').catch(toastError) } });
      else toast(`“${j.title}” gagal: ${j.error ?? 'sebabnya tidak diketahui'}`, { tone: 'error', ms: 12000 });
    };
    off = useApp.subscribe(check);
    check();
  };
  return { id, job, follow, clear: () => set(null) };
}

/** Kemajuan atau galat sebuah tugas; kosong bila tidak ada yang berjalan. */
export function TaskStatus({ of, onRetry, note }: { of: TaskKey; onRetry?: () => void; note?: ReactNode }) {
  const { task } = useTask(of);
  if (!task) return null;
  if (task.error && task.extra) return <NeedsExtra id={task.extra} onReady={() => { clearTask(of); onRetry?.(); }} />;
  if (task.error) return <Problem text={task.error} onRetry={onRetry} onClose={() => clearTask(of)} />;
  return (
    <div className="task" role="status">
      {task.progress === null ? <div className="bar wait"><i /></div> : <Progress value={task.progress} />}
      <div className="row between"><span className="muted">{task.message}</span><span className="num muted">{task.progress === null ? '' : `${Math.round(task.progress * 100)}%`}</span></div>
      {note && <p className="hint">{note}</p>}
      <Button size="small" tone="ghost" onClick={() => cancelTask(of)}>Batalkan</Button>
    </div>
  );
}

export function Problem({ text, onRetry, onClose }: { text: string; onRetry?: () => void; onClose?: () => void }) {
  return (
    <div className="problem-box" role="alert">
      <TriangleAlert size={16} /><p>{text}</p>
      {(onRetry || onClose) && <div className="row">{onRetry && <Button size="small" onClick={onRetry}>Coba lagi</Button>}{onClose && <Button size="small" tone="ghost" onClick={onClose}>Tutup</Button>}</div>}
    </div>
  );
}
