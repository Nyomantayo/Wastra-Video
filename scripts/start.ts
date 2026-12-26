/**
 * Menyalakan Wastra Video; dipanggil start.bat dan "Wastra Video.bat" di paket siap pakai.
 * - Sudah berjalan: cukup buka jendelanya.
 * - Port 3600 dipakai program lain: pakai port kosong berikutnya.
 * - Server berhenti sendiri: catat penyebabnya untuk laporan masalah, lalu nyalakan lagi. Halaman menyambung sendiri.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join } from 'node:path';
import { newer, packagedVersion } from './versions.ts';

const ROOT = join(import.meta.dirname, '..'), HOST = '127.0.0.1', PORT_TAKEN = 98;
export const PORTS = Array.from({ length: 10 }, (_, i) => (Number(process.env.PORT) || 3600) + i);

// ---------- port ----------
export const isFree = (port: number) => new Promise<boolean>((res) => { const s = createServer(); s.once('error', () => res(false)); s.listen(port, HOST, () => s.close(() => res(true))); });
/** Versi Wastra Video yang menjawab di port ini, atau null bila itu program lain. */
export async function whoIs(port: number): Promise<string | null> {
  const ask = async (path: string, ms: number) => (await fetch(`http://${HOST}:${port}/api/${path}`, { signal: AbortSignal.timeout(ms) })).json() as Promise<{ app?: string; version?: string; mcpUrl?: string }>;
  try {
    const hello = await ask('hello', 3000);
    if (hello.app === 'wastra-video') return hello.version ?? '';
    // Versi sebelum 1.1 belum punya /api/hello; /api/health baru menjawab setelah kartu grafis selesai diperiksa.
    const health = await ask('health', 15_000);
    return String(health.mcpUrl).endsWith('/mcp') ? health.version ?? '' : null;
  } catch { return null; }
}
export async function choosePort(ports = PORTS): Promise<{ port: number; running: string | null }> {
  for (const port of ports) {
    if (await isFree(port)) return { port, running: null };
    const version = await whoIs(port);
    if (version !== null) return { port, running: version };
  }
  throw new Error(`Port ${ports[0]} sampai ${ports.at(-1)} semuanya dipakai program lain. Nyalakan ulang komputer, lalu coba lagi.`);
}

// ---------- jendela ----------
function openWindow(url: string): void {
  if (process.env.WASTRA_NO_BROWSER) return console.log(`Buka: ${url}`);
  const base = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter((d) => d !== undefined);
  // Edge selalu ada di Windows 11. Dibuka sebagai jendela aplikasi sendiri, tanpa bilah alamat.
  const app = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].flatMap((p) => base.map((d) => join(d, p))).find((f) => existsSync(f));
  const p = app ? spawn(app, [`--app=${url}`, '--start-maximized'], { detached: true, stdio: 'ignore' }) : spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' });
  p.on('error', () => console.log(`Buka alamat ini di browser: ${url}`));
  p.unref();
}
async function openWhenReady(url: string, server: ChildProcess): Promise<void> {
  for (let i = 0; i < 240 && server.exitCode === null; i++) {
    try { if ((await fetch(`${url}/api/hello`, { signal: AbortSignal.timeout(1000) })).ok) return openWindow(url); } catch { /* belum siap */ }
    await new Promise((r) => setTimeout(r, 250));
  }
}

// ---------- menjalankan dari kode sumber ----------
function prepareSource(): void {
  const step = (say: string, cmd: string, args: string[], shell = false) => {
    console.log(say);
    if (spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell }).status !== 0) throw new Error('Persiapan gagal. Periksa koneksi internet dan pesan di atas, lalu coba lagi.');
  };
  const has = (name: string) => { try { import.meta.resolve(name); return true; } catch { return false; } };
  if (!has('zod') || !has('vite')) step('Memasang komponen, hanya sekali di awal...', 'npm', ['install'], true);
  // Tampilan dibuat saat pertama kali, lalu dibuat ulang setiap kali kodenya berubah.
  if (spawnSync(process.execPath, [join(ROOT, 'scripts/web-current.ts')]).status !== 0) step('Menyiapkan tampilan terbaru...', 'npm', ['run', 'build'], true);
}

