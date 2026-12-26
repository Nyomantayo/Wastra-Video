/** Mengunduh satu file besar: bisa dilanjutkan setelah terputus, dan isinya dicocokkan dengan sidik jari yang sudah dikunci di kode. */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, rename, unlink } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface Remote { url: string; size: number; sha256: string }
export async function sha256(file: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(file, { highWaterMark: 1 << 20 }), h);
  return h.digest('hex');
}
export const intact = async (file: string, r: Remote) => existsSync(file) && statSync(file).size === r.size && (await sha256(file)) === r.sha256;
const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

/** Satu percobaan. Yang sudah terunduh (`.part`) diteruskan bila servernya mengizinkan. */
async function attempt(r: Remote, part: string, onBytes: (done: number) => void, signal?: AbortSignal): Promise<void> {
  let have = existsSync(part) ? statSync(part).size : 0;
  if (have > r.size) { await unlink(part); have = 0; }
  if (have === r.size) return;
  // Jaringan yang diam saja (sinyal hilang) tidak pernah memberi galat, jadi dihentikan sendiri setelah 45 detik tanpa data.
  const stalled = new AbortController();
  let timer = setTimeout(() => stalled.abort(), 45_000);
  try {
    const res = await fetch(r.url, { headers: { 'user-agent': 'wastra-video', 'accept-encoding': 'identity', ...(have ? { range: `bytes=${have}-` } : {}) }, signal: AbortSignal.any([stalled.signal, ...(signal ? [signal] : [])]) });
    if (!res.ok || !res.body) throw Object.assign(new Error(`Alamat unduhan menjawab ${res.status}`), { fatal: res.status === 404 || res.status === 403 });
    if (res.status !== 206) have = 0; // servernya mengirim dari awal lagi
    const declared = Number(res.headers.get('content-length') ?? 0) + have;
    if (declared > have && declared !== r.size) throw Object.assign(new Error(`Ukuran file di server ${mb(declared)}, seharusnya ${mb(r.size)}`), { fatal: true });
    onBytes(have);
    await pipeline(Readable.fromWeb(res.body as never), async function* (chunks: AsyncIterable<Buffer>) {
      for await (const c of chunks) { have += c.length; clearTimeout(timer); timer = setTimeout(() => stalled.abort(), 45_000); onBytes(have); yield c; }
    }, createWriteStream(part, { flags: have ? 'a' : 'w' }), { signal });
  } finally { clearTimeout(timer); }
}

/**
 * Unduh sampai utuh. Saat dibatalkan atau koneksi mati, potongannya disimpan sebagai `.part` dan diteruskan pada kesempatan berikutnya.
 * File lama yang isinya tidak cocok dipindah ke samping, tidak dihapus.
 */
export async function download(r: Remote, file: string, o: { onBytes?: (done: number) => void; signal?: AbortSignal; retries?: number } = {}): Promise<'ada' | 'baru'> {
  const name = basename(file), part = `${file}.part`, onBytes = o.onBytes ?? (() => {});
  if (existsSync(file)) {
    if (await intact(file, r)) { onBytes(r.size); return 'ada'; }
    await rename(file, `${file}.rusak-${Date.now()}`);
  }
  await mkdir(dirname(file), { recursive: true });
  for (let n = 0; ; n++) {
    try {
      const before = existsSync(part) ? statSync(part).size : 0;
      await attempt(r, part, onBytes, o.signal);
      if (await intact(part, r)) break;
      await unlink(part);
      if (before === 0) throw Object.assign(new Error('Isi unduhan tidak sama dengan yang seharusnya'), { fatal: n > 0 });
    } catch (e) {
      if (o.signal?.aborted) throw new Error('Dibatalkan');
      if ((e as { fatal?: boolean }).fatal || n >= (o.retries ?? 4)) throw new Error(`${name} gagal diunduh (${(e as Error).message}). Periksa koneksi internet, lalu coba lagi. Yang sudah terunduh tidak diulang.`);
      await new Promise((res) => setTimeout(res, 1500 * (n + 1)));
    }
  }
  await rename(part, file);
  return 'baru';
}
