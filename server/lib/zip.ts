/**
 * ZIP tanpa program tambahan, untuk paket proyek dan alat yang diunduh saat pemasangan. Yang ditulis di sini isinya tidak dikompres (video tidak bisa mengecil lagi), file besar dialirkan tanpa ditampung di memori,
 * dan berkas di atas 4 GB memakai ZIP64. Hasilnya bisa dibuka Windows Explorer.
 */
import { createWriteStream } from 'node:fs';
import { mkdir, open, type FileHandle } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { crc32, createInflateRaw } from 'node:zlib';
import { UserError } from './errors.ts';

const MAX = 0xffffffff, CHUNK = 1 << 20;
interface Done { name: Buffer; crc: number; size: number; at: number }
const big = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
/** Tanggal tetap: isi paket tidak bergantung pada jam pembuatannya. */
const DATE = [0, 0, 0x21, 0x5c];

export class ZipWriter {
  private f: FileHandle;
  private at = 0;
  private list: Done[] = [];
  private constructor(f: FileHandle) { this.f = f; }
  static async create(path: string): Promise<ZipWriter> { return new ZipWriter(await open(path, 'w')); }
  private async put(b: Buffer): Promise<void> { await this.f.write(b, 0, b.length, this.at); this.at += b.length; }
  /** `source` = isi langsung, atau file yang disalin apa adanya. */
  async add(name: string, source: Buffer | { path: string }, o: { signal?: AbortSignal; onBytes?: (n: number) => void } = {}): Promise<void> {
    const entry: Done = { name: Buffer.from(name.replaceAll('\\', '/')), crc: 0, size: 0, at: this.at }, head = this.at;
    // Ukuran dan sidik jarinya diisi sesudah isinya selesai disalin, dengan tempat ZIP64 yang selalu disediakan.
    await this.put(this.local(entry));
    if (Buffer.isBuffer(source)) { entry.crc = crc32(source); entry.size = source.length; await this.put(source); }
    else {
      const from = await open(source.path, 'r'), buf = Buffer.allocUnsafe(CHUNK);
      try {
        for (;;) {
          o.signal?.throwIfAborted();
          const { bytesRead: n } = await from.read(buf, 0, CHUNK, null);
          if (!n) break;
          const part = buf.subarray(0, n);
          entry.crc = crc32(part, entry.crc);
          entry.size += n;
          await this.put(part);
          o.onBytes?.(n);
        }
      } finally { await from.close(); }
    }
    const b = this.local(entry);
    await this.f.write(b, 0, b.length, head);
    this.list.push(entry);
  }
  private local(e: Done): Buffer {
    const b = Buffer.alloc(30), extra = Buffer.concat([Buffer.from([1, 0, 16, 0]), big(e.size), big(e.size)]);
    b.writeUInt32LE(0x04034b50, 0); b.writeUInt16LE(45, 4); b.writeUInt16LE(0x800, 6); b.set(DATE, 10);
    b.writeUInt32LE(e.crc, 14); b.writeUInt32LE(MAX, 18); b.writeUInt32LE(MAX, 22); b.writeUInt16LE(e.name.length, 26); b.writeUInt16LE(extra.length, 28);
    return Buffer.concat([b, e.name, extra]);
  }
  async close(): Promise<void> {
    const start = this.at;
    for (const e of this.list) {
      const b = Buffer.alloc(46), extra = Buffer.concat([Buffer.from([1, 0, 24, 0]), big(e.size), big(e.size), big(e.at)]);
      b.writeUInt32LE(0x02014b50, 0); b.writeUInt16LE(45, 4); b.writeUInt16LE(45, 6); b.writeUInt16LE(0x800, 8); b.set(DATE, 12);
      b.writeUInt32LE(e.crc, 16); b.writeUInt32LE(MAX, 20); b.writeUInt32LE(MAX, 24); b.writeUInt16LE(e.name.length, 28); b.writeUInt16LE(extra.length, 30); b.writeUInt32LE(MAX, 42);
      await this.put(Buffer.concat([b, e.name, extra]));
    }
    const size = this.at - start, n = this.list.length, e64 = Buffer.alloc(56), loc = Buffer.alloc(20), end = Buffer.alloc(22);
    e64.writeUInt32LE(0x06064b50, 0); e64.set(big(44), 4); e64.writeUInt16LE(45, 12); e64.writeUInt16LE(45, 14); e64.set(big(n), 24); e64.set(big(n), 32); e64.set(big(size), 40); e64.set(big(start), 48);
    loc.writeUInt32LE(0x07064b50, 0); loc.set(big(this.at), 8); loc.writeUInt32LE(1, 16);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(MAX, 12); end.writeUInt32LE(MAX, 16);
    await this.put(Buffer.concat([e64, loc, end]));
    await this.f.close();
  }
  /** Tutup tanpa menyelesaikan, setelah gagal di tengah. */
  async abandon(): Promise<void> { await this.f.close().catch(() => {}); }
}

