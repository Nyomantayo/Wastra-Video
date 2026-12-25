/**
 * Pencampur suara preview. Hitungannya shared/mix.ts, sama persis dengan ekspor; di sini hanya cara mengambil PCM dari server,
 * membuat potongan 100 ms sedikit lebih cepat daripada yang didengar, dan mengukur kerasnya.
 */
import { LoudnessMeter, SafetyLimiter } from '../../../shared/dsp.ts';
import { Mixdown, type PcmReader } from '../../../shared/mix.ts';
import type { SoundPlan } from '../../../shared/sound.ts';
import { RATE } from '../../../shared/stretch.ts';
import { BLOCK, type FromWorker, type ToWorker } from './sound-protocol.ts';

const CHUNK = RATE * 5, KEEP = 26;
const scope = self as unknown as { postMessage(m: FromWorker, move?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

/** Potongan 5 detik dari server, disimpan paling banyak sekitar 50 MB. */
const cache = new Map<string, Promise<Float32Array>>();
let stamps: Record<string, string> = {};
function chunk(mediaId: string, track: number, index: number): Promise<Float32Array> {
  const key = `${mediaId}@${stamps[mediaId] ?? ''}/${track}/${index}`, hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const load = (async () => {
    const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/pcm?track=${track}&from=${index * CHUNK}&count=${CHUNK}`);
    if (!res.ok) throw new Error((await res.json().catch(() => null) as { error?: string } | null)?.error ?? `Suara tidak bisa dibaca (${res.status})`);
    return new Float32Array(await res.arrayBuffer());
  })();
  // Yang gagal boleh dicoba lagi nanti, tapi tidak di setiap potongan.
  load.catch(() => setTimeout(() => cache.delete(key), 3000));
  cache.set(key, load);
  for (const old of cache.keys()) { if (cache.size <= KEEP) break; cache.delete(old); }
  return load;
}
let complain: (message: string) => void = () => {};
const reader: PcmReader = {
  async read(mediaId, track, from, count) {
    const out = new Float32Array(count * 2), first = Math.floor(from / CHUNK), last = Math.floor((from + count - 1) / CHUNK);
    // Potongan berikutnya diminta sebelum dibutuhkan.
    if (from + count > (last + 0.5) * CHUNK) void chunk(mediaId, track, last + 1).catch(() => {});
    await Promise.all(Array.from({ length: last - first + 1 }, async (_, i) => {
      const at = (first + i) * CHUNK;
      try {
        const pcm = await chunk(mediaId, track, first + i), a = Math.max(from, at), b = Math.min(from + count, at + CHUNK);
        out.set(pcm.subarray((a - at) * 2, (b - at) * 2), (a - from) * 2);
      } catch (e) { complain((e as Error).message); }
    }));
    return out;
  },
};

let current = 0, until = 0, wake = () => {};
async function produce(gen: number, plan: SoundPlan, at: number) {
  const mix = new Mixdown(plan, reader, at), limit = new SafetyLimiter(), meter = new LoudnessMeter();
  complain = (message) => { if (gen === current) scope.postMessage({ type: 'error', gen, message }); };
  while (gen === current) {
    if (mix.at >= until) { await new Promise<void>((r) => { wake = r; }); continue; }
    const start = mix.at, pcm = await mix.next(BLOCK);
    if (gen !== current) return;
    const peaks = new Float32Array(8), step = BLOCK / 4;
    for (let i = 0; i < pcm.length; i++) { const k = Math.floor((i >> 1) / step) * 2 + (i & 1), v = Math.abs(pcm[i]!); if (v > peaks[k]!) peaks[k] = v; }
    meter.push(pcm);
    const power = meter.steps.pop() ?? 0;
    limit.run(pcm);
    const left = new Float32Array(BLOCK), right = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) { left[i] = pcm[i * 2]!; right[i] = pcm[i * 2 + 1]!; }
    scope.postMessage({ type: 'block', gen, at: start, left, right, level: { peaks, power } }, [left.buffer, right.buffer]);
  }
}
scope.onmessage = ({ data: m }) => {
  if (m.type === 'want') { if (m.gen === current) { until = m.until; wake(); } return; }
  if (m.type === 'stop') { current = 0; wake(); return; }
  stamps = m.stamps;
  if (m.type === 'warm') { if (!current) void new Mixdown(m.plan, reader, m.at).next(BLOCK * 2).catch(() => {}); return; }
  current = m.gen; until = m.until;
  wake();
  void produce(m.gen, m.plan, m.at).catch((e: Error) => scope.postMessage({ type: 'error', gen: m.gen, message: e.message }));
};
