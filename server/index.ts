/** Server lokal Wastra Video: REST + SSE + MCP + file statis UI. Hanya menerima koneksi dari komputer ini. */
import './lib/errorwatch.ts';
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { basename, extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { MOTION_FILE } from '../shared/camera.ts';
import type { OpInput } from '../shared/ops.ts';
import { LOGS, Optics, Range, Steady, type LogKind } from '../shared/project.ts';
import { fontFile } from './lib/fonts.ts';
import { library, importFile, refreshMotion, refreshTech, resumeImports, SUPPORTED } from './media.ts';
import { convertMedia, exportInfo, exportProject, FORMATS, freezeFrame, mediaFrame, projectFrame, savePhoto, type Format, type FrameView } from './render.ts';
import { body, jpeg, json, num, on, oneOf, routes, sendFile, type Handler } from './http.ts';
import { animSheet } from './lib/anim.ts';
import { UserError } from './lib/errors.ts';
import { publish, subscribe } from './lib/events.ts';
import { checkFfmpeg } from './lib/ffmpeg-check.ts';
import { gpu } from './lib/gpu.ts';
import { cancelJob, listJobs, working } from './lib/jobs.ts';
import { mediaFile } from './lib/mediadata.ts';
import { DIR, DISK_RESERVE, freeBytes, ROOT, VERSION, WORKSPACE, workspaceReady } from './lib/paths.ts';
import { countWrites, guardStorage } from './lib/storage.ts';
import * as store from './lib/store.ts';

const PORT = Number(process.env.PORT || 3600), HOST = '127.0.0.1', BASE = `http://${HOST}:${PORT}`;
/** Kode keluar yang dikenali scripts/start.ts untuk mencoba port berikutnya. */
const PORT_TAKEN = 98;
const evenNum = (v: number) => Math.round(v / 2) * 2;

async function saveUpload(req: IncomingMessage, name: string): Promise<string> {
  const clean = basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-120), ext = extname(clean).toLowerCase();
  if (!SUPPORTED.includes(ext)) throw new UserError(`Format ${ext || '(tanpa ekstensi)'} belum didukung. Yang bisa: ${SUPPORTED.join(' ')}`);
  const len = Number(req.headers['content-length'] ?? 0);
  if (freeBytes() - len < DISK_RESERVE) throw new UserError('Ruang disk tidak cukup untuk mengunggah file ini. Untuk file di komputer ini, buka lewat “Tambah media” agar tidak disalin, atau pindahkan tempat penyimpanan ke drive lain.', 507);
  let file = join(DIR.uploads, clean);
  for (let i = 2; existsSync(file); i++) file = join(DIR.uploads, `${clean.slice(0, -ext.length)} (${i})${ext}`);
  const part = `${file}.part`;
  try { await pipeline(req, createWriteStream(part)); } catch (e) {
    if (existsSync(part)) unlinkSync(part); // unggahan batal: sisa potongan buatan kita sendiri
    throw e;
  }
  renameSync(part, file);
  return file;
}

// ---------- rute ----------
/** Dijawab seketika; dipakai scripts/start.ts untuk mengenali editor yang sudah berjalan. */
on('GET', '/api/hello', () => ({ app: 'wastra-video', version: VERSION, pid: process.pid }));
on('GET', '/api/health', async () => ({
  ok: true, version: VERSION, gpu: await gpu(), ffmpeg: (await checkFfmpeg()).state, disk: { freeBytes: workspaceReady() ? freeBytes() : 0 },
  cacheBytes: !workspaceReady() ? 0 : readdirSync(DIR.render).reduce((s, f) => s + (statSync(join(DIR.render, f), { throwIfNoEntry: false })?.size ?? 0), 0), mcpUrl: `${BASE}/mcp`,
}));
on('GET', '/api/events', ({ res }) => subscribe(res));
/** Hanya menghapus potongan render sementara buatan aplikasi, dan hanya bila pengguna menekan tombolnya. */
on('POST', '/api/cache/clear', () => {
  if (working()) throw new UserError('Tunggu ekspor selesai dulu', 409);
  let freed = 0;
  for (const f of readdirSync(DIR.render)) if (/^[0-9a-f]{24}\.mp4(\.part\.mp4)?$/.test(f)) { const x = join(DIR.render, f); freed += statSync(x).size; unlinkSync(x); }
  return { freed };
});