export interface Entry { name: string; size: number; packed: number; method: number; crc: number; at: number }
const broken = () => new UserError('File paket ini rusak atau tidak lengkap. Salin ulang filenya, lalu coba lagi.');
/** Membaca daftar isi dari belakang file, jadi paket puluhan GB pun terbuka seketika. Paket yang dibungkus ulang dengan kompresi biasa juga dikenali. */
export class ZipReader {
  readonly entries: Entry[];
  private f: FileHandle;
  private constructor(f: FileHandle, entries: Entry[]) { this.f = f; this.entries = entries; }
  static async open(path: string): Promise<ZipReader> {
    const f = await open(path, 'r');
    try {
      const { size } = await f.stat(), read = async (at: number, n: number) => { if (at < 0 || n < 0 || at + n > size) throw broken(); const b = Buffer.alloc(n); await f.read(b, 0, n, at); return b; };
      const tail = await read(Math.max(0, size - 65_557), Math.min(size, 65_557)), i = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
      if (i < 0) throw broken();
      let count = tail.readUInt16LE(i + 10), length = tail.readUInt32LE(i + 12), start = tail.readUInt32LE(i + 16);
      if (count === 0xffff || length === MAX || start === MAX) {
        const l = i - 20;
        if (l < 0 || tail.readUInt32LE(l) !== 0x07064b50) throw broken();
        const e = await read(Number(tail.readBigUInt64LE(l + 8)), 56);
        if (e.readUInt32LE(0) !== 0x06064b50) throw broken();
        count = Number(e.readBigUInt64LE(32)); length = Number(e.readBigUInt64LE(40)); start = Number(e.readBigUInt64LE(48));
      }
      if (length > 64e6 || count > 1e5) throw broken();
      const dir = await read(start, length), entries: Entry[] = [];
      for (let p = 0, n = 0; n < count; n++) {
        if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) throw broken();
        const nl = dir.readUInt16LE(p + 28), xl = dir.readUInt16LE(p + 30), cl = dir.readUInt16LE(p + 32), e: Entry = { method: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16), packed: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), at: dir.readUInt32LE(p + 42), name: dir.toString('utf8', p + 46, p + 46 + nl) };
        for (let x = p + 46 + nl, stop = x + xl; x + 4 <= stop;) {
          const id = dir.readUInt16LE(x), len = dir.readUInt16LE(x + 2);
          if (id === 1) { let q = x + 4; const next = () => { const v = Number(dir.readBigUInt64LE(q)); q += 8; return v; }; if (e.size === MAX) e.size = next(); if (e.packed === MAX) e.packed = next(); if (e.at === MAX) e.at = next(); }
          x += 4 + len;
        }
        entries.push(e);
        p += 46 + nl + xl + cl;
      }
      return new ZipReader(f, entries);
    } catch (e) { await f.close(); throw e instanceof RangeError ? broken() : e; }
  }
  private async source(e: Entry): Promise<NodeJS.ReadableStream> {
    const b = Buffer.alloc(30);
    await this.f.read(b, 0, 30, e.at);
    if (b.readUInt32LE(0) !== 0x04034b50 || (e.method !== 0 && e.method !== 8)) throw broken();
    const start = e.at + 30 + b.readUInt16LE(26) + b.readUInt16LE(28);
    return this.f.createReadStream({ start, end: start + Math.max(0, e.packed - 1), autoClose: false, highWaterMark: CHUNK });
  }
  /** Salin isinya ke file, sambil memastikan isinya utuh. */
  async extract(e: Entry, to: string, o: { signal?: AbortSignal; onBytes?: (n: number) => void } = {}): Promise<void> {
    let crc = 0, size = 0;
    const check = new Transform({ transform(c: Buffer, _enc, next) { crc = crc32(c, crc); size += c.length; o.onBytes?.(c.length); next(size > e.size ? broken() : null, c); } });
    const steps = [...(e.packed ? [await this.source(e)] : [(await import('node:stream')).Readable.from([])]), ...(e.method === 8 ? [createInflateRaw()] : []), check, createWriteStream(to)];
    await pipeline(steps as never, { signal: o.signal });
    if (crc !== e.crc || size !== e.size) throw broken();
  }
  async read(e: Entry, limit = 64e6): Promise<Buffer> {
    if (e.size > limit) throw broken();
    if (!e.packed) return Buffer.alloc(0);
    const chunks: Buffer[] = [], raw = await this.source(e);
    let n = 0;
    for await (const c of e.method === 8 ? raw.pipe(createInflateRaw()) : raw) { n += c.length; if (n > limit) throw broken(); chunks.push(c as Buffer); }
    return Buffer.concat(chunks);
  }
  async close(): Promise<void> { await this.f.close(); }
}

/** `pick` memberi nama tujuan (relatif terhadap `to`) untuk tiap isi arsip, atau null untuk melewatinya. */
export async function unzip(file: string, to: string, pick: (name: string) => string | null, o: { signal?: AbortSignal; onBytes?: (n: number) => void } = {}): Promise<string[]> {
  const out: string[] = [], root = resolve(to);
  let zip: ZipReader | null = null;
  try {
    zip = await ZipReader.open(file);
    for (const e of zip.entries) {
      const name = e.name.endsWith('/') ? null : pick(e.name);
      if (!name) continue;
      const target = resolve(root, name);
      if (!target.startsWith(root + sep)) throw new Error(`arsip berisi alamat yang mencurigakan: ${e.name}`);
      await mkdir(dirname(target), { recursive: true });
      await zip.extract(e, target, o);
      out.push(name);
    }
    return out;
  } catch (e) { throw e instanceof UserError ? new Error(`${basename(file)} rusak atau tidak lengkap`) : e; } finally { await zip?.close(); }
}
