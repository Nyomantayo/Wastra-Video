/** Membuka arsip ZIP tanpa program tambahan. Dibaca bertahap dari disk, jadi arsip ratusan MB tidak memenuhi memori. */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';

interface Entry { name: string; method: number; crc: number; packed: number; size: number; at: number }
async function entries(file: string): Promise<Entry[]> {
  const h = await open(file);
  try {
    const { size } = await h.stat(), tail = Buffer.alloc(Math.min(size, 65_557));
    await h.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) throw new Error('bukan arsip ZIP yang utuh');
    const count = tail.readUInt16LE(end + 10), dir = Buffer.alloc(tail.readUInt32LE(end + 12)), at = tail.readUInt32LE(end + 16), out: Entry[] = [];
    if (count === 0xffff || at === 0xffffffff) throw new Error('arsip ZIP64 belum didukung');
    await h.read(dir, 0, dir.length, at);
    for (let p = 0, i = 0; i < count; i++) {
      const n = dir.readUInt16LE(p + 28), local = Buffer.alloc(30), pos = dir.readUInt32LE(p + 42);
      await h.read(local, 0, 30, pos);
      out.push({ name: dir.toString('utf8', p + 46, p + 46 + n), method: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16), packed: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), at: pos + 30 + local.readUInt16LE(26) + local.readUInt16LE(28) });
      p += 46 + n + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    return out;
  } finally { await h.close(); }
}

/** `pick` memberi nama tujuan (relatif terhadap `to`) untuk tiap isi arsip, atau null untuk melewatinya. */
export async function unzip(file: string, to: string, pick: (name: string) => string | null, o: { signal?: AbortSignal; onBytes?: (n: number) => void } = {}): Promise<string[]> {
  const out: string[] = [], root = resolve(to);
  for (const e of await entries(file)) {
    const name = e.name.endsWith('/') ? null : pick(e.name);
    if (!name) continue;
    const target = resolve(root, name);
    if (!target.startsWith(root + sep)) throw new Error(`arsip berisi alamat yang mencurigakan: ${e.name}`);
    if (e.method !== 0 && e.method !== 8) throw new Error(`cara pemampatan ${e.name} belum didukung`);
    await mkdir(dirname(target), { recursive: true });
    let crc = 0, size = 0;
    const check = async function* (chunks: AsyncIterable<Buffer>) { for await (const c of chunks) { crc = crc32(c, crc); size += c.length; o.onBytes?.(c.length); yield c; } };
    if (!e.size) await pipeline([Buffer.alloc(0)], createWriteStream(target));
    else {
      const source = createReadStream(file, { start: e.at, end: e.at + e.packed - 1, highWaterMark: 1 << 20 }), sink = createWriteStream(target);
      if (e.method === 8) await pipeline(source, createInflateRaw(), check, sink, { signal: o.signal }); else await pipeline(source, check, sink, { signal: o.signal });
    }
    if (crc !== e.crc || size !== e.size) throw new Error(`${e.name} di dalam arsip rusak`);
    out.push(name);
  }
  return out;
}
