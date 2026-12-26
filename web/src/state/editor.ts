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
import { undoable } from '../features/common/done.ts';
import { describeChange } from '../lib/describe.ts';
import { getMedia, listenProject, useApp } from './app.ts';
import { alive } from './queue.ts';
import { share } from './share.ts';
import { toast, toastError, useUi } from './ui.ts';

export type Selection =
  | { kind: 'clip' | 'overlay' | 'audio' | 'transition' | 'caption' | 'marker'; id: string }
  | { kind: 'key'; id: string; t: number }
  /** id = klip pemiliknya */
  | { kind: 'censor'; id: string; censor: string }
  | null;
/** Satu item di pilihan ganda. */
export interface Picked { kind: 'clip' | 'overlay' | 'audio' | 'transition' | 'caption' | 'marker'; id: string }
/** Transisi memakai id klipnya, jadi perlu dibedakan dari klip itu sendiri. */
export const pickKey = (p: Picked) => (p.kind === 'transition' ? `transition:${p.id}` : p.id);

interface EditorState {
  project: Project | null;
  canUndo: boolean;
  canRedo: boolean;
  /** item utama: yang tampil di panel kanan dan di preview */
  selection: Selection;
  /** semua yang dipilih, termasuk item utama */
  picked: readonly Picked[];
  /** isi `picked` untuk dicari cepat oleh ratusan blok timeline (lihat pickKey) */
  chosen: ReadonlySet<string>;
  loadError: string | null;
}
const NONE: { picked: readonly Picked[]; chosen: ReadonlySet<string> } = { picked: [], chosen: new Set() };
export const useEditor = create<EditorState>(() => ({ project: null, canUndo: false, canRedo: false, selection: null, ...NONE, loadError: null }));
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
  set((s) => {
    const next = project && s.project && s.project.id === project.id ? share(s.project, project) : project;
    if (!next) return { project: next };
    const left = s.picked.filter((x) => selectionExists(next, x)), picks = left.length === s.picked.length ? {} : list(left);
    return { project: next, ...picks, selection: selectionExists(next, s.selection) ? s.selection : left.at(-1) ?? null };
  });
}
function rebase() {
  base = server;
  for (const task of alive(queue)) {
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

/** Server tidak menjawab: antrean ditahan di halaman ini sampai tersambung lagi. */
let held = false;
/** revisi proyek saat tugas terakhir dikirim, ditambah perubahan orang lain sesudahnya */
let sentRev = 0;
const countUnsaved = () => useApp.setState({ unsaved: held ? alive(queue).length : 0 });
/** Tersambung lagi. Tugas yang sedang dikirim saat putus mungkin sudah sempat tersimpan: nomor revisi yang naik menandakan itu. */
async function resume() {
  if (!server) return;
  const id = server.id, cut = held;
  let state: ProjectState;
  try { state = await api.project(id); } catch (e) {
    // Belum benar-benar siap (misalnya server baru menyala); dicoba lagi sebentar lagi.
    if (cut && (e as ApiError).status === 0) setTimeout(() => void resume(), 2000);
    return;
  }
  if (server?.id !== id) return;
  if (cut && !sending) {
    const count = queue.length;
    if (state.project.rev > sentRev) queue.shift();
    held = false;
    countUnsaved();
    if (count) toast('Tersambung lagi. Perubahan yang tertunda sudah dikirim.', { tone: 'success', key: 'sambung' });
  }
  accept(state);
  rebase();
  void pump();
}

async function pump() {
  if (sending || held || !queue.length || !server) return;
  const task = queue[0]!, id = server.id;
  sending = task;
  sentRev = server.rev;
  const finish = () => { if (queue[0] === task) queue.shift(); };
  try {
    const state = task.type === 'ops' ? await api.ops(id, task.ops) : task.type === 'undo' ? await api.undo(id) : await api.redo(id);
    if (server?.id !== id) return;
    finish();
    accept(state);
  } catch (e) {
    if (server?.id !== id) return;
    if (e instanceof ApiError && e.status === 0) {
      held = true;
      // Kalau hanya permintaan ini yang gagal, jalur siaran tidak pernah putus dan tidak ada yang memanggil resume().
      setTimeout(() => { if (held && useApp.getState().online) void resume(); }, 1500);
    } else {
      finish();
      toastError(e);
      await api.project(id).then(accept).catch(() => {});
    }
  } finally {
    sending = null;
    countUnsaved();
    rebase();
    void pump();
  }
}

/** Operasi yang mengubah letak klip mengikuti tombol "Ikut bergeser", kecuali operasinya sudah menentukan sendiri. */
const TIMING = ['in', 'out', 'speed', 'speedCurve', 'transition'];
const settle = (ops: OpInput[]): OpInput[] => {
  const { ripple } = useUi.getState();
  return ops.map((o) => (!o.op.startsWith('clip.') || 'ripple' in o || (o.op === 'clip.update' && !TIMING.some((k) => k in o.patch)) ? o : { ...o, ripple } as OpInput));
};

/** Kirim perubahan. Tampil seketika, lalu dikonfirmasi server. Satu panggilan = satu langkah undo. */
export function commit(input: OpInput[]): boolean {
  draft = null;
  if (!base || !input.length) { show(); return false; }
  const ops = settle(input);
  try {
    // Yang tidak mengubah apa-apa tidak perlu menjadi satu langkah urungkan.
    if (share(base, applyOps(base, ops, lookup)) === base) { show(); return true; }
  } catch (e) { show(); toastError(e); return false; }
  queue.push({ type: 'ops', ops });
  countUnsaved();
  rebase();
  void pump();
  return true;
}
export function setDraft(ops: OpInput[] | null) {
  draft = ops?.length ? settle(ops) : null;
  show();
}
export function commitDraft() {
  if (draft) commit(draft);
}
export const hasDraft = () => draft !== null;
/** Semua perubahan sudah sampai di server, jadi server melihat proyek yang sama dengan layar. */
export const settled = () => !draft && !queue.length && !sending;
/** Menunggu sampai perubahan terakhir tersimpan, sebelum meminta server mengolah isi proyek. */
export async function flush(): Promise<void> {
  commitDraft();
  for (let i = 0; i < 200 && !settled(); i++) await new Promise((r) => setTimeout(r, 25));
}
/** Pakai keadaan proyek dari jawaban server di luar antrean ops, mis. sesudah versi lama dikembalikan. */
export function adopt(state: ProjectState): void {
  accept(state);
  rebase();
}

const later = () => toast('Aplikasi sedang terputus. Perubahan yang sudah tersimpan bisa diurungkan setelah tersambung lagi.', { key: 'sambung' });
export function undo() {
  if (!useEditor.getState().canUndo && !queue.length) return;
  // Riwayat yang sudah tersimpan ada di server. Selama terputus, tekanan yang berulang tidak boleh menumpuk lalu membatalkan semuanya sekaligus.
  if (held && !alive(queue).length) { later(); return; }
  draft = null;
  queue.push({ type: 'undo' });
  countUnsaved();
  rebase();
  void pump();
}
export function redo() {
  if (!useEditor.getState().canRedo) return;
  if (held) { later(); return; }
  draft = null;
  queue.push({ type: 'redo' });
  rebase();
  void pump();
}
const list = (picked: readonly Picked[]) => ({ picked, chosen: new Set(picked.map(pickKey)) });
/** Titik kamera dan sensor adalah bagian klip, jadi klipnya yang tercatat sebagai pilihan. */
const asPicked = (s: Selection): Picked | null => (!s ? null : s.kind === 'key' || s.kind === 'censor' ? { kind: 'clip', id: s.id } : { kind: s.kind, id: s.id });
/** Pilih satu hal saja. */
export function select(selection: Selection) {
  const one = asPicked(selection), { picked } = useEditor.getState(), same = one ? picked.length === 1 && pickKey(picked[0]!) === pickKey(one) : !picked.length;
  set(same ? { selection } : { selection, ...(one ? list([one]) : NONE) });
}
/** Pilih banyak sekaligus; `main` = item utamanya (bawaan: yang terakhir). */
export function selectMany(picked: readonly Picked[], main: Picked | undefined = picked.at(-1)) {
  const once = [...new Map(picked.map((x) => [pickKey(x), x])).values()];
  set({ selection: main ?? null, ...list(once) });
}
/** Ctrl+klik: tambahkan ke pilihan, atau keluarkan bila sudah terpilih. */
export function togglePick(x: Picked) {
  const { picked, chosen } = useEditor.getState(), key = pickKey(x);
  if (chosen.has(key)) selectMany(picked.filter((y) => pickKey(y) !== key)); else selectMany([...picked, x]);
}
export const isMulti = () => useEditor.getState().picked.length > 1;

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
  held = false;
  countUnsaved();
  draft = null;
  set({ project: null, selection: null, ...NONE, canUndo: false, canRedo: false, loadError: null });
}

listenProject(
  (e) => {
    if (!server || e.project.id !== server.id || e.project.rev <= server.rev) return;
    const before = server;
    // Siaran perubahan sendiri bisa tiba sebelum balasan POST: anggap tugas itu sudah selesai.
    if (e.origin === CLIENT_ID) { if (sending && queue[0] === sending) queue.shift(); } else sentRev++;
    accept(e);
    rebase();
    if (e.origin === CLIENT_ID) return;
    const who = e.origin?.startsWith('ui') ? 'Tab lain' : 'AI agent';
    const what = describeChange(before, e.project);
    undoable(`${who} mengubah proyek${what ? `: ${what}` : ''}`, { key: 'external', ms: 9000 });
  },
  () => void resume(),
);
addEventListener('beforeunload', (e) => { if (held && alive(queue).length) e.preventDefault(); });
