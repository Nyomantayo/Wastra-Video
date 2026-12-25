/**
 * Membaca goyangan kamera dari gambar rekaman biasa. Sekali per rekaman, dari file preview (tegak, berlaju tetap, dan nomor framenya sama dengan ekspor).
 *   1. ratusan titik kecil diikuti dari frame ke frame (flow.ts),
 *   2. panjang fokus dan waktu baca sensor dicari dari rekaman itu sendiri: nilai yang membuat semua titik paling cocok dengan satu putaran kamera,
 *   3. putaran kamera tiap frame dihitung (turn.ts) dan disimpan sebagai steady.bin (susunannya di shared/steady.ts).
 */
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Media, Project } from '../../shared/project.ts';
import { STEADY_FILE, STEADY_HEAD, STEADY_STRIDE, STEADY_VERSION } from '../../shared/steady.ts';
import { UserError } from './errors.ts';
import { exactFps } from './graph.ts';
import { mediaFile, shakeStamp } from './mediadata.ts';
import { findMedia, saveMedia } from './store.ts';
import { moved, type Fit, type Points, type Turn } from './turn.ts';

/** Sisi terpanjang gambar yang dianalisis; ketelitiannya 0,05 piksel, jadi lebih besar tidak menambah apa-apa. */
const SIZE = 640;
/** Panjang fokus kamera utama HP (sekitar 28 mm), bila gerakannya terlalu sedikit untuk mengukurnya. */
const USUAL_F = 0.8;
export interface Part { file: string; fps: number; from: number; to: number; w: number; h: number; /** tinggi : lebar gambar asli */ tall: number; cols: number; rows: number }
export interface Pair { corners: number; matches: number; change: number; step: number }
type Speeds = [Turn, Turn][];
export type Ask = { do: 'stop' } | { do: 'cost'; pairs: number[]; tries: { f: number; readout: number }[]; speeds?: Speeds } | { do: 'fit'; f: number; readout: number; speeds?: Speeds };

/** Titik seandainya seluruh gambar dibaca seketika. `k` = waktu baca per satuan tinggi; `v` = laju putaran di frame lama dan baru. */
export function unroll(p: Points, f: number, k: number, [a, b]: [Turn, Turn]): Points {
  const q: Points = { n: p.n, x: new Float32Array(p.n), y: new Float32Array(p.n), u: new Float32Array(p.n), v: new Float32Array(p.n) }, at = new Float64Array(2);
  for (let i = 0; i < p.n; i++) {
    const r = -k * p.y[i]!, s = -k * p.v[i]!;
    moved([a[0] * r, a[1] * r, a[2] * r, 0], f, p.x[i]!, p.y[i]!, at); q.x[i] = at[0]!; q.y[i] = at[1]!;
    moved([b[0] * s, b[1] * s, b[2] * s, 0], f, p.u[i]!, p.v[i]!, at); q.u[i] = at[0]!; q.v[i] = at[1]!;
  }
  return q;
}
/** Nilai di antara dua tetangga termurah (parabola), dan seberapa jauh lebih baik daripada pembanding. */
function cheapest(x: readonly number[], cost: readonly number[]): number {
  const i = cost.indexOf(Math.min(...cost));
  if (i === 0 || i === cost.length - 1) return x[i]!;
  const [a, b, c] = [cost[i - 1]!, cost[i]!, cost[i + 1]!], [p, q, r] = [x[i - 1]!, x[i]!, x[i + 1]!], up = (q - p) ** 2 * (b - c) - (q - r) ** 2 * (b - a), down = (q - p) * (b - c) - (q - r) * (b - a);
  return Math.abs(down) < 1e-12 ? q : Math.max(p, Math.min(r, q - up / (2 * down)));
}

class Crew {
  readonly parts: Part[];
  private workers: Worker[];
  private broken: ((e: Error) => void) | null = null;
  constructor(parts: Part[]) { this.parts = parts; this.workers = parts.map((p) => new Worker(new URL('./shake-worker.ts', import.meta.url), { workerData: p })); }
  /** Balasan pertama yang memuat `key` dari tiap thread. */
  wait<T>(key: string, onProgress?: (k: number, frames: number) => void): Promise<T[]> {
    return Promise.all(this.workers.map((w, k) => new Promise<T>((resolve, reject) => {
      const hear = (m: Record<string, unknown>) => { if (m.progress) onProgress?.(k, m.progress as number); if (key in m) { off(); resolve(m[key] as T); } };
      const fail = (e: Error) => { off(); reject(e); }, gone = () => fail(new Error('Pembaca goyangan berhenti mendadak'));
      const off = () => { w.off('message', hear); w.off('error', fail); w.off('exit', gone); };
      w.on('message', hear); w.on('error', fail); w.on('exit', gone);
      this.broken = fail;
    })));
  }
  ask<T>(key: string, message: (part: Part, k: number) => Ask): Promise<T[]> { const r = this.wait<T>(key); this.workers.forEach((w, k) => w.postMessage(message(this.parts[k]!, k))); return r; }
  async stop() { this.broken = null; await Promise.all(this.workers.map((w) => w.terminate())); }
}

