/**
 * Mengisi bagian gambar yang dihapus dengan potongan dari sekitarnya, tanpa model AI.
 * Caranya: dari ukuran kecil ke besar, tiap petak 7x7 di bagian yang hilang dicarikan petak termirip di luarnya
 * (pencarian acak yang menular ke tetangga), lalu warnanya dirata-rata dari semua petak yang menutupinya.
 * Cocok untuk langit, tembok, jalan, dan daun; benda besar di depan pola teratur tetap terlihat bekasnya.
 */
const R = 3, HOLE_LIMIT = 24000, ROI_LIMIT = 420;
interface Level { w: number; h: number; px: Float32Array; hole: Uint8Array }

/** Bagian kosong diisi warna sekitarnya yang makin kabur ke tengah. Dipakai sebagai tebakan awal dan untuk latar di belakang orang. */
export function smoothFill(px: Float32Array, hole: Uint8Array, w: number, h: number): void {
  if (w < 2 || h < 2) return;
  let any = false, all = true;
  for (let i = 0; i < hole.length; i++) if (hole[i]) any = true; else all = false;
  if (!any || all) return;
  const W = (w + 1) >> 1, H = (h + 1) >> 1, small = new Float32Array(W * H * 3), rest = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let n = 0, r = 0, g = 0, b = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const X = x * 2 + i, Y = y * 2 + j; if (X >= w || Y >= h) continue; const k = Y * w + X; if (hole[k]) continue; n++; r += px[k * 3]!; g += px[k * 3 + 1]!; b += px[k * 3 + 2]!; }
    const k = y * W + x;
    if (n) { small[k * 3] = r / n; small[k * 3 + 1] = g / n; small[k * 3 + 2] = b / n; } else rest[k] = 1;
  }
  smoothFill(small, rest, W, H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    if (!hole[k]) continue;
    const fx = Math.max(0, Math.min(W - 1, (x - 0.5) / 2)), fy = Math.max(0, Math.min(H - 1, (y - 0.5) / 2)), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1), a = fx - x0, b = fy - y0;
    for (let c = 0; c < 3; c++) px[k * 3 + c] = (small[(y0 * W + x0) * 3 + c]! * (1 - a) + small[(y0 * W + x1) * 3 + c]! * a) * (1 - b) + (small[(y1 * W + x0) * 3 + c]! * (1 - a) + small[(y1 * W + x1) * 3 + c]! * a) * b;
  }
}
function half(l: Level): Level {
  const w = l.w >> 1, h = l.h >> 1, px = new Float32Array(w * h * 3), hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x, a = (y * 2 * l.w + x * 2), q = [a, a + 1, a + l.w, a + l.w + 1];
    let n = 0;
    for (const i of q) { if (l.hole[i]) { hole[k] = 1; continue; } n++; for (let c = 0; c < 3; c++) px[k * 3 + c]! += l.px[i * 3 + c]!; }
    if (n) for (let c = 0; c < 3; c++) px[k * 3 + c]! /= n;
  }
  return { w, h, px, hole };
}
/** Hasilnya: untuk tiap petak yang menyentuh lubang, geseran ke petak sumbernya. */
function solve(l: Level, from: { w: number; h: number; dx: Int32Array; dy: Int32Array } | null, rounds: number): { w: number; h: number; dx: Int32Array; dy: Int32Array } {
  const { w, h, px, hole } = l, n = w * h, dx = new Int32Array(n), dy = new Int32Array(n), cost = new Float32Array(n).fill(Infinity), good = new Uint8Array(n), list: number[] = [], sources: number[] = [];
  let seed = 12345;
  const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const sum = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = hole[y * w + x]! + sum[y * (w + 1) + x + 1]! + sum[(y + 1) * (w + 1) + x]! - sum[y * (w + 1) + x]!;
  const holes = (x0: number, y0: number, x1: number, y1: number) => sum[(y1 + 1) * (w + 1) + x1 + 1]! - sum[y0 * (w + 1) + x1 + 1]! - sum[(y1 + 1) * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]!;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x, inside = x >= R && y >= R && x < w - R && y < h - R, c = holes(Math.max(0, x - R), Math.max(0, y - R), Math.min(w - 1, x + R), Math.min(h - 1, y + R));
    if (inside && !c) { good[k] = 1; sources.push(k); }
    if (c) list.push(k);
  }
  if (!sources.length) return { w, h, dx, dy };
  const distance = (x: number, y: number, X: number, Y: number, limit: number) => {
    let d = 0;
    for (let j = -R; j <= R; j++) {
      const v = y + j;
      if (v < 0 || v >= h) continue;
      for (let i = -R; i <= R; i++) {
        const u = x + i;
        if (u < 0 || u >= w) continue;
        const a = (v * w + u) * 3, b = ((Y + j) * w + X + i) * 3, r = px[a]! - px[b]!, g = px[a + 1]! - px[b + 1]!, q = px[a + 2]! - px[b + 2]!;
        d += r * r + g * g + q * q;
      }
      if (d >= limit) return d;
    }
    return d;
  };
  const test = (k: number, x: number, y: number, X: number, Y: number) => { if (X < R || Y < R || X >= w - R || Y >= h - R || !good[Y * w + X]) return; const d = distance(x, y, X, Y, cost[k]!); if (d < cost[k]!) { cost[k] = d; dx[k] = X - x; dy[k] = Y - y; } };
  for (const k of list) {
    const x = k % w, y = (k / w) | 0;
    if (from) { const p = Math.min(from.h - 1, y >> 1) * from.w + Math.min(from.w - 1, x >> 1); test(k, x, y, x + from.dx[p]! * 2, y + from.dy[p]! * 2); }
    for (let i = 0; i < 4 || cost[k] === Infinity && i < 40; i++) { const s = sources[Math.floor(random() * sources.length)]!; test(k, x, y, s % w, (s / w) | 0); }
  }
  for (let round = 0; round < rounds; round++) {
    if (round) for (const k of list) { const x = k % w, y = (k / w) | 0; cost[k] = distance(x, y, x + dx[k]!, y + dy[k]!, Infinity); }
    for (let pass = 0; pass < 4; pass++) {
      const s = pass % 2 ? 1 : -1;
      for (let i = 0; i < list.length; i++) {
        const k = list[pass % 2 ? list.length - 1 - i : i]!, x = k % w, y = (k / w) | 0;
        if (x + s >= 0 && x + s < w && cost[k + s] !== Infinity) test(k, x, y, x + dx[k + s]!, y + dy[k + s]!);
        if (y + s >= 0 && y + s < h && cost[k + s * w] !== Infinity) test(k, x, y, x + dx[k + s * w]!, y + dy[k + s * w]!);
        for (let r = Math.max(w, h); r >= 1; r /= 2) test(k, x, y, Math.round(x + dx[k]! + (random() * 2 - 1) * r), Math.round(y + dy[k]! + (random() * 2 - 1) * r));
      }
    }
    // Petak yang paling mirip paling menentukan warnanya.
    const sorted = Float32Array.from(list, (k) => cost[k]!).sort(), sigma = Math.max(200, sorted[Math.floor(sorted.length * 0.75)]!), next = new Float32Array(n * 3), weight = new Float32Array(n);
    for (const k of list) {
      const x = k % w, y = (k / w) | 0, a = Math.exp(-cost[k]! / (0.6 * sigma)) + 1e-6;
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
        const u = x + i, v = y + j;
        if (u < 0 || v < 0 || u >= w || v >= h) continue;
        const q = v * w + u;
        if (!hole[q]) continue;
        const b = ((v + dy[k]!) * w + u + dx[k]!) * 3;
        weight[q]! += a; next[q * 3]! += a * px[b]!; next[q * 3 + 1]! += a * px[b + 1]!; next[q * 3 + 2]! += a * px[b + 2]!;
      }
    }
    for (let q = 0; q < n; q++) if (hole[q] && weight[q]) for (let c = 0; c < 3; c++) px[q * 3 + c] = next[q * 3 + c]! / weight[q]!;
  }
  return { w, h, dx, dy };
}

