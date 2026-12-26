/**
 * Proses Python (scripts/vision_worker.py) untuk pelacakan dan deteksi. Paling banyak satu proses dibiarkan hidup
 * menunggu permintaan berikutnya, lalu ditutup setelah menganggur supaya RAM kembali.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { MOTION_FILE } from '../../../shared/camera.ts';
import type { Media } from '../../../shared/project.ts';
import { UserError } from '../errors.ts';
import type { JobContext } from '../jobs.ts';
import { mediaFile } from '../mediadata.ts';
import { ROOT, TOOLS } from '../paths.ts';
import { PYTHON, requireVision } from './models.ts';

type Proc = ChildProcessByStdio<Writable, Readable, Readable>;
type Reply = { id?: number; progress?: number; message?: string; ok?: boolean; user?: boolean; error?: string; result?: unknown };
interface Worker { proc: Proc; onReply: (r: Reply) => void; onGone: (why: string) => void }
const IDLE_MS = 3 * 60_000;
let idle: Worker | null = null, timer: NodeJS.Timeout | undefined, nextId = 1;
const alive = new Set<Proc>();
process.on('exit', () => { for (const p of alive) p.kill(); });

function start(): Worker {
  const proc = spawn(PYTHON, ['-X', 'utf8', join(ROOT, 'scripts', 'vision_worker.py')], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', WASTRA_TOOLS: TOOLS } });
  const w: Worker = { proc, onReply: () => {}, onGone: () => {} };
  alive.add(proc);
  let buf = '', err = '';
  proc.stdout.setEncoding('utf8').on('data', (d: string) => {
    const lines = (buf + d).split('\n');
    buf = lines.pop()!;
    for (const line of lines) w.onReply(JSON.parse(line) as Reply);
  });
  proc.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-3000)));
  proc.stdin.on('error', () => {});
  const gone = (why: string) => { alive.delete(proc); if (idle === w) idle = null; w.onGone(why); };
  proc.on('error', (e) => gone(e.message));
  proc.on('close', (code) => gone(err.trim().split('\n').at(-1) || `kode ${code}`));
  return w;
}

/** Data media yang dibutuhkan pekerja. */
export function source(m: Media) {
  const motion = mediaFile(m.id, MOTION_FILE);
  return { proxy: mediaFile(m.id, 'proxy.mp4'), motion: m.hasMotion && existsSync(motion) ? motion : null, fps: m.fps, frames: m.frames, is360: m.is360 };
}

export async function askVision<T>(req: { do: string } & Record<string, unknown>, ctx?: Pick<JobContext, 'signal' | 'progress'>): Promise<T> {
  requireVision();
  if (ctx?.signal.aborted) throw new Error('Dibatalkan');
  clearTimeout(timer);
  const w = idle ?? start(), id = nextId++;
  idle = null;
  const stop = () => w.proc.kill();
  ctx?.signal.addEventListener('abort', stop, { once: true });
  try {
    const r = await new Promise<Reply>((resolve, reject) => {
      w.onGone = (why) => reject(new Error(ctx?.signal.aborted ? 'Dibatalkan' : `Mesin penglihatan berhenti: ${why}. Bila berulang, pasang ulang fitur penglihatan di “Komputer & fitur”`));
      w.onReply = (m) => {
        if (m.id !== id) return;
        if (m.ok === undefined) ctx?.progress(m.progress ?? 0, m.message);
        else resolve(m);
      };
      w.proc.stdin.write(`${JSON.stringify({ id, ...req })}\n`);
    });
    if (!r.ok) throw r.user ? new UserError(r.error!) : new Error(`Analisis gambar gagal: ${r.error}`);
    return r.result as T;
  } finally {
    ctx?.signal.removeEventListener('abort', stop);
    if (alive.has(w.proc) && !w.proc.killed) {
      w.onGone = () => {};
      if (idle) w.proc.stdin.end(); // sudah ada satu yang menunggu
      else idle = w;
      timer = setTimeout(stopVision, IDLE_MS).unref();
    }
  }
}
/** Tutup proses yang menganggur (dipakai juga oleh tes). */
export function stopVision(): void {
  clearTimeout(timer);
  idle?.proc.stdin.end();
  idle = null;
}