export interface Shake { data: Float32Array; f: number; readout: number; cuts: number; /** bagian frame yang gerakannya terbaca jelas */ clear: number }
export async function readShake(o: { file: string; fps: number; frames: number; width: number; height: number; threads?: number }, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<Shake> {
  const k = SIZE / Math.max(o.width, o.height), even = (v: number) => Math.max(32, Math.round((v * k) / 8) * 8), w = even(o.width), h = even(o.height), tall = o.height / o.width, cell = SIZE / 16;
  // Tiap thread memegang satu FFmpeg; beberapa inti disisakan supaya komputer tetap enak dipakai.
  const n = o.frames, threads = Math.max(1, Math.min(o.threads ?? Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2))), Math.ceil(n / 200)));
  const crew = new Crew(Array.from({ length: threads }, (_, i) => ({ file: o.file, fps: o.fps, from: Math.max(1, Math.round((i * n) / threads)), to: Math.round(((i + 1) * n) / threads), w, h, tall, cols: Math.round(w / cell), rows: Math.round(h / cell) })));
  const stop = () => void crew.stop();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const done = new Array(threads).fill(0) as number[];
    const pairs = (await crew.wait<Pair[]>('pairs', (i, f) => { done[i] = f; onProgress?.((0.8 * done.reduce((a, b) => a + b, 0)) / n); })).flat(), total = pairs.length;
    /** nomor pasangan di seluruh rekaman -> pembagian per thread */
    const share = <T>(list: number[], pick: (i: number) => T) => { let base = 0; return crew.parts.map((_, k) => { const size = counts[k]!, mine = list.filter((i) => i >= base && i < base + size), out = { pairs: mine.map((i) => i - base), values: mine.map(pick) }; base += size; return out; }); };
    const counts = crew.parts.map((p) => p.to - Math.max(0, p.from - 1) - 1);
    // Akhir rekaman kadang kurang satu dua frame dari catatannya.
    counts[threads - 1] = total - counts.slice(0, -1).reduce((a, b) => a + b, 0);
    const spread = (list: number[], most: number) => list.filter((_, i) => i % Math.max(1, Math.ceil(list.length / most)) === 0);
    const cost = async (list: number[], tries: { f: number; readout: number }[], speeds?: (i: number) => [Turn, Turn]) => {
      const parts = share(list, (i) => speeds?.(i) ?? ([[0, 0, 0, 0], [0, 0, 0, 0]] as [Turn, Turn])), all = await crew.ask<number[]>('costs', (_, k) => ({ do: 'cost', tries, pairs: parts[k]!.pairs, speeds: parts[k]!.values }));
      return tries.map((_, i) => all.reduce((s, c) => s + c[i]!, 0) / Math.max(1, list.length));
    };

    // ---- panjang fokus: hanya terbaca bila kamera cukup banyak menoleh ----
    const good = pairs.flatMap((p, i) => (p.matches > 40 && p.matches > 0.6 * p.corners ? [i] : [])), swift = good.filter((i) => pairs[i]!.step > 0.006 && pairs[i]!.step < 0.1);
    let f = USUAL_F;
    if (swift.length >= 40) {
      const list = spread([...swift].sort((a, b) => pairs[b]!.step - pairs[a]!.step).slice(0, Math.max(200, swift.length / 2)).sort((a, b) => a - b), 240), FS = [0.35, 0.42, 0.5, 0.6, 0.72, 0.87, 1.05, 1.3, 1.7, 2.5, 6], c = await cost(list, FS.map((x) => ({ f: x, readout: 0 })));
      if (Math.min(...c) < 0.985 * c.at(-1)!) {
        const rough = Math.exp(cheapest(FS.map(Math.log), c)), fine = [0.9, 0.95, 1, 1.05, 1.1].map((x) => x * rough);
        f = cheapest(fine, await cost(list, fine.map((x) => ({ f: x, readout: 0 }))));
      }
    }
    onProgress?.(0.86);

    // ---- putaran tiap frame, lalu waktu baca sensor dari perubahan lajunya ----
    let fits = (await crew.ask<(Fit | null)[]>('fits', () => ({ do: 'fit', f, readout: 0 }))).flat();
    const cut = scenes(pairs, fits), turns = () => mend(fits, cut);
    let t = turns();
    const rate = (j: number): Turn => { const a = j > 0 && !cut[j - 1] ? t[j - 1]! : null, b = j < total && !cut[j] ? t[j]! : null, x = a ?? b, y = b ?? a; return x && y ? [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2, 0] : [0, 0, 0, 0]; };
    const speeds = (i: number): [Turn, Turn] => [rate(i), rate(i + 1)], jerk = (i: number) => { const [a, b] = speeds(i); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * f; };
    let readout = 0;
    const lively = good.filter((i) => !cut[i] && jerk(i) > 0.002);
    if (lively.length >= 60) {
      const list = spread([...lively].sort((a, b) => jerk(b) - jerk(a)).slice(0, Math.max(240, lively.length / 2)).sort((a, b) => a - b), 300), RS = [-0.9, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8, 1], c = await cost(list, RS.map((r) => ({ f, readout: r })), speeds);
      if (Math.min(...c) < 0.988 * c[4]!) readout = Math.max(-1, Math.min(1, cheapest(RS, c)));
    }
    onProgress?.(0.93);
    if (readout) {
      const every = share(Array.from({ length: total }, (_, i) => i), speeds);
      fits = (await crew.ask<(Fit | null)[]>('fits', (_, k) => ({ do: 'fit', f, readout, speeds: every[k]!.values }))).flat();
      t = turns();
    }

    const data = new Float32Array(STEADY_HEAD + n * STEADY_STRIDE);
    data.set([STEADY_VERSION, n, f, readout, tall]);
    for (let i = 1; i < n; i++) { const x = t[i - 1]; data.set(x && !cut[i - 1] ? [...x, 1] : [0, 0, 0, 0, i - 1 < total ? 0 : 1], STEADY_HEAD + i * STEADY_STRIDE); }
    return { data, f, readout, cuts: cut.reduce((a, b) => a + b, 0), clear: fits.filter((x) => x && x.share > 0.5).length / Math.max(1, total) };
  } catch (e) {
    if (signal?.aborted) throw new Error('Dibatalkan');
    throw e;
  } finally { signal?.removeEventListener('abort', stop); await crew.stop(); }
}

