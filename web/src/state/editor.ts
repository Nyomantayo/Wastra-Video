/**
 * Dokumen proyek yang sedang dibuka.
 *
 * server  = versi terakhir dari server
 * queue   = perubahan milik kita yang belum dikonfirmasi server
 * draft   = perubahan sementara selama drag/slider; baru dikirim saat pointer dilepas supaya undo tetap bersih
 * project = server + queue + draft, inilah yang ditampilkan
 */
import { create } from 'zustand';
import type { Project } from '../../../shared/project.ts';
import { applyOps, type OpInput } from '../../../shared/ops.ts';
import { api, ApiError, CLIENT_ID, type ProjectState } from '../lib/api.ts';
import { describeChange } from '../lib/describe.ts';
import { getMedia, listenProject } from './app.ts';
import { toast, toastError } from './ui.ts';

export type Selection =
  | { kind: 'clip' | 'overlay' | 'audio' | 'transition' | 'caption' | 'marker'; id: string }
  | { kind: 'key'; id: string; t: number }
  /** id = klip pemiliknya */
  | { kind: 'censor'; id: string; censor: string }
  | null;

interface EditorState {
  project: Project | null;
  canUndo: boolean;
  canRedo: boolean;
  selection: Selection;
  loadError: string | null;
}
export const useEditor = create<EditorState>(() => ({ project: null, canUndo: false, canRedo: false, selection: null, loadError: null }));
const set = useEditor.setState;

type Task = { type: 'ops'; ops: OpInput[] } | { type: 'undo' } | { type: 'redo' };
let server: Project | null = null;
let base: Project | null = null;
let queue: Task[] = [];
let sending: Task | null = null;
let draft: OpInput[] | null = null;

const lookup = (id: string) => getMedia(id);

export function selectionExists(p: Project, s: Selection): boolean {
  if (!s) return true;
  if (s.kind === 'overlay') return p.overlays.some((o) => o.id === s.id);
  if (s.kind === 'audio') return p.audio.some((a) => a.id === s.id);
  if (s.kind === 'caption') return p.captions.items.some((c) => c.id === s.id);
  if (s.kind === 'marker') return p.markers.some((m) => m.id === s.id);
  const clip = p.clips.find((c) => c.id === s.id);
  return !!clip && (s.kind !== 'censor' || clip.censors.some((c) => c.id === s.censor)) && (s.kind !== 'key' || clip.camera.some((k) => Math.abs(k.t - s.t) < 0.04));
}

function show() {
  let project = base;
  if (base && draft) {
    try { project = applyOps(base, draft, lookup); } catch { /* draft di luar batas: abaikan sampai kembali sah */ project = useEditor.getState().project ?? base; }
  }
  set((s) => ({ project, selection: project && !selectionExists(project, s.selection) ? null : s.selection }));
}
function rebase() {
  base = server;
  for (const task of queue) {
    if (task.type !== 'ops' || !base) continue;
    try { base = applyOps(base, task.ops, lookup); } catch { /* server yang akan melaporkan galatnya */ }
  }
  show();
}

function accept(state: ProjectState) {
  if (server && state.project.id !== server.id) return;
  if (server && state.project.rev < server.rev) return;
  server = state.project;
  set({ canUndo: state.canUndo, canRedo: state.canRedo });
}

async function pump() {
  if (sending || !queue.length || !server) return;
  const task = queue[0]!, id = server.id;
  sending = task;
  const finish = () => { if (queue[0] === task) queue.shift(); };
  try {
    const state = task.type === 'ops' ? await api.ops(id, task.ops) : task.type === 'undo' ? await api.undo(id) : await api.redo(id);
    if (server?.id !== id) return;
    finish();
    accept(state);
  } catch (e) {
    if (server?.id !== id) return;
    finish();
    toastError(e);
    if (e instanceof ApiError && e.status === 0) queue = [];
    else await api.project(id).then(accept).catch(() => {});
  } finally {
    sending = null;
    rebase();
    void pump();
  }
}

/** Kirim perubahan. Tampil seketika, lalu dikonfirmasi server. Satu panggilan = satu langkah undo. */
export function commit(ops: OpInput[]): boolean {
  draft = null;
  if (!base || !ops.length) { show(); return false; }
  try { applyOps(base, ops, lookup); } catch (e) { show(); toastError(e); return false; }
  queue.push({ type: 'ops', ops });
  rebase();
  void pump();
  return true;
}
export function setDraft(ops: OpInput[] | null) {
  draft = ops?.length ? ops : null;
  show();
}
export function commitDraft() {
  if (draft) commit(draft);
}
export const hasDraft = () => draft !== null;
/** Semua perubahan sudah sampai di server, jadi server melihat proyek yang sama dengan layar. */
export const settled = () => !draft && !queue.length && !sending;

export function undo() {
  if (!useEditor.getState().canUndo && !queue.length) return;
  draft = null;
  queue.push({ type: 'undo' });
  show();
  void pump();
}
export function redo() {
  if (!useEditor.getState().canRedo) return;
  draft = null;
  queue.push({ type: 'redo' });
  show();
  void pump();
}
export const select = (selection: Selection) => set({ selection });

export async function openProject(id: string) {
  closeProject();
  try {
    const state = await api.project(id);
    server = null;
    accept(state);
    rebase();
  } catch (e) {
    set({ loadError: e instanceof Error ? e.message : String(e) });
  }
}
export function closeProject() {
  server = base = null;
  queue = [];
  draft = null;
  set({ project: null, selection: null, canUndo: false, canRedo: false, loadError: null });
}

listenProject(
  (e) => {
    if (!server || e.project.id !== server.id || e.project.rev <= server.rev) return;
    const before = server;
    // Siaran perubahan sendiri bisa tiba sebelum balasan POST: anggap tugas itu sudah selesai.
    if (e.origin === CLIENT_ID) { if (sending && queue[0] === sending) queue.shift(); }
    accept(e);
    rebase();
    if (e.origin === CLIENT_ID) return;
    const who = e.origin?.startsWith('ui') ? 'Tab lain' : 'AI agent';
    const what = describeChange(before, e.project);
    toast(`${who} mengubah proyek${what ? `: ${what}` : ''}`, { key: 'external', ms: 9000, action: { label: 'Urungkan', run: undo } });
  },
  () => {
    if (server) void api.project(server.id).then((s) => { accept(s); rebase(); }).catch(() => {});
  },
);
