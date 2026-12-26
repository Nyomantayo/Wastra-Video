/** Kabar ke halaman (SSE): halaman yang membeku tidak boleh membuat memori server terus membesar. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { publish, subscribe } from '../server/lib/events.ts';

test('halaman yang berhenti membaca diputus, halaman lain tetap menerima semuanya', async () => {
  const seen: ServerResponse[] = [], server = createServer((_, res) => { seen.push(res); subscribe(res); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const open = async () => { const s = connect((server.address() as AddressInfo).port, '127.0.0.1'); s.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'); await once(s, 'readable'); return s; };
  const frozen = await open(), busy = await open();
  let got = 0;
  busy.on('data', (d) => { got += d.length; });
  frozen.on('error', () => {});
  const big = 'x'.repeat(2e6);
  try {
  for (let i = 0; i < 100; i++) { publish('project', big); await new Promise((r) => setImmediate(r)); }
  for (let i = 0; i < 200 && got < 2e8; i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(got >= 2e8, `${got}`);
  assert.ok(seen[0]!.destroyed || seen[0]!.writableLength < 7e7, `${Math.round(seen[0]!.writableLength / 1e6)} MB tertahan`);
  } finally { frozen.destroy(); busy.destroy(); server.close(); server.closeAllConnections(); }
});