/** Pergantian adegan di dalam rekaman: gambarnya berubah jauh lebih banyak daripada tetangganya dan titiknya tidak bisa diikuti. */
export function scenes(pairs: readonly Pair[], fits: readonly (Fit | null)[]): Uint8Array {
  return Uint8Array.from(pairs, (p, i) => {
    const kept = (p.matches * (fits[i]?.share ?? 0)) / Math.max(20, p.corners);
    if (kept > 0.35 || p.change < 0.25) return 0;
    const around = pairs.slice(Math.max(0, i - 8), i + 9).filter((_, k, l) => k !== Math.min(i, 8) && l.length > 1).map((x) => x.change).sort((a, b) => a - b);
    return p.change > 2.2 * (around[around.length >> 1] ?? 0) + 0.12 ? 1 : 0;
  });
}
/** Frame yang gerakannya tidak terbaca (terlalu buram atau gelap) diisi dari tetangganya, tidak menyeberangi pergantian adegan. */
export function mend(fits: readonly (Fit | null)[], cut: Uint8Array): Turn[] {
  const ok = (i: number) => { const x = fits[i]; return !!x && x.inliers >= 10 && x.share > 0.3; };
  return fits.map((x, i) => {
    if (cut[i]) return [0, 0, 0, 0];
    if (ok(i)) return x!.turn;
    let a = i - 1, b = i + 1;
    while (a >= 0 && !cut[a] && !ok(a)) a--;
    while (b < fits.length && !cut[b] && !ok(b)) b++;
    const A = a >= 0 && !cut[a] ? fits[a]!.turn : null, B = b < fits.length && !cut[b] ? fits[b]!.turn : null;
    if (!A && !B) return [0, 0, 0, 0];
    const k = A && B ? (i - a) / (b - a) : A ? 0 : 1;
    return [0, 1, 2, 3].map((j) => (A?.[j] ?? 0) * (1 - k) + (B?.[j] ?? 0) * k) as Turn;
  });
}

const reading = new Map<string, Promise<void>>();
/** Baca goyangan satu rekaman dan simpan di foldernya; permintaan bersamaan untuk rekaman yang sama menunggu pembacaan yang sedang berjalan. */
export function analyzeShake(m: Media, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<void> {
  const busy = reading.get(m.id);
  if (busy) return busy;
  const run = (async () => {
    const file = mediaFile(m.id, 'proxy.mp4');
    if (m.is360 || m.kind !== 'video') throw new UserError('Penghalus goyangan ini untuk video biasa. Rekaman 360 sudah distabilkan dari sensor kameranya.');
    if (m.status !== 'ready' || !existsSync(file)) throw new UserError(`Media "${m.name}" belum siap. Tunggu sampai selesai disiapkan.`, 409);
    if (m.frames < 3) throw new UserError('Video ini terlalu pendek untuk dihaluskan.');
    const r = await readShake({ file, fps: exactFps(m.fps), frames: m.frames, width: m.width, height: m.height }, onProgress, signal), out = mediaFile(m.id, STEADY_FILE);
    writeFileSync(`${out}.part`, new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
    renameSync(`${out}.part`, out);
    m.hasShake = true;
    saveMedia(m);
  })().finally(() => reading.delete(m.id));
  reading.set(m.id, run);
  return run;
}
/** Rekaman biasa di proyek yang penghalusnya menyala tetapi goyangannya belum pernah dibaca. */
export function unreadShake(p: Pick<Project, 'clips' | 'overlays'>): Media[] {
  const ids = new Set([...p.clips, ...p.overlays.filter((o) => o.type === 'video')].filter((c) => c.steady.mode !== 'off').map((c) => c.mediaId));
  return [...ids].flatMap((id) => { const m = findMedia(id); return m && m.kind === 'video' && !m.is360 && m.status === 'ready' && m.frames >= 3 && !shakeStamp(id) ? [m] : []; });
}
