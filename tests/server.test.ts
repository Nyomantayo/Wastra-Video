/** Server yang dijalankan utuh lewat HTTP: unggahan bersamaan, pembersihan cache, dan permintaan yang tidak wajar. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const base = mkdtempSync(join(tmpdir(), 'wastra-server-')), free = createServer().listen(0, '127.0.0.1');
await once(free, 'listening');
const PORT = String((free.address() as AddressInfo).port), at = `http://127.0.0.1:${PORT}`;
free.close();
const app = spawn(process.execPath, ['server/index.ts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, PORT, EDITOR_WORKSPACE: base, WASTRA_SETTINGS: join(base, 'atur.json') } });
let log = '';
for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { log += d; });
before(async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(`${at}/api/hello`)).ok) return; } catch { await new Promise((r) => setTimeout(r, 100)); } } throw new Error(log); });
after(() => { app.kill(); });

test('dua unggahan bernama sama yang bersamaan tidak saling mencampur isinya', async () => {
  const send = async (letter: string) => {
    let sent = 0;
    const body = new ReadableStream({ async pull(c) { if (sent++ === 40) return c.close(); await new Promise((r) => setTimeout(r, 5)); c.enqueue(new TextEncoder().encode(letter.repeat(20_000))); } });
    // Isinya bukan video sungguhan, jadi ditolak sesudah tersimpan; yang diperiksa filenya.
    await fetch(`${at}/api/media/upload?name=liburan.mp4`, { method: 'PUT', body, duplex: 'half' } as RequestInit).then((r) => r.text());
  };
  await Promise.all([send('a'), send('b')]);
  const files = readdirSync(join(base, 'uploads')).map((f) => readFileSync(join(base, 'uploads', f), 'utf8'));
  assert.deepEqual(files.map((f) => [f.length, new Set(f).size]), [[800_000, 1], [800_000, 1]]);
});
test('membersihkan cache juga membuang folder kerja yang tertinggal, dan melewati file yang sedang dipakai', async () => {
  const cache = join(base, 'render-cache');
  for (const d of ['prj_abc123.paket', 'turunan-1700000000000']) { mkdirSync(join(cache, d, 'isi'), { recursive: true }); writeFileSync(join(cache, d, 'isi', 'a.mp4'), 'x'.repeat(1000)); }
  writeFileSync(join(cache, `${'a'.repeat(24)}.mp4`), 'x'.repeat(500));
  writeFileSync(join(cache, 'milik-orang-lain.txt'), 'x');
  // Gambar pembantu, sampul, dan foto tur juga sementara, dan paling banyak memakan tempat.
  for (const f of [`${'b'.repeat(20)}.lut`, `sampul-${'c'.repeat(20)}.png`, `tur-${'d'.repeat(20)}-7680.webp`]) writeFileSync(join(cache, 'img', f), 'x'.repeat(1000));
  writeFileSync(join(cache, 'img', 'catatan.txt'), 'x');
  const before = (await (await fetch(`${at}/api/health`)).json() as { cacheBytes: number }).cacheBytes;
  assert.ok(before >= 3500, `yang ditampilkan: ${before}`);
  const r = await fetch(`${at}/api/cache/clear`, { method: 'POST' }), b = await r.json() as { freed: number; error?: string };
  assert.equal(r.status, 200, b.error);
  assert.equal(b.freed, 5500);
  assert.deepEqual(readdirSync(join(cache, 'img')), ['catatan.txt']);
  assert.deepEqual(readdirSync(cache).sort(), ['img', 'milik-orang-lain.txt']);
});
test('alamat yang rusak dijawab dengan kalimat biasa', async () => {
  const r = await fetch(`${at}/api/projects/%E0%A4%A`), b = await r.json() as { error: string };
  assert.equal(r.status, 400);
  assert.ok(!/malformed/i.test(b.error), b.error);
});
