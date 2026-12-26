/**
 * Mencoba paket siap pakai seperti pemakai baru: ekstrak ke folder yang namanya memuat spasi dan huruf non-Latin, jalankan tanpa Node.js dan
 * FFmpeg di PATH, dengan folder pemakai sementara, pasang FFmpeg dari dalam aplikasi, lalu ekspor satu video pendek.
 *
 *   node scripts/check-package.ts [file.zip] [folder kerja]
 * WASTRA_UNDUHAN = folder berisi unduhan yang sudah ada, supaya percobaan berulang tidak mengunduh lagi.
 * WASTRA_OPENCL=cpu WASTRA_ENCODER=cpu = mencoba seolah-olah komputernya tanpa kartu grafis.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Finding, ExtraInfo, PcInfo } from '../shared/pc.ts';
import { checkPc } from '../shared/pc.ts';
import type { Job, Media } from '../shared/project.ts';

const DIST = join(import.meta.dirname, '../dist'), WIN = process.env.SystemRoot ?? 'C:\\Windows';
const zip = resolve(process.argv[2] ?? join(DIST, readdirSync(DIST).filter((f) => f.endsWith('-windows-x64.zip')).at(-1)!));
const base = process.argv[3] ? resolve(process.argv[3]) : mkdtempSync(join(tmpdir(), 'wastra-paket-')), place = join(base, 'Desa Wisata é 测试 (uji)'), home = join(base, 'rumah');
const port = Number(process.env.PORT) || 3790, url = `http://127.0.0.1:${port}/api`, times: string[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function timed<T>(name: string, work: () => T | Promise<T>): Promise<T> { const t0 = performance.now(), r = await work(); times.push(`${name}: ${((performance.now() - t0) / 1000).toFixed(1)} detik`); console.log(`  ${times.at(-1)}`); return r; }
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(url + path, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }), text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 600)}`);
  return JSON.parse(text) as T;
}
async function finish(job: Job): Promise<Job> {
  for (let said = ''; ; await wait(400)) {
    const j = await api<Job>('GET', `/jobs/${job.id}`);
    if (j.message !== said && Math.random() < 0.2) console.log(`    ${Math.round(j.progress * 100)}% ${(said = j.message)}`);
    if (j.status === 'done') return j;
    if (j.status === 'error' || j.status === 'cancelled') throw new Error(`${j.title}: ${j.error ?? j.status}`);
  }
}

mkdirSync(place, { recursive: true });
mkdirSync(join(home, 'AppData/Local'), { recursive: true });
await timed('ekstrak', () => execFileSync(join(WIN, 'System32/tar.exe'), ['-xf', zip], { cwd: place }));
const folder = join(place, 'Wastra Video'), ready = process.env.WASTRA_UNDUHAN;
if (ready) { mkdirSync(join(folder, 'tools/unduhan'), { recursive: true }); for (const f of readdirSync(ready)) copyFileSync(join(ready, f), join(folder, 'tools/unduhan', f)); }
const bat = join(folder, 'Wastra Video.bat');
// Hanya folder Windows sendiri: Node.js, npm, Python, dan FFmpeg yang mungkin terpasang di komputer ini tidak terlihat.
const env: NodeJS.ProcessEnv = {
  SystemRoot: WIN, windir: WIN, ComSpec: join(WIN, 'System32/cmd.exe'), PATH: [`${WIN}\\System32`, WIN, `${WIN}\\System32\\WindowsPowerShell\\v1.0`].join(';'), PATHEXT: '.COM;.EXE;.BAT;.CMD', TEMP: process.env.TEMP, TMP: process.env.TMP,
  USERPROFILE: home, LOCALAPPDATA: join(home, 'AppData/Local'), APPDATA: join(home, 'AppData/Roaming'), ProgramFiles: process.env.ProgramFiles, ProgramData: process.env.ProgramData, PORT: String(port), WASTRA_NO_BROWSER: '1',
  ...Object.fromEntries(['WASTRA_OPENCL', 'WASTRA_ENCODER', 'WASTRA_PYTHON'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
};
let app = spawn(join(WIN, 'System32/cmd.exe'), ['/d', '/s', '/c', `""${bat}""`], { cwd: base, env, windowsVerbatimArguments: true, windowsHide: true }), log = '';
const listen = () => { for (const s of [app.stdout!, app.stderr!]) s.on('data', (d) => (log += d)); };
listen();
/** Hanya pohon proses yang dinyalakan skrip ini. */
const stop = () => { try { execFileSync(join(WIN, 'System32/taskkill.exe'), ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* sudah berhenti */ } };
const up = async () => { for (let i = 0; i < 240; i++) { if (app.exitCode !== null) throw new Error(`Aplikasi berhenti:\n${log}`); try { await api('GET', '/hello'); return; } catch { await wait(250); } } throw new Error(`Aplikasi tidak menyala:\n${log}`); };
try {
  await timed('klik dua kali sampai siap', up);
  const first = await api<PcInfo>('GET', '/pc');
  if (first.ffmpeg.state !== 'missing') throw new Error(`FFmpeg seharusnya belum ada, ternyata ${first.ffmpeg.state} dari ${first.ffmpeg.source}`);
  console.log(`  pemeriksaan pertama: ${checkPc(first).map((f: Finding) => `${f.id}=${f.tone}`).join(', ')}`);
  await timed('pasang FFmpeg dari aplikasi', async () => finish(await api<Job>('POST', '/extras/ffmpeg/install', {})));
  let pc = await api<PcInfo>('GET', '/pc');
  if (!pc.gpu.opencl) {
    await timed('pasang pengolah gambar tanpa kartu grafis', async () => finish(await api<Job>('POST', '/extras/opencl-cpu/install', {})));
    pc = await api<PcInfo>('GET', '/pc');
  }
  console.log(`  FFmpeg ${pc.ffmpeg.version} (${pc.ffmpeg.state}), gambar: ${pc.gpu.deviceName}, pembuat video: ${pc.gpu.name}`);
  const tool = (name: string) => join(folder, 'tools/ffmpeg', `${name}.exe`), clip = join(base, 'rekaman uji.mp4');
  execFileSync(tool('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=440:d=6', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  const media = await timed('masukkan media', async () => { let m = await api<Media>('POST', '/media/import', { path: clip }); while (m.status === 'processing') { await wait(300); m = await api<Media>('GET', `/media/${m.id}`); } if (m.status === 'error') throw new Error(m.error); return m; });
  const { project } = await api<{ project: { id: string } }>('POST', '/projects', { name: 'Uji paket', preset: 'landscape-1080' });
  await api('POST', `/projects/${project.id}/ops`, { ops: [{ op: 'clip.add', clip: { id: 'k', mediaId: media.id, in: 0, out: 5 } }, { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'Desa Wisata', start: 0, duration: 4 } }] });
  const job = await timed('ekspor 5 detik Full HD', async () => finish(await api<Job>('POST', `/projects/${project.id}/export`, { quality: 'high', mode: 'flat' })));
  const made = JSON.parse(execFileSync(tool('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', job.output!.path], { encoding: 'utf8' })) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]; format: { duration: string } };
  const v = made.streams.find((s) => s.codec_type === 'video')!;
  if (v.width !== 1920 || v.height !== 1080 || Math.abs(Number(made.format.duration) - 5) > 0.15 || !made.streams.some((s) => s.codec_type === 'audio')) throw new Error(`Hasil ekspor tidak sesuai: ${JSON.stringify(made).slice(0, 500)}`);
  if (!job.output!.path.startsWith(join(home, 'Videos'))) throw new Error(`Hasil seharusnya di folder Video pemakai, ternyata ${job.output!.path}`);
  console.log(`  hasil: ${v.codec_name} ${v.width}x${v.height}, ${made.format.duration} detik, ${(statSync(job.output!.path).size / 1e6).toFixed(1)} MB`);

  const { text } = await api<{ text: string }>('GET', '/report');
  for (const secret of [base, 'Uji paket', 'rekaman uji', 'Desa Wisata', process.env.USERNAME ?? '']) if (secret.length > 2 && text.toLowerCase().includes(secret.toLowerCase())) throw new Error(`Laporan masalah memuat "${secret}":\n${text}`);

  // Dibuka sekali lagi saat masih berjalan: cukup membuka jendela, tidak menyalakan server kedua.
  const again = spawnSync(join(WIN, 'System32/cmd.exe'), ['/d', '/s', '/c', `""${bat}""`], { env, windowsVerbatimArguments: true, encoding: 'utf8', timeout: 30_000, input: '' }).stdout;
  if (!/sudah berjalan/.test(again)) throw new Error(`Dibuka dua kali seharusnya memakai yang sudah berjalan:\n${again}`);
  // Server yang mati sendiri dinyalakan lagi oleh peluncurnya.
  const { pid } = await api<{ pid: number }>('GET', '/hello');
  process.kill(pid);
  await wait(500);
  await timed('menyala lagi setelah berhenti sendiri', up);
  if ((await api<{ pid: number }>('GET', '/hello')).pid === pid) throw new Error('Server belum diganti yang baru');
  const extras = await api<ExtraInfo[]>('GET', '/extras');
  if (!extras.find((x) => x.id === 'ffmpeg')?.ready) throw new Error('FFmpeg tidak tercatat terpasang');
  stop();
  await wait(1500);
  const inApp = readdirSync(join(folder, 'app'));
  if (inApp.length !== 1 || existsSync(join(folder, 'app', inApp[0]!, 'workspace'))) throw new Error('Ada data pemakai di folder kode');
  log = '';
  app = spawn(join(WIN, 'System32/cmd.exe'), ['/d', '/s', '/c', `""${bat}""`], { cwd: base, env, windowsVerbatimArguments: true, windowsHide: true });
  listen();
  await timed('buka lagi', up);
  if (!(await api<{ name: string }[]>('GET', '/projects')).some((p) => p.name === 'Uji paket')) throw new Error('Proyek tidak ditemukan setelah dibuka lagi');
  console.log(`\nPaket berfungsi. ${times.join('; ')}`);
} catch (e) {
  console.error(`GAGAL: ${(e as Error).message}\n--- catatan aplikasi ---\n${log.slice(-3000)}`);
  process.exitCode = 1;
} finally {
  stop();
  await wait(500);
  if (!process.argv[3]) try { rmSync(base, { recursive: true, force: true }); } catch { /* folder sementara; Windows yang membersihkannya */ }
}
