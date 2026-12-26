/** Pemasangan, pemeriksaan komputer, dan peluncur. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { checkPc, ffmpegAge, summary, type PcInfo } from '../shared/pc.ts';

const base = mkdtempSync(join(tmpdir(), 'wastra-pasang-'));
process.env.EDITOR_WORKSPACE = join(base, 'kerja');
const { download } = await import('../server/lib/download.ts');
const { unzip } = await import('../server/lib/zip.ts');
const { scrub } = await import('../server/lib/errorlog.ts');
const { capture } = await import('../server/lib/ffmpeg.ts');
const { checkFfmpeg, encoderNames, FASTER, filterNames, NEEDS } = await import('../server/lib/ffmpeg-check.ts');
const { encoderArgs, isCpuDevice, parseDevices, plainFolder, proxyArgs, rankDevice } = await import('../server/lib/gpu.ts');
const { EXTRAS, installExtra, readProgress } = await import('../server/lib/extras.ts');
const { cancelJob, getJob } = await import('../server/lib/jobs.ts');
const { choosePort, isFree, removeOldVersions } = await import('../scripts/start.ts');
const { newer } = await import('../scripts/versions.ts');
const { closure, icon, imported } = await import('../scripts/make-package.ts');

const ROOT = join(import.meta.dirname, '..'), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const closing: (() => void)[] = [];
after(() => { for (const c of closing) c(); });
async function serve(handler: RequestListener): Promise<string> {
  const s = createServer(handler);
  await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r); });
  closing.push(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// ---------- unduhan ----------
test('unduhan yang terputus diteruskan, bukan diulang', async () => {
  const data = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251)), asked: (string | undefined)[] = [];
  const url = await serve((req, res) => {
    asked.push(req.headers.range);
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    res.writeHead(from ? 206 : 200, { 'content-length': data.length - from });
    // Percobaan pertama putus di tengah.
    if (asked.length === 1) { res.write(data.subarray(0, 120_000)); setTimeout(() => res.destroy(), 50); } else res.end(data.subarray(from));
  });
  const file = join(base, 'unduh', 'besar.bin'), r = { url, size: data.length, sha256: sha(data) };
  assert.equal(await download(r, file), 'baru');
  assert.deepEqual(readFileSync(file), data);
  assert.equal(asked.length, 2);
  assert.ok(Number(/bytes=(\d+)-/.exec(asked[1] ?? '')?.[1]) > 0, `percobaan kedua mulai dari awal: ${asked[1]}`);
  assert.equal(await download(r, file), 'ada');
  assert.equal(asked.length, 2);
});
test('unduhan yang isinya berbeda ditolak, dan file lama yang rusak tidak dihapus', async () => {
  const url = await serve((_req, res) => { res.writeHead(200, { 'content-length': 4 }); res.end('palsu'.slice(0, 4)); });
  const file = join(base, 'unduh', 'palsu.bin');
  mkdirSync(join(base, 'unduh'), { recursive: true });
  writeFileSync(file, 'isi lama');
  await assert.rejects(download({ url, size: 4, sha256: sha(Buffer.from('asli')) }, file, { retries: 1 }), /tidak sama dengan yang seharusnya/);
  assert.ok(!existsSync(file));
  assert.ok(readdirSync(join(base, 'unduh')).some((f) => f.startsWith('palsu.bin.rusak-')));
});

// ---------- arsip ----------
function zipOf(list: [name: string, body: string, packed: boolean][]): Buffer {
  const parts: Buffer[] = [], heads: Buffer[] = [];
  let at = 0;
  for (const [name, body, packed] of list) {
    const n = Buffer.from(name), raw = Buffer.from(body), data = packed ? deflateRawSync(raw) : raw, h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(packed ? 8 : 0, 8); h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(packed ? 8 : 0, 10); c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); heads.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(heads), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
test('arsip dibuka sebagian, dan alamat yang keluar dari folder ditolak', async () => {
  const file = join(base, 'a.zip'), to = join(base, 'isi é 测试');
  writeFileSync(file, zipOf([['x/bin/a.txt', 'halo '.repeat(500), true], ['x/bin/b.txt', 'polos', false], ['x/doc/c.txt', 'tidak perlu', true]]));
  assert.deepEqual(await unzip(file, to, (n) => (n.startsWith('x/bin/') ? n.slice(6) : null)), ['a.txt', 'b.txt']);
  assert.equal(readFileSync(join(to, 'a.txt'), 'utf8'), 'halo '.repeat(500));
  assert.deepEqual(readdirSync(to).sort(), ['a.txt', 'b.txt']);
  writeFileSync(file, zipOf([['../jahat.txt', 'x', false]]));
  await assert.rejects(unzip(file, to, (n) => n), /mencurigakan/);
  assert.ok(!existsSync(join(base, 'jahat.txt')));
});

// ---------- kartu grafis dan encoder ----------
const LOG = `[AVHWDeviceContext @ 0x1] 3 OpenCL platforms found.
[AVHWDeviceContext @ 0x1] 0.0: Intel(R) OpenCL HD Graphics / Intel(R) UHD Graphics 770\r
[AVHWDeviceContext @ 0x1] 1.0: NVIDIA CUDA / NVIDIA GeForce RTX 4050 Laptop GPU\r
[AVHWDeviceContext @ 0x1] 2.0: Intel(R) OpenCL / 13th Gen Intel(R) Core(TM) i5-13500H
[AVHWDeviceContext @ 0x1] More than one matching device found.`;
test('laptop dengan dua kartu grafis: yang terkencang didahulukan, prosesor paling akhir', () => {
  const list = parseDevices(LOG);
  assert.deepEqual(list.map((d) => d.id), ['0.0', '1.0', '2.0']);
  assert.equal([...list].sort((a, b) => rankDevice(b) - rankDevice(a))[0]!.id, '1.0');
  assert.deepEqual(list.map(isCpuDevice), [false, false, true]);
  const d = (platform: string, name: string) => ({ id: '0.0', platform, name });
  assert.ok(rankDevice(d('AMD Accelerated Parallel Processing', 'AMD Radeon RX 7600')) > rankDevice(d('Intel(R) OpenCL Graphics', 'Intel(R) Iris(R) Xe Graphics')));
  assert.ok(rankDevice(d('Intel(R) OpenCL Graphics', 'Intel(R) Arc(TM) A750 Graphics')) > rankDevice(d('AMD Accelerated Parallel Processing', 'gfx1036')));
  assert.ok(isCpuDevice(d('Intel(R) OpenCL', 'AMD Ryzen 5 7500F 6-Core Processor')));
});
const about = await checkFfmpeg(), noFfmpeg = about.state === 'missing' && 'FFmpeg tidak ada';
test('pengolah gambar untuk prosesor tidak ditaruh di folder berhuruf di luar abjad Windows', () => {
  assert.equal(plainFolder(['C:\\Aplikasi Saya\\tools', 'C:\\Lain']), 'C:\\Aplikasi Saya\\tools');
  assert.equal(plainFolder(['D:\\测试\\tools', 'C:\\Users\\Zoë\\AppData', 'C:\\ProgramData']), 'C:\\ProgramData');
  assert.equal(plainFolder(['D:\\测试', 'C:\\测试']), 'D:\\测试');
});

test('versi FFmpeg dikelompokkan: terlalu lama, teruji, lebih baru', () => {
  assert.deepEqual(['4.4.2', '7.1.1-full_build', 'n7.0', '8.0.1', '9.1-full_build', '10.0', 'N-120000-gabc'].map(ffmpegAge), ['old', 'old', 'old', 'tested', 'tested', 'new', 'new']);
});

test('susunan encoder AMD dan Intel dikenal FFmpeg, walau kartunya tidak ada', { skip: noFfmpeg }, async () => {
  const have = encoderNames((await capture('ffmpeg', ['-encoders'])).out), { HARDWARE } = await import('../server/lib/gpu.ts');
  for (const kind of ['amf', 'qsv'] as const) for (const codec of ['h264', 'hevc'] as const) for (const deep of [false, codec === 'hevc']) for (const args of HARDWARE[kind](codec, { q: 20, limit: ['-maxrate', '20M', '-bufsize', '20M'], deep })) {
    if (!have.has(`${codec}_${kind}`)) continue;
    const { err, code } = await capture('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=30', '-frames:v', '2', ...args, '-pix_fmt', deep ? 'p010le' : 'nv12', '-f', 'null', '-']);
    // Tanpa kartunya, FFmpeg berhenti saat membuka perangkat; salah ketik pilihan berhenti lebih awal dengan pesan lain.
    assert.ok(code === 0 || !/Unrecognized option|Error setting option|Undefined constant|Unable to parse|Option .* not found|Invalid argument.*option/i.test(err), `${args.join(' ')}\n${err}`);
  }
});
test('tanpa kartu grafis, video dibuat prosesor dengan 8 dan 10 bit', { skip: noFfmpeg }, async () => {
  const { recheckGpu } = await import('../server/lib/gpu.ts');
  process.env.WASTRA_ENCODER = 'cpu';
  try {
    assert.equal((await recheckGpu()).encoder, 'cpu');
    assert.ok((await encoderArgs(1920, 1080, 'high', 30)).join(' ').startsWith('-c:v libx264'));
    const deep = (await encoderArgs(1920, 1080, 'high', 30, true)).join(' ');
    assert.match(deep, /-c:v libx265 .*-profile:v main10 -pix_fmt yuv420p10le/);
    assert.ok((await proxyArgs(1280)).includes('libx264'));
  } finally { delete process.env.WASTRA_ENCODER; await recheckGpu(); }
});

// ---------- kelengkapan FFmpeg ----------
test('semua filter dan encoder yang dipakai kode tercatat di daftar kebutuhan', { skip: noFfmpeg }, async () => {
  const [f, e] = await Promise.all([capture('ffmpeg', ['-filters']), capture('ffmpeg', ['-encoders'])]), filters = filterNames(f.out), encoders = encoderNames(e.out);
  const listed = new Set([...NEEDS.flatMap((n) => [...n.filters, ...(n.encoders ?? [])]), ...FASTER.filters, ...FASTER.encoders]);
  // Kata yang juga nama filter, tetapi di kode kita berarti hal lain. Tambahkan di sini hanya setelah memastikan bukan filter FFmpeg.
  const words = new Set(['blend', 'curves', 'exposure', 'fade', 'lut', 'mix', 'pan', 'transpose', 'rotate', 'swirl', 'scroll', 'sine', 'zoompan', 'loop', 'edgedetect', 'thumbnail', 'colorbalance', 'vibrance', 'vignette', 'noise', 'pixelize', 'chorus', 'crossfeed', 'bass', 'treble', 'tremolo', 'vibrato', 'flanger', 'median', 'gradients', 'mask', 'highshelf', 'lowshelf']);
  const missing = new Map<string, string>();
  for (const dir of ['server', 'shared', 'scripts']) for (const file of readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.ts') && !/ffmpeg-check|check-package/.test(x))) {
    const code = readFileSync(join(ROOT, dir, file), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    for (const m of code.matchAll(/(?<=[`'",;\]])([a-z][a-z0-9_]+)(?==)/g)) if (filters.has(m[1]!) && !listed.has(m[1]!) && !words.has(m[1]!)) missing.set(m[1]!, file);
    for (const m of code.matchAll(/'-c(?::[va])?', '([a-z0-9_]+)'/g)) if (m[1] !== 'copy' && encoders.has(m[1]!) && !listed.has(m[1]!)) missing.set(m[1]!, file);
  }
  assert.deepEqual([...missing], [], 'tambahkan ke NEEDS di server/lib/ffmpeg-check.ts');
  assert.ok(['ok', 'partial'].includes(about.state), `FFmpeg di komputer ini kurang: ${about.lacks}`);
});

// ---------- keterangan komputer ----------
const PC: PcInfo = {
  version: '1.0.0', packaged: true, windows: 'Windows 11', cpu: 'CPU', threads: 8, ramBytes: 16e9, cards: [{ name: 'NVIDIA GeForce RTX 3050', driver: '1', date: '2025-01-01' }], disk: { path: 'C:/', freeBytes: 100e9 },
  ffmpeg: { state: 'ok', version: '8.1.2-full', source: 'app', parts: [], lacks: [] }, gpu: { opencl: true, onCpu: false, deviceName: 'NVIDIA GeForce RTX 3050', encoder: 'nvenc', name: 'NVIDIA NVENC' },
};
const EDGE = { name: 'Microsoft Edge', version: 140, webgl2: true, renderer: 'ANGLE (NVIDIA)' };
const tones = (pc: PcInfo, b = EDGE) => Object.fromEntries(checkPc(pc, b).map((f) => [f.id, f.tone]));
test('komputer lengkap dinyatakan siap; kekurangan diberi jalan keluar', () => {
  assert.deepEqual(new Set(Object.values(tones(PC))), new Set(['ok']));
  assert.equal(summary(checkPc(PC, EDGE)).tone, 'ok');
  const none = { opencl: false, onCpu: false, deviceName: '', encoder: 'cpu', name: 'CPU (x264)' } as const;
  const fresh = checkPc({ ...PC, ffmpeg: { state: 'missing', version: '', source: 'pc', parts: [], lacks: [] }, gpu: none }, EDGE);
  assert.equal(fresh.find((f) => f.id === 'ffmpeg')!.extra, 'ffmpeg');
  assert.equal(fresh.find((f) => f.id === 'graphics')!.tone, 'wait');
  assert.match(summary(fresh).text, /pasang FFmpeg/);
  const old = checkPc({ ...PC, gpu: none, cards: [{ name: 'Intel(R) HD Graphics 3000', driver: '9', date: '2012-01-01' }] }, EDGE).find((f) => f.id === 'graphics')!;
  assert.equal(old.tone, 'bad'); assert.equal(old.extra, 'opencl-cpu'); assert.match(old.link!.url, /intel\.com/);
  assert.match(checkPc({ ...PC, gpu: none, cards: [{ name: 'Microsoft Basic Display Adapter', driver: '', date: '' }] })[1]!.title, /Driver/);
  assert.equal(tones({ ...PC, gpu: { ...PC.gpu, onCpu: true } }).graphics, 'warn');
  assert.equal(tones({ ...PC, ramBytes: 4e9 }).ram, 'warn');
  const ff = (version: string, state: 'ok' | 'broken' = 'ok') => checkPc({ ...PC, ffmpeg: { ...PC.ffmpeg, state, version, source: 'pc' } }, EDGE).find((f) => f.id === 'ffmpeg')!;
  assert.match(ff('7.1.1-full_build', 'broken').text, /versi 7\.1\.1, .*8 atau 9/);
  for (const v of ['8.0.1-full_build', '8.1.2', 'n9.1-static']) { assert.equal(ff(v).tone, 'ok'); assert.equal(ff(v).extra, undefined); }
  for (const v of ['10.0', '2027-01-04-git-abc']) { assert.equal(ff(v).tone, 'ok'); assert.match(ff(v).text, /lebih baru/); }
  assert.equal(tones({ ...PC, disk: { path: 'C:/', freeBytes: 3e9 } }).disk, 'bad');
  assert.equal(tones(PC, { ...EDGE, webgl2: false }).browser, 'bad');
  assert.equal(tones(PC, { ...EDGE, name: 'Firefox' }).browser, 'warn');
});

// ---------- laporan masalah ----------
test('laporan masalah tidak memuat nama proyek, file, folder, akun, dan email', () => {
  const app = 'C:\\Aplikasi Saya\\Wastra Video\\app\\1.0.0', home = 'C:\\Users\\Budi Santoso', names = ['Wisata Desa Penglipuran', 'liburan ibu.mp4', 'BudiPC', 'Budi Santoso'];
  const text = [
    String.raw`Error: C:\Users\Budi Santoso\Videos\Wastra Video\media\klip rahasia.mp4: No such file or directory`,
    String.raw`Error opening 'D\:/Rekaman Keluarga/ulang tahun.mov'`, 'GET /api/media/upload?name=liburan%20ibu.mp4 500', 'Proyek "Wisata Desa Penglipuran" dibuka tanpa 2 bagian yang rusak',
    'file:///C:/Users/Budi%20Santoso/Videos/x.mp4 rusak', `    at render (file:///C:/Aplikasi%20Saya/Wastra%20Video/app/1.0.0/server/render.ts:106:9)`, 'Media “Ulang tahun Sari” tidak ada', 'liburan ibu.mp4 gagal di BUDIPC', 'hubungi budi.s@contoh.co.id', String.raw`\\NAS\foto\sari.jpg`, 'pesta-sari.insv: Invalid data',
  ].join('\n'), out = scrub(text, app, names, home);
  for (const secret of ['Budi', 'budi', 'Sari', 'sari', 'Penglipuran', 'liburan', 'rahasia', 'Keluarga', 'ulang tahun', 'contoh.co.id', 'NAS', 'Aplikasi Saya']) assert.ok(!out.includes(secret), `masih memuat "${secret}":\n${out}`);
  assert.match(out, /<aplikasi>\/server\/render\.ts:106:9/);
  assert.match(out, /~\/…/);
  assert.match(out, /No such file or directory/);
  assert.match(out, /Invalid data/);
});

// ---------- fitur pilihan ----------
test('daftar fitur pilihan lengkap dan skripnya ada', () => {
  assert.equal(new Set(EXTRAS.map((x) => x.id)).size, EXTRAS.length);
  for (const x of EXTRAS) { assert.ok(existsSync(join(ROOT, 'scripts', x.script)), x.script); assert.ok(x.bytes > 1e6 && x.license && x.source && x.text, x.id); }
  assert.deepEqual(readProgress('@kemajuan {"p":0.5,"text":"Mengunduh"}'), { p: 0.5, text: 'Mengunduh' });
  assert.equal(readProgress('  ok   selesai'), null);
});
test('pemasangan melaporkan kemajuan, bisa dibatalkan, dan pesan gagalnya sampai ke pemakai', { timeout: 30_000 }, async () => {
  const script = (name: string, code: string) => { const f = join(base, name); writeFileSync(f, code); return `../${'../'.repeat(20)}${f.replace(/^[a-z]:/i, '').replaceAll('\\', '/').slice(1)}`; };
  // Skrip uji berada di drive lain pada sebagian komputer; alamat lengkapnya dipakai lewat import().
  const make = (id: string, code: string) => ({ id, name: id, text: '', license: '', source: '', bytes: 100, disk: 0, script: script(`${id}.mjs`, code), ready: () => false });
  const same = join(ROOT, 'x').slice(0, 1).toLowerCase() === base.slice(0, 1).toLowerCase();
  if (!same) return;
  const slow = installExtra('lama', [make('lama', `console.log('@kemajuan {"p":0.4,"text":"Mengunduh 4 dari 10 MB"}'); setInterval(() => {}, 1000);`)]);
  while (getJob(slow.id).progress < 0.4) await wait(30);
  assert.match(getJob(slow.id).message, /4 dari 10 MB/);
  cancelJob(slow.id);
  while (getJob(slow.id).status === 'running') await wait(30);
  assert.equal(getJob(slow.id).status, 'cancelled');
  const bad = installExtra('gagal', [make('gagal', `console.error('GAGAL: Ruang disk tersisa 1 MB.'); process.exitCode = 1;`)]);
  while (['queued', 'running'].includes(getJob(bad.id).status)) await wait(30);
  assert.equal(getJob(bad.id).error, 'Ruang disk tersisa 1 MB.');
});

// ---------- peluncur dan versi ----------
test('peluncur memakai yang sudah berjalan, dan melewati port milik program lain', async () => {
  const other = Number(new URL(await serve((_req, res) => res.end('halo'))).port), ours = Number(new URL(await serve((_req, res) => res.end(JSON.stringify({ app: 'wastra-video', version: '1.2.0' })))).port);
  assert.equal(await isFree(other), false);
  assert.deepEqual(await choosePort([other, ours]), { port: ours, running: '1.2.0' });
  await assert.rejects(choosePort([other]), /dipakai program lain/);
});
test('versi lama dibersihkan setelah memperbarui, folder lain dibiarkan', () => {
  const app = join(base, 'Wastra', 'app'), make = (dir: string, version?: string) => { mkdirSync(join(app, dir), { recursive: true }); if (version) writeFileSync(join(app, dir, 'paket.json'), JSON.stringify({ app: 'wastra-video', version })); };
  make('1.0.0', '1.0.0'); make('1.1.0', '1.1.0'); make('1.2.0', '1.2.0'); make('punya-saya'); make('0.9.0'); make('salinan', '1.0.0');
  assert.deepEqual(removeOldVersions(join(app, '1.1.0')), ['1.0.0']);
  assert.deepEqual(readdirSync(app).sort(), ['0.9.0', '1.1.0', '1.2.0', 'punya-saya', 'salinan']);
  assert.deepEqual(removeOldVersions(join(app, 'salinan')), []);
});
test('versi baru dikenali dari nomornya', () => {
  assert.ok(newer('v1.10.0', '1.9.3')); assert.ok(newer('2.0.0', '2.0.0-beta')); assert.ok(!newer('1.0.0', '1.0.0')); assert.ok(!newer('1.0.0-rc1', '1.0.0')); assert.ok(!newer('bukan versi', '1.0.0'));
});

// ---------- paket ----------
test('paket siap pakai hanya memuat paket npm yang dibutuhkan saat berjalan', async () => {
  assert.deepEqual(imported(['server', 'shared', 'scripts']), ['@modelcontextprotocol/sdk', '@napi-rs/canvas', 'zod']);
  const list = closure(['@modelcontextprotocol/sdk', '@napi-rs/canvas', 'zod']);
  assert.ok(list.includes('node_modules/express') && list.includes('node_modules/@napi-rs/canvas-win32-x64-msvc'));
  assert.ok(!list.some((k) => /linux|darwin|android|arm64|vite|react|typescript|playwright/.test(k)), list.join(' '));
  const ico = await icon(join(ROOT, 'assets/brand/logo.png'));
  assert.deepEqual([ico.readUInt16LE(2), ico.readUInt16LE(4)], [1, 7]);
  const at = ico.readUInt32LE(6 + 16 * 6 + 12);
  assert.equal(ico.subarray(at + 1, at + 4).toString(), 'PNG');
});
