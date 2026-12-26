/**
 * Kode QR (ISO/IEC 18004) dibuat dan dibaca sendiri di komputer ini; isinya tidak pernah dikirim ke mana pun.
 * Tingkat koreksi galatnya paling rendah M (15%) dan dinaikkan selama ukurannya tidak bertambah, karena video dimampatkan dan layar difoto miring.
 */
export type QrLevel = 'L' | 'M' | 'Q' | 'H';
export interface Qr { size: number; version: number; level: QrLevel; mask: number; /** true = gelap; baris demi baris */ dark: Uint8Array }

const LEVELS: QrLevel[] = ['L', 'M', 'Q', 'H'], CODE: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };
/** Tabel 9 standar: byte koreksi tiap blok dan jumlah blok, untuk versi 1 sampai 40. */
const EC: Record<QrLevel, number[]> = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const BLOCKS: Record<QrLevel, number[]> = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
/** Seluruh byte sebuah versi: modul yang tersisa sesudah pola tetapnya, dibagi delapan. */
function totalBytes(v: number): number { let n = (16 * v + 128) * v + 64; if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v > 6) n -= 36; } return n >> 3; }
const dataBytes = (v: number, l: QrLevel) => totalBytes(v) - EC[l][v - 1]! * BLOCKS[l][v - 1]!;

// ---------- hitungan GF(256) untuk Reed-Solomon ----------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0), inv = (a: number) => EXP[255 - LOG[a]!]!;
function correction(data: readonly number[], n: number): number[] {
  let g = [1];
  for (let i = 0; i < n; i++) { const next = [...g, 0]; g.forEach((c, k) => { next[k + 1]! ^= mul(c, EXP[i]!); }); g = next; }
  const rest = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]!; if (f) for (let k = 0; k < g.length; k++) rest[i + k]! ^= mul(g[k]!, f); }
  return rest.slice(data.length);
}
/** Betulkan satu blok di tempat; hasilnya jumlah byte yang rusak, atau -1 bila kerusakannya terlalu banyak. */
function repair(block: number[], n: number): number {
  const syn = Array.from({ length: n }, (_, i) => block.reduce((s, b) => mul(s, EXP[i]!) ^ b, 0));
  if (syn.every((s) => !s)) return 0;
  // Berlekamp-Massey: polinom letak kesalahan, pangkat naik.
  let loc = [1], prev = [1], size = 0, gap = 1, last = 1;
  for (let i = 0; i < n; i++) {
    let d = syn[i]!;
    for (let k = 1; k <= size; k++) d ^= mul(loc[k] ?? 0, syn[i - k]!);
    if (!d) { gap++; continue; }
    const f = mul(d, inv(last)), next = [...loc];
    prev.forEach((c, k) => { next[k + gap] = (next[k + gap] ?? 0) ^ mul(c, f); });
    if (2 * size <= i) { size = i + 1 - size; prev = loc; last = d; gap = 1; } else gap++;
    loc = Array.from(next, (x) => x ?? 0);
  }
  if (size > n / 2) return -1;
  const omega = syn.map((_, i) => { let s = 0; for (let k = 0; k <= i; k++) s ^= mul(loc[k] ?? 0, syn[i - k]!); return s; });
  let found = 0;
  for (let at = 0; at < block.length; at++) {
    const p = block.length - 1 - at, x = EXP[(255 - (p % 255)) % 255]!, value = (c: number[]) => c.reduceRight((s, v) => mul(s, x) ^ v, 0);
    if (value(loc)) continue;
    const slope = loc.reduce((s, c, k) => (k % 2 ? s ^ mul(c, x === 1 || k === 1 ? 1 : EXP[(LOG[x]! * (k - 1)) % 255]!) : s), 0);
    if (!slope) return -1;
    block[at]! ^= mul(mul(value(omega), inv(slope)), EXP[p % 255]!);
    found++;
  }
  return found === size && Array.from({ length: n }, (_, i) => block.reduce((s, b) => mul(s, EXP[i]!) ^ b, 0)).every((s) => !s) ? found : -1;
}

