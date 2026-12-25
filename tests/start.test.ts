/** Aplikasi benar-benar dijalankan seperti lewat start.bat, dengan port dan folder sementara sendiri. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const freePort = () => new Promise<number>((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => res(port)); }); });

test('aplikasi menyala, lalu proyek bisa dibuat dan dibaca lagi', { timeout: 60_000 }, async () => {
  const base = mkdtempSync(join(tmpdir(), 'wastra-nyala-')), PORT = String(await freePort()), url = `http://127.0.0.1:${PORT}/api`;
  const app = spawn(process.execPath, ['server/index.ts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, PORT, EDITOR_WORKSPACE: base, WASTRA_SETTINGS: join(base, 'atur.json') } });
  let log = '';
  for (const s of [app.stdout, app.stderr]) s.on('data', (b) => (log += b));
  try {
    while (!log.includes('siap')) { assert.equal(app.exitCode, null, `aplikasi berhenti sendiri:\n${log}`); await new Promise((r) => setTimeout(r, 50)); }
    const health = await fetch(`${url}/health`);
    assert.equal(health.status, 200);
    const made = await fetch(`${url}/projects`, { method: 'POST', body: JSON.stringify({ name: 'Uji nyala' }) });
    assert.equal(made.status, 200, await made.clone().text());
    const { project } = await made.json() as { project: { id: string } };
    const read = await (await fetch(`${url}/projects/${project.id}`)).json() as { project: { name: string } };
    assert.equal(read.project.name, 'Uji nyala');
  } finally { app.kill(); }
});
