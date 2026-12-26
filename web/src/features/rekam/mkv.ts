/**
 * Penulis Matroska kecil: satu trek per berkas, ditulis sepotong demi sepotong. Tiap gugus lengkap dengan ukurannya,
 * jadi rekaman yang terputus di tengah jalan tetap bisa dibuka sampai gugus terakhir yang tersimpan.
 */
export interface VideoTrack { kind: 'video'; codec: string; width: number; height: number; fps: number; config?: Uint8Array; color?: { matrix?: string | null; transfer?: string | null; primaries?: string | null; fullRange?: boolean | null } }
export interface AudioTrack { kind: 'audio'; rate: number; channels: number }
/** t dalam detik */
export interface Block { t: number; key: boolean; data: Uint8Array }

/** Satuan waktu di dalam berkas: 0,1 ms, cukup halus untuk 60 fps. */
const TICK = 1e-4;
const text = new TextEncoder();

function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
function uint(v: number): Uint8Array {
  const out: number[] = [];
  do { out.unshift(v % 256); v = Math.floor(v / 256); } while (v > 0);
  return new Uint8Array(out);
}
const float = (v: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return b; };
/** Panjang isi, selalu 8 byte supaya sederhana. */
function size(n: number): Uint8Array {
  const b = new Uint8Array(8), v = new DataView(b.buffer);
  v.setUint32(0, 0x01000000 + Math.floor(n / 2 ** 32));
  v.setUint32(4, n >>> 0);
  return b;
}
type Value = Uint8Array | string | number | Uint8Array[];
const el = (id: number, v: Value): Uint8Array => {
  const body = v instanceof Uint8Array ? v : typeof v === 'string' ? text.encode(v) : typeof v === 'number' ? uint(v) : join(v);
  return join([uint(id), size(body.length), body]);
};

/** Codec WebCodecs -> nama codec Matroska. */
export const codecId = (codec: string) => (/^avc[13]/.test(codec) ? 'V_MPEG4/ISO/AVC' : /^h(vc|ev)1/.test(codec) ? 'V_MPEGH/ISO/HEVC' : codec.startsWith('av01') ? 'V_AV1' : codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8');
const MATRIX: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };
const TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 };
const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };

export function header(t: VideoTrack | AudioTrack): Uint8Array {
  const c = t.kind === 'video' ? t.color : undefined;
  const entry = t.kind === 'video'
    ? [
        el(0x86, codecId(t.codec)), el(0x23e383, Math.round(1e9 / t.fps)), ...(t.config?.length ? [el(0x63a2, t.config)] : []),
        el(0xe0, [el(0xb0, t.width), el(0xba, t.height), ...(c ? [el(0x55b0, [
          ...(c.matrix && c.matrix in MATRIX ? [el(0x55b1, MATRIX[c.matrix]!)] : []), el(0x55b9, c.fullRange ? 2 : 1),
          ...(c.transfer && c.transfer in TRANSFER ? [el(0x55ba, TRANSFER[c.transfer]!)] : []), ...(c.primaries && c.primaries in PRIMARIES ? [el(0x55bb, PRIMARIES[c.primaries]!)] : []),
        ])] : [])]),
      ]
    : [el(0x86, 'A_PCM/INT/LIT'), el(0xe1, [el(0xb5, float(t.rate)), el(0x9f, t.channels), el(0x6264, 16)])];
  return join([
    el(0x1a45dfa3, [el(0x4286, 1), el(0x42f7, 1), el(0x42f2, 4), el(0x42f3, 8), el(0x4282, 'matroska'), el(0x4287, 4), el(0x4285, 2)]),
    // Panjang seluruh rekaman belum diketahui.
    uint(0x18538067), new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    el(0x1549a966, [el(0x2ad7b1, TICK * 1e9), el(0x4d80, 'Wastra Video'), el(0x5741, 'Wastra Video')]),
    el(0x1654ae6b, [el(0xae, [el(0xd7, 1), el(0x73c5, 1), el(0x83, t.kind === 'video' ? 1 : 2), el(0x9c, 0), ...entry])]),
  ]);
}

/** Satu gugus. Semua blok harus berada dalam 3 detik sejak blok pertama. */
export function cluster(blocks: readonly Block[]): Uint8Array {
  const base = Math.round(blocks[0]!.t / TICK);
  return el(0x1f43b675, [el(0xe7, base), ...blocks.map((b) => {
    const at = Math.round(b.t / TICK) - base;
    return join([uint(0xa3), size(b.data.length + 4), new Uint8Array([0x81, (at >> 8) & 255, at & 255, b.key ? 0x80 : 0]), b.data]);
  })]);
}