on('GET', '/api/library', () => library());
on('GET', '/api/media', () => store.listMedia());
on('POST', '/api/media/import', async ({ req }) => {
  const { path } = await body(req);
  if (typeof path !== 'string' || !path) throw new UserError('path wajib diisi');
  return importFile(resolve(path));
});
/** Siapkan ulang proxy & kalibrasi dari file asli. */
on('POST', '/api/media/:id/rebuild', ({ p }) => {
  const m = store.getMedia(p[0]!);
  if (m.status === 'processing') throw new UserError('Media ini masih diproses', 409);
  if (working()) throw new UserError('Tunggu ekspor/konversi selesai dulu', 409);
  return importFile(m.path, { name: m.name, transcript: m.transcript, force: true, id: m.id });
});
on('PUT', '/api/media/upload', async ({ req, q }) => importFile(await saveUpload(req, q.get('name') ?? ''), { name: q.get('name')!, transcript: q.get('transcript') ?? undefined }));
on('GET', '/api/media/:id', ({ p }) => store.getMedia(p[0]!));
on('PATCH', '/api/media/:id', async ({ req, p }) => {
  const { name, log } = await body(req), m = store.getMedia(p[0]!);
  if (name === undefined && log === undefined) throw new UserError('Isi name (nama baru) atau log (jenis rekaman log)');
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) throw new UserError('name wajib diisi');
    m.name = name.trim().slice(0, 200);
  }
  if (log !== undefined) {
    if (m.kind === 'audio') throw new UserError('Media suara tidak punya warna');
    const kind = log ? oneOf(log, Object.keys(LOGS) as LogKind[], 'log') : undefined, root = m.derived?.from ?? m.id;
    // Versi mundur dan gerak lambat halusnya berisi gambar yang sama, jadi ikut berubah.
    for (const x of store.listMedia()) if (x === m || x.id === root || x.derived?.from === root) { if (kind) x.log = kind; else delete x.log; if (x !== m) store.saveMedia(x); }
  }
  return store.saveMedia(m);
});
on('DELETE', '/api/media/:id', ({ p }) => { store.removeMedia(p[0]!); return { ok: true }; });
const derived = (name: (m: ReturnType<typeof store.getMedia>) => string) => ({ req, res, p }: Parameters<Handler>[0]) => {
  const m = store.getMedia(p[0]!);
  sendFile(req, res, mediaFile(m.id, name(m)), { cache: 'private, max-age=0, must-revalidate' });
};
on('GET', '/api/media/:id/proxy', derived((m) => (m.kind === 'audio' ? 'audio.m4a' : m.kind === 'image' ? 'proxy.png' : 'proxy.mp4')));
on('GET', '/api/media/:id/anim/:n', ({ req, res, p }) => { const m = store.getMedia(p[0]!), n = Number(p[1]); if (!m.anim || !(n >= 0 && n < m.anim.sheets)) throw new UserError('Lembar gambar itu tidak ada', 404); sendFile(req, res, animSheet(m.id, Math.floor(n)), { cache: 'private, max-age=0, must-revalidate' }); });
on('GET', '/api/media/:id/motion', async (x) => { await refreshMotion([store.getMedia(x.p[0]!)]); derived(() => MOTION_FILE)(x); });
on('GET', '/api/media/:id/thumbs', derived(() => 'thumbs.jpg'));
on('GET', '/api/media/:id/thumbs.json', derived(() => 'thumbs.json'));
on('GET', '/api/media/:id/peaks', derived(() => 'peaks.json'));
const frameView = (q: URLSearchParams, wide: number, max: number): FrameView => {
  const equirect = q.get('projection') === 'equirect', w = evenNum(num(q, 'w', wide, 64, max));
  return {
    t: num(q, 't', 0, 0, 1e6), yaw: num(q, 'yaw', 0, -3600, 3600), pitch: num(q, 'pitch', 0, -90, 90), roll: num(q, 'roll', 0, -360, 360), fov: num(q, 'fov', 100, 10, 340), lens: num(q, 'lens', 0, 0, 1),
    stab: oneOf(q.get('stab'), ['lock', 'follow', 'off'], 'stab', 'lock'), w, h: evenNum(num(q, 'h', equirect ? w / 2 : (w * 9) / 16, 64, max)), equirect,
  };
};
on('GET', '/api/media/:id/frame', async ({ res, p, q }) => jpeg(res, await mediaFrame(p[0]!, frameView(q, 960, 3840))));
/** Isi JSON memakai nama yang sama dengan parameter /frame. */
const asQuery = (b: object) => new URLSearchParams(Object.entries(b).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
on('POST', '/api/media/:id/photo', async ({ req, p }) => savePhoto(p[0]!, frameView(asQuery(await body(req)), 3840, 7680)));
on('POST', '/api/media/:id/freeze', async ({ req, p }) => {
  const { steady, optics, ...b } = await body(req), q = asQuery(b), t = num(q, 't', 0, 0, 1e6), m = store.getMedia(p[0]!), look = { steady: Steady.safeParse(steady).data, optics: Optics.safeParse(optics).data };
  const file = await freezeFrame(m.id, t, oneOf(q.get('stabilization'), ['lock', 'follow', 'off'], 'stabilization', 'lock'), look);
  return importFile(file, { name: `Beku: ${m.name} (${t.toFixed(1)} dtk)`, is360: m.is360, wait: true });
});

on('GET', '/api/projects', () => store.projectSummaries());
on('POST', '/api/projects', async ({ req }) => { const b = await body(req); return store.addProject(String(b.name || 'Proyek tanpa judul').slice(0, 200), b.preset); });
on('GET', '/api/projects/:id', ({ p }) => store.getProject(p[0]!));
on('DELETE', '/api/projects/:id', ({ p }) => { store.trashProject(p[0]!); return { ok: true }; });
on('POST', '/api/projects/:id/ops', async ({ req, p }) => {
  const b = await body(req);
  if (!Array.isArray(b.ops) || !b.ops.length) throw new UserError('ops harus berupa daftar operasi yang tidak kosong');
  return store.editProject(p[0]!, b.ops as OpInput[], b.origin);
});
on('POST', '/api/projects/:id/(undo|redo)', async ({ req, p }) => store.stepHistory(p[0]!, p[1] as 'undo' | 'redo', (await body(req)).origin));
on('POST', '/api/projects/:id/duplicate', ({ p }) => store.duplicateProject(p[0]!));
on('GET', '/api/projects/:id/frame', async ({ res, p, q }) => jpeg(res, await projectFrame(p[0]!, num(q, 't', 0, 0, 1e6), num(q, 'w', 960, 64, 3840), oneOf(q.get('mode'), ['flat', '360'], 'mode', 'flat'))));
/** Bagian yang diekspor: { from, to } dalam detik, atau 'marked' = titik masuk dan keluar yang tersimpan di proyek. */
function rangeOf(v: unknown, marked: Range | null): Range | undefined {
  if (v === undefined || v === null) return undefined;
  if (v === 'marked') { if (!marked) throw new UserError('Proyek ini belum punya titik masuk dan keluar. Tandai dulu di penggaris timeline (tombol I dan O).'); return marked; }
  const r = Range.safeParse(v);
  if (!r.success || r.data.to <= r.data.from) throw new UserError('range harus { from, to } dalam detik, dengan to lebih besar dari from');
  return r.data;
}
on('POST', '/api/projects/:id/export', async ({ req, p }) => {
  const b = await body(req);
  return exportProject(p[0]!, { quality: oneOf(b.quality, ['high', 'medium', 'small'], 'quality', 'high'), mode: oneOf(b.mode, ['flat', '360'], 'mode', store.getProject(p[0]!).project.output), scale: [0.5, 1, 2].includes(b.scale) ? b.scale : 1, width: [3840, 5760, 7680].includes(b.width) ? b.width : undefined, range: rangeOf(b.range, store.getProject(p[0]!).project.range), deep: Number(b.depth) === 10 });
});
on('POST', '/api/convert', async ({ req }) => {
  const b = await body(req);
  return convertMedia(String(b.mediaId), oneOf(b.format, Object.keys(FORMATS) as Format[], 'format'), oneOf(b.stabilization, ['lock', 'follow', 'off'], 'stabilization', 'lock'));
});
on('GET', '/api/jobs', () => listJobs());
on('GET', '/api/jobs/:id', ({ p }) => listJobs().find((j) => j.id === p[0]) ?? (() => { throw new UserError('Pekerjaan tidak ditemukan', 404); })());
on('POST', '/api/jobs/:id/cancel', ({ p }) => cancelJob(p[0]!));
on('GET', '/api/exports', () => readdirSync(DIR.exports).filter((f) => /\.(mp4|mov|jpg)$/.test(f) && !f.includes('.part.')).map(exportInfo).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
on('GET', '/api/exports/:file', ({ req, res, p, q }) => sendFile(req, res, join(DIR.exports, basename(p[0]!)), { download: q.has('download') }));
on('POST', '/api/open-folder', async ({ req }) => {
  const which = oneOf((await body(req)).which, ['exports', 'inbox', 'storage'], 'which', 'exports'), path = which === 'storage' ? WORKSPACE : DIR[which];
  if (process.platform !== 'win32') throw new UserError(`Buka folder ini secara manual: ${path}`);
  spawn('explorer.exe', [path], { detached: true, stdio: 'ignore' }).unref();
  return { path };
});

const tts = () => import('./lib/tts.ts');
on('GET', '/api/tts/voices', async () => (await tts()).ttsStatus());
on('POST', '/api/tts', async ({ req }) => {
  const b = await body(req), text = String(b.text ?? '').trim();
  if (!text) throw new UserError('text wajib diisi');
  if (text.length > 5000) throw new UserError('Teks terlalu panjang (maksimal 5000 huruf). Bagi per scene.');
  const outFile = join(DIR.uploads, `vo-${Date.now()}.wav`);
  await (await tts()).synthesize(text, { voice: b.voice || undefined, lang: b.lang === 'id' || b.lang === 'en' ? b.lang : undefined, speed: Math.max(0.5, Math.min(2, Number(b.speed) || 1)), outFile });
  return importFile(outFile, { name: `VO: ${text.slice(0, 48)}${text.length > 48 ? '…' : ''}`, transcript: text, wait: true });
});

/** Fitur tambahan mendaftarkan rutenya sendiri lewat on() dari http.ts. */
for (const f of readdirSync(join(ROOT, 'server/features')).filter((x) => x.endsWith('.ts')).sort()) await import(new URL(`./features/${f}`, import.meta.url).href);

// ---------- server ----------
/** Tolak halaman web lain yang mencoba memerintah editor lewat browser (CSRF / DNS rebinding). */
function trusted(req: IncomingMessage): boolean {
  const local = (h: string) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h);
  if (!local(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return local(new URL(origin).host); } catch { return false; }
}
const server = createServer(async (req, res) => {
  try {
    if (!trusted(req)) throw new UserError('Akses hanya dari komputer ini', 403);
    const url = new URL(req.url ?? '/', BASE), path = url.pathname;
    if (path === '/mcp') { const { handleMcpRequest } = await import('./mcp.ts'); return void (await handleMcpRequest(req, res, BASE)); }
    if (path.startsWith('/api/')) {
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      const hit = routes.map(([m, re, h]) => ({ m, h, match: re.exec(path) })).filter((r) => r.match);
      const r = hit.find((x) => x.m === method);
      if (!r) throw new UserError(hit.length ? 'Metode tidak didukung' : `Alamat ${path} tidak ada`, hit.length ? 405 : 404);
      guardStorage(method, path);
      const out = await countWrites(method, path, () => r.h({ req, res, p: r.match!.slice(1).map(decodeURIComponent), q: url.searchParams }));
      if (!res.headersSent && !res.writableEnded && out !== undefined) json(res, out);
      return;
    }
    if (path.startsWith('/fonts/')) return sendFile(req, res, fontFile(basename(decodeURIComponent(path)).replace(/\.ttf$/, '')), { cache: 'public, max-age=86400' });
    // UI statis; alamat tanpa ekstensi diarahkan ke index.html.
    const file = resolve(DIR.web, `.${decodeURIComponent(path)}`);
    if (file.startsWith(DIR.web + sep) && existsSync(file) && statSync(file).isFile()) return sendFile(req, res, file, { cache: path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    if (!existsSync(join(DIR.web, 'index.html'))) throw new UserError('UI belum dibangun. Jalankan: npm run build', 503);
    if (extname(path)) throw new UserError('File tidak ditemukan', 404);
    sendFile(req, res, join(DIR.web, 'index.html'));
  } catch (e) {
    const known = e instanceof UserError || (e as { status?: number }).status;
    if (!known) console.error(req.method, req.url, e);
    if (!res.headersSent) json(res, { error: (e as Error).message, ...(e instanceof UserError && e.extra ? { extra: e.extra } : {}) }, (e as { status?: number }).status ?? 500);
    else res.destroy();
  }
});
await refreshMotion();
void refreshTech();
server.requestTimeout = 0; // unggahan video besar boleh lama
server.listen(PORT, HOST, async () => {
  console.log(`Wastra Video siap: ${BASE}`);
  console.log(`AI agent (MCP):  ${BASE}/mcp`);
  const g = await gpu();
  const f = await checkFfmpeg();
  console.log(f.state === 'missing' ? 'FFmpeg belum ada. Pasang lewat “Komputer & fitur” di halaman depan.' : `Gambar: ${g.opencl ? `${g.deviceName}${g.onCpu ? ' (prosesor)' : ''}` : 'OpenCL TIDAK ADA'}. Pembuat video: ${g.name}. FFmpeg ${f.version}`);
  publish('health', g);
  resumeImports();
});
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') { console.error(e); process.exit(1); }
  console.error(`Port ${PORT} sudah dipakai program lain. Kalau itu Wastra Video, buka ${BASE}. Kalau bukan, jalankan lewat start.bat: port lain dipilih otomatis.`);
  process.exit(PORT_TAKEN);
});
// SIGHUP dan SIGBREAK: jendela hitamnya ditutup. Keluar sendiri supaya FFmpeg yang sedang bekerja ikut dihentikan.
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(s, () => process.exit(0));
