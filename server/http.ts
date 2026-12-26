/** Alat bantu HTTP dan daftar rute. */
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, extname } from 'node:path';
import { UserError } from './lib/errors.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.map': 'application/json', '.webp': 'image/webp', '.gif': 'image/gif',
};

// ---------- alat bantu HTTP ----------
export function json(res: ServerResponse, data: unknown, status = 200): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
/** Seluruh isi kiriman, paling banyak `limit` byte. */
export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new UserError(`File terlalu besar (maksimum ${Math.round(limit / 1e6)} MB)`, 413); chunks.push(c); }
  return Buffer.concat(chunks);
}
export async function body(req: IncomingMessage): Promise<any> {
  const data = await readBody(req, 8e6);
  if (!data.length) return {};
  try { return JSON.parse(data.toString('utf8')); } catch { throw new UserError('Body bukan JSON yang valid'); }
}
export function sendFile(req: IncomingMessage, res: ServerResponse, file: string, o: { cache?: string; download?: boolean } = {}): void {
  if (!existsSync(file) || !statSync(file).isFile()) throw new UserError('File tidak ditemukan', 404);
  const { size, mtimeMs } = statSync(file), etag = `"${size}-${Math.round(mtimeMs)}"`;
  const head: Record<string, string | number> = { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': o.cache ?? 'no-cache', etag };
  if (o.download) head['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(basename(file))}`;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (!m && req.headers['if-none-match'] === etag) { res.writeHead(304, head).end(); return; }
  let start = 0, end = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); } else start = Math.max(0, size - Number(m[2]));
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return; }
    head['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  head['content-length'] = end - start + 1;
  res.writeHead(m ? 206 : 200, head);
  if (req.method === 'HEAD') { res.end(); return; }
  const s = createReadStream(file, { start, end });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}
export const jpeg = (res: ServerResponse, b: Buffer) => { res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': b.length, 'cache-control': 'no-store' }); res.end(b); };
export const oneOf = <T extends string>(v: unknown, list: readonly T[], name: string, dflt?: T): T => {
  if ((v === undefined || v === null || v === '') && dflt) return dflt;
  if (!list.includes(v as T)) throw new UserError(`${name} harus salah satu dari: ${list.join(', ')}`);
  return v as T;
};
export const num = (q: URLSearchParams, k: string, d: number, lo: number, hi: number) => {
  const v = q.has(k) ? Number(q.get(k)) : d;
  if (!Number.isFinite(v)) throw new UserError(`Parameter ${k} harus angka`);
  return Math.max(lo, Math.min(hi, v));
};

// ---------- rute ----------
export type Handler = (c: { req: IncomingMessage; res: ServerResponse; p: string[]; q: URLSearchParams }) => unknown;
export const routes: [string, RegExp, Handler][] = [];
/** Daftarkan rute; `:nama` cocok dengan satu bagian alamat. Fitur di server/features/ memakainya langsung. */
export const on = (method: string, path: string, h: Handler) => routes.push([method, new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), h]);