// ---------- susunan modul ----------
const alignment = (v: number): number[] => { if (v === 1) return []; const n = Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, out = [6]; for (let p = v * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p); return out; };
const formatBits = (l: QrLevel, mask: number) => { const d = (CODE[l] << 3) | mask; let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); return ((d << 10) | r) ^ 0x5412; };
/** Letak 15 bit keterangan format, dua salinan. */
const formatSpots = (size: number): [number, number][][] => [
  Array.from({ length: 15 }, (_, i) => (i < 6 ? [8, i] : i < 8 ? [8, i + 1] : i === 8 ? [7, 8] : [14 - i, 8]) as [number, number]),
  Array.from({ length: 15 }, (_, i) => (i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i]) as [number, number]),
];
/** Pola tetap: kotak pencari, garis penghitung, penyelaras, dan nomor versi. 2 = bukan pola tetap. */
function frame(v: number): Uint8Array {
  const size = v * 4 + 17, m = new Uint8Array(size * size).fill(2), set = (x: number, y: number, on: boolean) => { if (x >= 0 && y >= 0 && x < size && y < size) m[y * size + x] = on ? 1 : 0; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const pos = alignment(v), n = pos.length;
  pos.forEach((x, i) => pos.forEach((y, k) => { if ((i === 0 && (k === 0 || k === n - 1)) || (i === n - 1 && k === 0)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  for (const spots of formatSpots(size)) for (const [x, y] of spots) set(x, y, false);
  set(8, size - 8, true);
  if (v > 6) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const bits = (v << 12) | r; for (let i = 0; i < 18; i++) { const on = ((bits >>> i) & 1) === 1, a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, on); set(b, a, on); } }
  return m;
}
/** Urutan modul data: zigzag dua kolom dari kanan bawah, melompati garis penghitung tegak. */
function* path(fixed: Uint8Array, size: number): Generator<number> {
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) { if (right === 6) right = 5; for (let i = 0; i < size; i++) { const y = up ? size - 1 - i : i; for (const x of [right, right - 1]) if (fixed[y * size + x] === 2) yield y * size + x; } }
}
const MASKS: ((x: number, y: number) => boolean)[] = [(x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
/** Nilai keburukan pola menurut standar: deret panjang, kotak 2x2, mirip kotak pencari, dan perbandingan gelap terang. */
function penalty(m: Uint8Array, size: number): number {
  let p = 0, dark = 0;
  const at = (x: number, y: number) => m[y * size + x]!;
  for (const get of [at, (x: number, y: number) => at(y, x)]) for (let y = 0; y < size; y++) {
    let run = 1, row = String(get(0, y));
    for (let x = 1; x < size; x++) { const v = get(x, y); row += v; if (v === get(x - 1, y)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; }
    for (const like of ['10111010000', '00001011101']) for (let i = row.indexOf(like); i >= 0; i = row.indexOf(like, i + 1)) p += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { dark += at(x, y); if (x + 1 < size && y + 1 < size && at(x, y) === at(x + 1, y) && at(x, y) === at(x, y + 1) && at(x, y) === at(x + 1, y + 1)) p += 3; }
  return p + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
}

// ---------- isi ----------
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
type Mode = 'angka' | 'huruf' | 'byte';
const MODE: Record<Mode, { bits: number; count: [number, number, number] }> = { angka: { bits: 1, count: [10, 12, 14] }, huruf: { bits: 2, count: [9, 11, 13] }, byte: { bits: 4, count: [8, 16, 16] } };
const countBits = (m: Mode, v: number) => MODE[m].count[v < 10 ? 0 : v < 27 ? 1 : 2]!;
export class QrError extends Error {}

const made = new Map<string, Qr>();
/** Kode QR untuk sebuah teks. Teks yang sama tidak dihitung ulang. */
export function qrOf(text: string): Qr {
  const had = made.get(text);
  if (had) return had;
  const qr = encode(text);
  made.set(text, qr);
  if (made.size > 40) made.delete(made.keys().next().value!);
  return qr;
}
function encode(text: string): Qr {
  if (!text) throw new QrError('Isi kode QR masih kosong');
  const mode: Mode = /^\d+$/.test(text) ? 'angka' : [...text].every((c) => ALNUM.includes(c)) ? 'huruf' : 'byte', bytes = new TextEncoder().encode(text), bits: number[] = [], push = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  const body = mode === 'angka' ? Math.floor(text.length / 3) * 10 + [0, 4, 7][text.length % 3]! : mode === 'huruf' ? Math.floor(text.length / 2) * 11 + (text.length % 2) * 6 : bytes.length * 8;
  const fits = (v: number, l: QrLevel) => 4 + countBits(mode, v) + body <= dataBytes(v, l) * 8;
  let version = 1;
  while (version <= 40 && !fits(version, 'M')) version++;
  if (version > 40) throw new QrError('Isinya terlalu panjang untuk kode QR');
  const level = LEVELS.findLast((l) => fits(version, l))!, room = dataBytes(version, level);
  push(MODE[mode].bits, 4); push(mode === 'byte' ? bytes.length : text.length, countBits(mode, version));
  if (mode === 'angka') for (let i = 0; i < text.length; i += 3) { const d = text.slice(i, i + 3); push(Number(d), d.length * 3 + 1); }
  else if (mode === 'huruf') for (let i = 0; i < text.length; i += 2) { const a = ALNUM.indexOf(text[i]!); if (i + 1 < text.length) push(a * 45 + ALNUM.indexOf(text[i + 1]!), 11); else push(a, 6); }
  else for (const b of bytes) push(b, 8);
  push(0, Math.min(4, room * 8 - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room * 8; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = Array.from({ length: room }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((s, b) => (s << 1) | b, 0));

  const n = BLOCKS[level][version - 1]!, ec = EC[level][version - 1]!, short = Math.floor(totalBytes(version) / n) - ec, longer = totalBytes(version) % n, blocks: { data: number[]; ec: number[] }[] = [];
  for (let i = 0, at = 0; i < n; i++) { const len = short + (i >= n - longer ? 1 : 0), d = data.slice(at, at + len); blocks.push({ data: d, ec: correction(d, ec) }); at += len; }
  const all: number[] = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.data.length) all.push(b.data[i]!);
  for (let i = 0; i < ec; i++) for (const b of blocks) all.push(b.ec[i]!);

  const size = version * 4 + 17, fixed = frame(version), order = [...path(fixed, size)];
  let best: Uint8Array = fixed, mask = 0, least = Infinity;
  MASKS.forEach((flip, k) => {
    const m = fixed.slice(), info = formatBits(level, k);
    order.forEach((at, i) => { m[at] = (((all[i >> 3] ?? 0) >>> (7 - (i & 7))) & 1) ^ (flip(at % size, Math.floor(at / size)) ? 1 : 0); });
    for (const spots of formatSpots(size)) spots.forEach(([x, y], i) => { m[y * size + x] = (info >>> i) & 1; });
    m[(size - 8) * size + 8] = 1;
    const p = penalty(m, size);
    if (p < least) { least = p; best = m; mask = k; }
  });
  return { size, version, level, mask, dark: best };
}

export interface QrRead { text: string; level: QrLevel; /** byte yang rusak dan dibetulkan, terhadap yang bisa dibetulkan */ fixed: number; room: number }
/** Membaca kembali kode dari modulnya (1 = gelap), termasuk membetulkan yang rusak; null = tidak terbaca. */
export function readQr(dark: ArrayLike<number>, size: number): QrRead | null {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) return null;
  let level: QrLevel = 'M', mask = 0, near = 99;
  for (const spots of formatSpots(size)) { const seen = spots.reduce((s, [x, y], i) => s | ((dark[y * size + x] ? 1 : 0) << i), 0); for (const l of LEVELS) for (let k = 0; k < 8; k++) { let d = 0; for (let v = seen ^ formatBits(l, k); v; v &= v - 1) d++; if (d < near) { near = d; level = l; mask = k; } } }
  if (near > 3) return null;
  const fixed = frame(version), all: number[] = [];
  let i = 0;
  for (const at of path(fixed, size)) { const b = (dark[at] ? 1 : 0) ^ (MASKS[mask]!(at % size, Math.floor(at / size)) ? 1 : 0); if (!(i & 7)) all.push(0); all[i >> 3] = (all[i >> 3]! << 1) | b; i++; }
  const n = BLOCKS[level][version - 1]!, ec = EC[level][version - 1]!, total = totalBytes(version), short = Math.floor(total / n) - ec, longer = total % n, blocks = Array.from({ length: n }, () => [] as number[]);
  let at = 0;
  for (let k = 0; k <= short; k++) for (let b = 0; b < n; b++) if (k < short || b >= n - longer) blocks[b]!.push(all[at++]!);
  for (let k = 0; k < ec; k++) for (let b = 0; b < n; b++) blocks[b]!.push(all[at++]!);
  let wrong = 0;
  const data: number[] = [];
  for (const b of blocks) { const w = repair(b, ec); if (w < 0) return null; wrong += w; data.push(...b.slice(0, b.length - ec)); }
  let p = 0;
  const take = (k: number) => { let v = 0; for (; k > 0; k--, p++) v = (v << 1) | (((data[p >> 3] ?? 0) >>> (7 - (p & 7))) & 1); return v; }, out: number[] = [];
  while (p + 4 <= data.length * 8) {
    const kind = take(4), mode = (Object.keys(MODE) as Mode[]).find((k) => MODE[k].bits === kind);
    if (!kind) break;
    if (!mode) return null;
    let len = take(countBits(mode, version));
    const put = (s: string) => { for (const c of s) out.push(c.charCodeAt(0)); };
    if (mode === 'byte') while (len-- > 0) out.push(take(8));
    else if (mode === 'angka') for (; len > 0; len -= 3) { const k = Math.min(3, len); put(String(take(k * 3 + 1)).padStart(k, '0')); }
    else for (; len > 0; len -= 2) { if (len > 1) { const v = take(11); put((ALNUM[Math.floor(v / 45)] ?? '') + (ALNUM[v % 45] ?? '')); } else put(ALNUM[take(6)] ?? ''); }
  }
  return { text: new TextDecoder().decode(Uint8Array.from(out)), level, fixed: wrong, room: n * Math.floor(ec / 2) };
}

// ---------- isi siap pakai ----------
export type QrKind = 'link' | 'wa' | 'wifi' | 'lokasi' | 'telepon' | 'teks';
export const QR_KINDS: Record<QrKind, string> = { link: 'Tautan', wa: 'WhatsApp', wifi: 'Wifi', lokasi: 'Lokasi', telepon: 'Telepon', teks: 'Teks' };
export interface QrFields { kind: QrKind; /** tautan, nomor, nama wifi, tempat atau koordinat, atau teks bebas */ main: string; /** pesan WhatsApp atau sandi wifi */ extra: string }
/** Nomor lokal menjadi nomor internasional: 0812... menjadi 62812... */
export const phoneOf = (s: string) => { const d = s.replace(/[^\d+]/g, ''); return d.startsWith('+') ? d.slice(1).replace(/\D/g, '') : d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? `62${d.slice(1)}` : /^8\d{7,11}$/.test(d) ? `62${d}` : d; };
const hide = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
/** Teks yang dimasukkan ke kode QR; kosong bila isiannya belum lengkap. */
export function qrText({ kind, main, extra }: QrFields): string {
  const m = main.trim();
  if (!m) return '';
  if (kind === 'link') return /^[a-z][a-z\d+.-]*:/i.test(m) ? m : `https://${m}`;
  if (kind === 'wa') { const n = phoneOf(m); return n.length < 8 ? '' : `https://wa.me/${n}${extra.trim() ? `?text=${encodeURIComponent(extra.trim())}` : ''}`; }
  if (kind === 'telepon') { const n = phoneOf(m); return n.length < 3 ? '' : `tel:+${n}`; }
  if (kind === 'wifi') return `WIFI:T:${extra ? 'WPA' : 'nopass'};S:${hide(main)};${extra ? `P:${hide(extra)};` : ''};`;
  if (kind === 'lokasi') return /^https?:/i.test(m) ? m : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.replace(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/, '$1,$2'))}`;
  return main;
}
/** Kebalikan qrText, supaya isiannya bisa diperbaiki lagi nanti. */
export function qrFields(text: string): QrFields {
  const un = (s: string) => decodeURIComponent(s.replace(/\+/g, ' ')), safe = (f: () => QrFields): QrFields => { try { return f(); } catch { return { kind: 'link', main: text, extra: '' }; } };
  const wa = /^https:\/\/wa\.me\/(\d+)(?:\?text=(.*))?$/.exec(text), map = /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=(.*)$/.exec(text);
  if (wa) return safe(() => ({ kind: 'wa', main: `+${wa[1]}`, extra: un(wa[2] ?? '') }));
  if (map) return safe(() => ({ kind: 'lokasi', main: un(map[1]!), extra: '' }));
  if (text.startsWith('tel:')) return { kind: 'telepon', main: text.slice(4), extra: '' };
  if (text.startsWith('WIFI:')) { const part = (k: string) => (new RegExp(`(?:^WIFI:|;)${k}:((?:\\\\.|[^\\\\;])*)`).exec(text)?.[1] ?? '').replace(/\\(.)/g, '$1'); return { kind: 'wifi', main: part('S'), extra: part('P') }; }
  return { kind: !text || /^https?:/i.test(text) ? 'link' : 'teks', main: text, extra: '' };
}

/** Pinggiran kosong di sekeliling kode, dalam modul; tanpa ini banyak aplikasi pembaca tidak menemukannya. */
export const QR_QUIET = 4;
const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Hal yang membuat kode sulit dipindai penonton. `width` = pecahan sisi terpendek layar. */
export function qrWarnings(o: { code: string; width: number; height: number; duration: number; fill: string | null; motifColor: string; opacity: number }): string[] {
  if (!o.code) return ['Kode ini masih kosong. Isi dulu tautan atau nomornya.'];
  let qr: Qr;
  try { qr = qrOf(o.code); } catch (e) { return [(e as Error).message]; }
  const out: string[] = [], ink = light(o.fill ?? '#000000'), paper = light(o.motifColor), least = (QR_MIN * (qr.size + QR_QUIET * 2)) / 1080;
  if (Math.min(o.width, o.height) < least - 1e-6) out.push(`Terlalu kecil untuk dipindai dari layar. Perbesar sampai ${Math.ceil(least * 100)}, atau pendekkan isinya supaya kotaknya lebih besar.`);
  if (ink > paper) out.push('Warna kode harus lebih gelap daripada dasarnya. Banyak aplikasi tidak bisa membaca kode yang terbalik.');
  else if ((paper + 0.05) / (ink + 0.05) < 4) out.push('Warna kode dan dasarnya terlalu mirip. Pakai warna gelap di atas dasar yang terang.');
  if (o.opacity < 0.85) out.push('Kode ini tembus pandang, jadi gambar di belakangnya mengganggu pemindaian.');
  if (o.duration < 5) out.push('Tampilkan minimal 5 detik. Penonton perlu waktu mengambil ponsel dan membuka kamera.');
  return out;
}
/** Lebar terkecil satu kotak kode, piksel pada video 1080p. Diuji pada video 480p yang dimampatkan keras (docs/API.md). */
export const QR_MIN = 6;