/** `px` = RGBA selebar w; `mask` tidak nol = bagian yang diganti. Diubah di tempat. */
export function patchFill(px: Uint8ClampedArray | Uint8Array, w: number, h: number, mask: Uint8Array): void {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return;
  // Sumbernya dicari di sekitar lubang saja: potongan dari sisi lain gambar jarang cocok cahayanya.
  const room = Math.max(60, Math.max(x1 - x0, y1 - y0) * 1.1), a = Math.max(0, Math.floor(x0 - room)), b = Math.max(0, Math.floor(y0 - room)), W = Math.min(w, Math.ceil(x1 + room)) - a, H = Math.min(h, Math.ceil(y1 + room)) - b;
  const full: Level = { w: W, h: H, px: new Float32Array(W * H * 3), hole: new Uint8Array(W * H) };
  let count = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, i = (y + b) * w + x + a; full.hole[k] = mask[i] ? 1 : 0; count += full.hole[k]!; for (let c = 0; c < 3; c++) full.px[k * 3 + c] = px[i * 4 + c]!; }
  const levels = [full];
  while (levels.at(-1)!.w > 40 && levels.at(-1)!.h > 40 && levels.length < 8) levels.push(half(levels.at(-1)!));
  // Lubang besar tidak dicari sampai ukuran penuh; geserannya diteruskan ke gambar penuh di akhir.
  let finest = 0;
  while (finest < levels.length - 1 && (count / 4 ** finest > HOLE_LIMIT || Math.max(W, H) / 2 ** finest > ROI_LIMIT * 2)) finest++;
  let map: ReturnType<typeof solve> | null = null;
  for (let i = levels.length - 1; i >= finest; i--) {
    const l = levels[i]!;
    if (!map) smoothFill(l.px, l.hole, l.w, l.h);
    else {
      // Tebakan awal tingkat ini: warna dari petak yang ditemukan di tingkat sebelumnya.
      for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) { const k = y * l.w + x; if (!l.hole[k]) continue; const p = Math.min(map.h - 1, y >> 1) * map.w + Math.min(map.w - 1, x >> 1), X = Math.max(0, Math.min(l.w - 1, x + map.dx[p]! * 2)), Y = Math.max(0, Math.min(l.h - 1, y + map.dy[p]! * 2)), s = Y * l.w + X; for (let c = 0; c < 3; c++) l.px[k * 3 + c] = l.hole[s] ? levels[i + 1]!.px[(Math.min(map.h - 1, y >> 1) * map.w + Math.min(map.w - 1, x >> 1)) * 3 + c]! : l.px[s * 3 + c]!; }
    }
    map = solve(l, map, i === finest ? 3 : 5);
  }
  const out = levels[finest]!, f = 2 ** finest;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x;
    if (!full.hole[k]) continue;
    const i = ((y + b) * w + x + a) * 4;
    if (!finest) { for (let c = 0; c < 3; c++) px[i + c] = out.px[k * 3 + c]!; continue; }
    // Rincian diambil dari gambar penuh pada geseran empat petak terdekat.
    const u = Math.max(0, Math.min(out.w - 1.001, x / f - 0.5)), v = Math.max(0, Math.min(out.h - 1.001, y / f - 0.5)), u0 = Math.floor(u), v0 = Math.floor(v), sum = [0, 0, 0];
    let total = 0;
    for (const [p, q] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const m = Math.min(out.h - 1, v0 + q) * out.w + Math.min(out.w - 1, u0 + p), X = x + map!.dx[m]! * f, Y = y + map!.dy[m]! * f, g = (p ? u - u0 : 1 - u + u0) * (q ? v - v0 : 1 - v + v0);
      if (X < 0 || Y < 0 || X >= W || Y >= H || full.hole[Y * W + X] || g < 0.001) continue;
      const g2 = g ** 3; total += g2; for (let c = 0; c < 3; c++) sum[c]! += g2 * full.px[(Y * W + X) * 3 + c]!;
    }
    for (let c = 0; c < 3; c++) px[i + c] = total ? sum[c]! / total : out.px[(Math.min(out.h - 1, Math.floor(y / f)) * out.w + Math.min(out.w - 1, Math.floor(x / f))) * 3 + c]!;
  }
}
