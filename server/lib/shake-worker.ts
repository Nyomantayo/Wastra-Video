/** Satu bagian rekaman untuk pembaca goyangan (shake.ts), di thread sendiri supaya aplikasi tetap lancar. */
import { parentPort, workerData } from 'node:worker_threads';
import { ffmpegFrames } from './ffmpeg.ts';
import { corners, follow, pyramid, type Level } from './flow.ts';
import { centred, fitTurn, misfit, type Fit, type Points } from './turn.ts';
import { unroll, type Ask, type Pair, type Part } from './shake.ts';

const { file, fps, from, to, w, h, tall, cols, rows } = workerData as Part, port = parentPort!;
const pairs: Pair[] = [], points: (Points | null)[] = [];
let prev: Level[] | undefined, cur: Level[] | undefined, seen = 0, drift: [number, number] = [0, 0];

const middle = (a: Float32Array, b: Float32Array, n: number) => { const d = Float32Array.from({ length: n }, (_, i) => b[i]! - a[i]!).sort(); return n ? d[n >> 1]! : 0; };
/** Beda dua gambar kecil sesudah terang rata-ratanya disamakan, dibanding coraknya sendiri: mendekati 1 atau lebih bila adegannya lain. */
function change(a: Level, b: Level): number {
  const n = a.px.length;
  let ma = 0, mb = 0, d = 0, c = 0;
  for (let i = 0; i < n; i++) { ma += a.px[i]!; mb += b.px[i]!; }
  ma /= n; mb /= n;
  for (let i = 0; i < n; i++) { const x = a.px[i]! - ma, y = b.px[i]! - mb; d += Math.abs(x - y); c += Math.abs(x) + Math.abs(y); }
  return (2 * d) / (c + n);
}
// Bagian kedua dan seterusnya membaca satu frame lebih awal sebagai pasangan pertamanya.
const first = Math.max(0, from - 1);
await ffmpegFrames({
  args: [...(first ? ['-ss', ((first - 0.5) / fps).toFixed(6)] : []), '-i', file, '-an', '-frames:v', String(to - first), '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], frameBytes: w * h,
  onFrame: (b) => {
    [prev, cur] = [cur, prev];
    cur = pyramid(b, w, h, 4, cur);
    if (seen++ && prev) {
      const c = corners(prev, cols, rows), m = follow(prev, cur, c, (x, y) => [x + drift[0], y + drift[1]]), alike = m.n / Math.max(1, c.n);
      drift = m.n > 10 && alike > 0.4 ? [middle(m.x, m.u, m.n), middle(m.y, m.v, m.n)] : [0, 0];
      points.push(m.n >= 8 ? centred(m, w, h, tall) : null);
      pairs.push({ corners: c.n, matches: m.n, change: change(prev[3]!, cur[3]!), step: Math.hypot(drift[0], drift[1]) / w });
    }
    if (seen % 30 === 0) port.postMessage({ progress: seen });
  },
});
port.postMessage({ pairs });
port.on('message', (ask: Ask) => {
  if (ask.do === 'stop') { port.close(); return; }
  const near = 1.6 / w;
  if (ask.do === 'cost') {
    // Jumlah ketidakcocokan untuk beberapa pilihan panjang fokus atau waktu baca sensor, hanya pada pasangan yang diminta.
    const costs = ask.tries.map((t) => ask.pairs.reduce((s, k, i) => {
      const p = points[k];
      if (!p) return s;
      const q = t.readout && ask.speeds ? unroll(p, t.f, t.readout / tall, ask.speeds[i]!) : p, r = fitTurn(q, t.f, near, 32);
      return s + (r ? misfit(q, t.f, r.turn, near) / q.n : 1);
    }, 0));
    port.postMessage({ costs });
    return;
  }
  const fits: (Fit | null)[] = points.map((p, k) => p && fitTurn(ask.readout && ask.speeds ? unroll(p, ask.f, ask.readout / tall, ask.speeds[k]!) : p, ask.f, near));
  port.postMessage({ fits });
});
