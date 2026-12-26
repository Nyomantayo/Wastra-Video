import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { makeExtension } from '../scripts/make-claude.ts';
import { handleMcpRequest } from '../server/mcp.ts';
import { FakeEditor } from './fake-editor.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'wastra-claude-')), box = path.join(dir, 'isi');
before(() => makeExtension(box, path.join(dir, 'tes.mcpb')), { timeout: 30_000 });
after(() => rmSync(dir, { recursive: true, force: true }));

type Result = { isError?: boolean; content: { type: string; text?: string }[] };
/** Menjalankan ekstensinya seperti Claude Desktop, dari berkas hasil kemasan. */
async function connect(port: number) {
  const client = new Client({ name: 'tes', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(box, 'index.mjs')], env: { ...process.env as Record<string, string>, PORT: String(port) }, stderr: 'ignore' }));
  return { client, call: async (name: string, args: Record<string, unknown> = {}, options = {}) => (await client.callTool({ name, arguments: args }, undefined, options)) as unknown as Result };
}
const listen = (server: Server, port = 0) => new Promise<number>((r) => { server.listen(port, '127.0.0.1', () => r((server.address() as AddressInfo).port)); });
const stop = (server: Server) => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
const hello = JSON.stringify({ app: 'wastra-video' });

test('ekstensi Claude: dibuka sebelum aplikasinya, lalu langsung bisa dipakai begitu aplikasinya menyala', async () => {
  const fake = await new FakeEditor().start();
  const front = () => createServer((q, s) => { if (q.url === '/api/hello') s.end(hello); else void handleMcpRequest(q, s, fake.url); });
  // Di luar jatah port acak Windows, supaya sepuluh port yang dicari ekstensinya tidak berisi aplikasi dari tes lain.
  let app = front();
  const port = 20_000 + Math.floor(Math.random() * 10_000), { client, call } = await connect(port);
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.length >= 30, `${tools.length} alat`);
    assert.match(client.getInstructions()!, /SOURCE time/);
    assert.equal((await client.listPrompts()).prompts[0]!.name, 'edit_skenario');
    const off = await call('get_overview');
    assert.ok(off.isError); assert.match(off.content[0]!.text!, /start\.bat/);
    await assert.rejects(client.readResource({ uri: 'editor360://guide' }), /start\.bat/);

    app = front();
    await listen(app, port);
    assert.match((await call('get_overview')).content[0]!.text!, /Editor ready/);
    assert.deepEqual((await client.listTools()).tools, tools);
    assert.match(JSON.stringify(await client.readResource({ uri: 'editor360://guide' })), /camera\.set/);
    // Aplikasinya dimatikan lalu dinyalakan lagi di port berikutnya, karena port lamanya dipakai program lain.
    await stop(app);
    const other = createServer((_, s) => s.end('program lain'));
    await listen(other, port);
    app = front();
    await listen(app, port + 1);
    try { assert.match((await call('get_overview')).content[0]!.text!, /Editor ready/); } finally { await stop(other); }
  } finally { await client.close(); await stop(app); fake.stop(); }
});

test('ekstensi Claude: kabar kemajuan, huruf yang terpotong, pembatalan, dan sambungan yang putus', async () => {
  let open = 0, closed = 0;
  const app = createServer((q, s) => {
    if (q.url === '/api/hello') return void s.end(hello);
    let body = '';
    q.on('data', (d) => { body += d; }).on('end', async () => {
      const m = JSON.parse(body) as { id: number; method: string; params: { name?: string; protocolVersion?: string; _meta?: { progressToken: number } } };
      if (m.method === 'initialize') return void s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } } }));
      s.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders();
      if (m.params.name === 'putus') return void setTimeout(() => s.destroy(), 50);
      if (m.params.name === 'lama') { open++; return void s.on('close', () => closed++); }
      const event = (o: object) => Buffer.from(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', ...o })}\n\n`);
      const all = Buffer.concat([event({ method: 'notifications/progress', params: { progressToken: m.params._meta!.progressToken, progress: 1, total: 2 } }), event({ id: m.id, result: { content: [{ type: 'text', text: 'pantai 🏖️ é' }] } })]);
      for (let i = 0; i < all.length; i += 7) { s.write(all.subarray(i, i + 7)); await new Promise((r) => setTimeout(r, 1)); }
      s.end();
    });
  });
  const { client, call } = await connect(await listen(app));
  try {
    const seen: number[] = [];
    assert.equal((await call('baik', {}, { onprogress: (p: { progress: number }) => seen.push(p.progress) })).content[0]!.text, 'pantai 🏖️ é');
    assert.deepEqual(seen, [1]);
    const lost = await call('putus');
    assert.ok(lost.isError); assert.match(lost.content[0]!.text!, /may or may not/);
    const stopper = new AbortController(), slow = call('lama', {}, { signal: stopper.signal });
    while (!open) await new Promise((r) => setTimeout(r, 10));
    stopper.abort();
    await assert.rejects(slow);
    for (let i = 0; i < 200 && !closed; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(closed, 1);
    assert.equal((await call('baik', {}, { onprogress: () => {} })).isError, undefined);
  } finally { await client.close(); await stop(app); }
});