// ---------- paket siap pakai ----------
/** Setelah memperbarui, folder kode versi lama tidak dipakai lagi. Hanya folder app/<versi> buatan paket ini yang dibuang. */
export function removeOldVersions(root: string): string[] {
  const own = basename(root), app = dirname(root), gone: string[] = [];
  if (packagedVersion(root) !== own) return gone;
  for (const name of readdirSync(app)) if (name !== own && packagedVersion(join(app, name)) === name && newer(own, name)) {
    try { rmSync(join(app, name), { recursive: true }); gone.push(name); } catch { /* masih dibuka; dicoba lagi lain kali */ }
  }
  return gone;
}

// ---------- jalankan dan jaga ----------
async function serve(port: number): Promise<number> {
  const url = `http://${HOST}:${port}`, { STATE_DIR } = await import('../server/lib/paths.ts');
  const crashes: number[] = [];
  for (let first = true; ; first = false) {
    const p = spawn(process.execPath, [join(ROOT, 'server/index.ts')], { cwd: ROOT, env: { ...process.env, PORT: String(port) }, stdio: ['inherit', 'inherit', 'pipe'] });
    let tail = '';
    p.stderr.on('data', (d: Buffer) => { process.stderr.write(d); tail = (tail + d).slice(-6000); });
    const stop = () => p.kill();
    process.once('exit', stop);
    if (first) void openWhenReady(url, p);
    const code = await new Promise<number>((res) => p.on('close', (c) => res(c ?? 1)));
    process.off('exit', stop);
    if (code === 0 || code === PORT_TAKEN || stopping) return code;
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(join(STATE_DIR, 'berhenti.txt'), `${new Date().toISOString().slice(0, 19)} kode ${code}\n${tail}`);
    crashes.push(Date.now());
    if (crashes.filter((t) => Date.now() - t < 5 * 60_000).length > 3) throw new Error('Aplikasi berhenti sendiri beberapa kali berturut-turut. Pesan terakhirnya ada di atas. Laporkan lewat https://github.com/Nyomantayo/Wastra-Video/issues');
    console.log('\nAplikasi berhenti sendiri. Menyalakan lagi, proyekmu aman...\n');
    await new Promise((r) => setTimeout(r, 1000));
  }
}
let stopping = false;

async function main(): Promise<number> {
  const packaged = existsSync(join(ROOT, 'paket.json')), mine = packagedVersion(ROOT);
  let { port, running } = await choosePort();
  if (running !== null) {
    const url = `http://${HOST}:${port}`;
    openWindow(url);
    if (!packaged || running === mine) { console.log(`Wastra Video sudah berjalan: ${url}`); return 0; }
    console.log(`\nWastra Video versi ${running || 'lain'} masih berjalan, jadi itu yang dibuka.\nUntuk memakai versi ${mine}: tutup jendela hitam versi lama, lalu klik dua kali Wastra Video lagi.\n`);
    return 3;
  }
  if (packaged) {
    const { readPrefs, TOOLS, writePrefs } = await import('../server/lib/paths.ts');
    for (const v of removeOldVersions(ROOT)) console.log(`Versi lama ${v} dibersihkan.`);
    if (readPrefs().tools !== TOOLS) writePrefs({ tools: TOOLS });
  } else prepareSource();
  console.log('\nBiarkan jendela ini terbuka selama mengedit (boleh dikecilkan). Tutup jendela ini untuk mematikan Wastra Video.\n');
  for (;;) {
    if (port !== PORTS[0]) console.log(`Port ${PORTS[0]} dipakai program lain, jadi memakai port ${port}.`);
    const code = await serve(port);
    if (code !== PORT_TAKEN) return stopping ? 0 : code;
    // Dibuka dua kali hampir bersamaan: yang satu sudah lebih dulu memakai port itu.
    ({ port, running } = await choosePort());
    if (running !== null) { openWindow(`http://${HOST}:${port}`); return 0; }
  }
}
if (import.meta.main) {
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(s, () => { stopping = true; if (s !== 'SIGINT') process.exit(0); });
  main().then((code) => process.exit(code), (e: Error) => { console.error(`\n${e.message}`); process.exit(1); });
}
