/**
 * Mengikuti titik-titik kecil dari satu gambar ke gambar berikutnya (Lucas-Kanade bertingkat), ketelitian pecahan piksel.
 * Murni TypeScript tanpa pustaka tambahan; dipakai pembaca goyangan (shake.ts).
 */
export interface Level { w: number; h: number; px: Float32Array }
/** Titik di gambar lama (x, y) dan letaknya di gambar baru (u, v), piksel level 0. */
export interface Matches { n: number; x: Float32Array; y: Float32Array; u: Float32Array; v: Float32Array }

/** Gambar abu-abu dan salinannya yang diperkecil separuh berkali-kali. Tempat `into` dipakai ulang supaya tidak membebani memori. */
export function pyramid(gray: Uint8Array, w: number, h: number, levels: number, into?: Level[]): Level[] {
  const out = into ?? Array.from({ length: levels }, (_, i) => ({ w: w >> i, h: h >> i, px: new Float32Array((w >> i) * (h >> i)) }));
  const base = out[0]!.px;
  for (let i = 0; i < base.length; i++) base[i] = gray[i]!;
  for (let l = 1; l < levels; l++) {
    const a = out[l - 1]!, b = out[l]!;
    for (let y = 0; y < b.h; y++) for (let x = 0, i = y * b.w, p = 2 * y * a.w; x < b.w; x++, i++, p += 2) b.px[i] = 0.25 * (a.px[p]! + a.px[p + 1]! + a.px[p + a.w]! + a.px[p + a.w + 1]!);
  }
  return out;
}

/**
 * Titik yang mudah dikenali lagi (sudut benda), paling banyak satu per petak supaya tersebar rata: satu benda bergerak yang penuh corak tidak boleh menang sendiri.
 * Dicari di level 1, hasilnya koordinat level 0.
 */
export function corners(pyr: readonly Level[], cols: number, rows: number, margin = 5): { x: Float32Array; y: Float32Array; n: number } {
  const { w, h, px } = pyr[1]!, best = new Float32Array(cols * rows), at = new Int32Array(cols * rows).fill(-1), R = 2;
  // Jumlah xx, yy, xy per kolom untuk 2R+1 baris, digeser turun satu baris tiap kali.
  const sum = [0, 1, 2].map(() => new Float32Array(w)), line = Array.from({ length: 2 * R + 1 }, () => [0, 1, 2].map(() => new Float32Array(w)));
  const [sxx, syy, sxy] = sum as [Float32Array, Float32Array, Float32Array];
  const add = (y: number) => {
    const [xx, yy, xy] = line[y % line.length]! as [Float32Array, Float32Array, Float32Array];
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const gx = px[i + 1]! - px[i - 1]!, gy = px[i + w]! - px[i - w]!;
      sxx[x] = sxx[x]! - xx[x]! + (xx[x] = gx * gx); syy[x] = syy[x]! - yy[x]! + (yy[x] = gy * gy); sxy[x] = sxy[x]! - xy[x]! + (xy[x] = gx * gy);
    }
  };
  let top = 0;
  for (let y = 1; y < h - 1; y++) {
    add(y);
    const c = y - R;
    if (c < margin || c >= h - margin) continue;
    const row = Math.min(rows - 1, Math.floor((c * rows) / h)) * cols;
    for (let x = margin; x < w - margin; x++) {
      let a = 0, b = 0, d = 0;
      for (let k = x - R; k <= x + R; k++) { a += sxx[k]!; b += syy[k]!; d += sxy[k]!; }
      const e = 0.5 * (a + b - Math.sqrt((a - b) * (a - b) + 4 * d * d)), cell = row + Math.min(cols - 1, Math.floor((x * cols) / w));
      if (e > best[cell]!) { best[cell] = e; at[cell] = c * w + x; if (e > top) top = e; }
    }
  }
  const x = new Float32Array(best.length), y = new Float32Array(best.length), least = Math.max(150, top * 0.002);
  let n = 0;
  for (let i = 0; i < best.length; i++) if (best[i]! > least) { const p = at[i]!; x[n] = (p % w) * 2 + 0.5; y[n++] = Math.floor(p / w) * 2 + 0.5; }
  return { x, y, n };
}

const RADIUS = 5, SIZE = 2 * RADIUS + 1, AREA = SIZE * SIZE, WIDE = SIZE + 2;
const patch = new Float32Array(WIDE * WIDE), tone = new Float32Array(AREA), gradX = new Float32Array(AREA), gradY = new Float32Array(AREA), seen = new Float32Array(AREA);

/** Potongan size x size di sekitar (cx, cy), interpolasi bilinear. false bila keluar gambar. */
function sample(l: Level, cx: number, cy: number, radius: number, out: Float32Array): boolean {
  const { w, px } = l, x0 = Math.floor(cx), y0 = Math.floor(cy), size = 2 * radius + 1;
  if (!(x0 - radius >= 0 && y0 - radius >= 0 && x0 + radius + 1 < w && y0 + radius + 1 < l.h)) return false;
  const fx = cx - x0, fy = cy - y0, a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
  for (let y = 0, o = 0; y < size; y++) for (let x = 0, i = (y0 - radius + y) * w + x0 - radius; x < size; x++, i++, o++) out[o] = a * px[i]! + b * px[i + 1]! + c * px[i + w]! + d * px[i + w + 1]!;
  return true;
}

/**
 * Letak tiap titik `from` (pada `a`) di gambar `b`. `guess` = tebakan awal letak barunya, bila ada.
 * Perbedaan terang diabaikan (rata-rata petaknya dikurangkan), jadi pencahayaan otomatis kamera tidak mengganggu.
 */
export function follow(a: readonly Level[], b: readonly Level[], from: { x: Float32Array; y: Float32Array; n: number }, guess?: (x: number, y: number) => [number, number]): Matches {
  const n = from.n, out: Matches = { n: 0, x: new Float32Array(n), y: new Float32Array(n), u: new Float32Array(n), v: new Float32Array(n) };
  points: for (let i = 0; i < n; i++) {
    const X = from.x[i]!, Y = from.y[i]!, start = guess?.(X, Y);
    let dx = start ? start[0] - X : 0, dy = start ? start[1] - Y : 0, error = 0;
    for (let l = a.length - 1; l >= 0; l--) {
      const s = 1 / (1 << l), A = a[l]!, B = b[l]!, x = (X + 0.5) * s - 0.5, y = (Y + 0.5) * s - 0.5;
      if (!sample(A, x, y, RADIUS + 1, patch)) { if (l) continue; continue points; }
      let mean = 0, mx = 0, my = 0;
      for (let r = 0, o = 0; r < SIZE; r++) for (let c = 0, p = (r + 1) * WIDE + 1; c < SIZE; c++, p++, o++) {
        mean += tone[o] = patch[p]!;
        mx += gradX[o] = 0.5 * (patch[p + 1]! - patch[p - 1]!);
        my += gradY[o] = 0.5 * (patch[p + WIDE]! - patch[p - WIDE]!);
      }
      mean /= AREA; mx /= AREA; my /= AREA;
      let xx = 0, yy = 0, xy = 0;
      for (let o = 0; o < AREA; o++) { const gx = (gradX[o] = gradX[o]! - mx), gy = (gradY[o] = gradY[o]! - my); tone[o] = tone[o]! - mean; xx += gx * gx; yy += gy * gy; xy += gx * gy; }
      const det = xx * yy - xy * xy;
      if (det < 1e-3 * (xx + yy) * (xx + yy) || xx + yy < 60) { if (l) continue; continue points; }
      let ux = dx * s, uy = dy * s;
      const ox = ux, oy = uy;
      for (let it = 0; it < (l ? 8 : 14); it++) {
        if (!sample(B, x + ux, y + uy, RADIUS, seen)) { if (l) { ux = ox; uy = oy; break; } continue points; }
        let m = 0;
        for (let o = 0; o < AREA; o++) m += seen[o]!;
        m /= AREA;
        let ex = 0, ey = 0;
        error = 0;
        for (let o = 0; o < AREA; o++) { const e = seen[o]! - m - tone[o]!; ex += e * gradX[o]!; ey += e * gradY[o]!; error += Math.abs(e); }
        const sx = (yy * ex - xy * ey) / det, sy = (xx * ey - xy * ex) / det;
        ux -= sx; uy -= sy;
        if (Math.abs(sx) + Math.abs(sy) < 0.008) break;
      }
      // Loncatan jauh dalam satu tingkat berarti salah sasaran.
      if (Math.abs(ux - ox) > RADIUS * 1.6 || Math.abs(uy - oy) > RADIUS * 1.6) { if (l) continue; continue points; }
      dx = ux / s; dy = uy / s;
    }
    let contrast = 0;
    for (let o = 0; o < AREA; o++) contrast += Math.abs(tone[o]!);
    if (error > Math.max(AREA * 2.5, 0.75 * contrast)) continue;
    const o = out.n++;
    out.x[o] = X; out.y[o] = Y; out.u[o] = X + dx; out.v[o] = Y + dy;
  }
  return out;
}
