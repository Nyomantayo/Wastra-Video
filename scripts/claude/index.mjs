/**
 * Isi ekstensi Claude Desktop (Wastra-Video.mcpb): meneruskan pesan MCP dari stdin ke Wastra Video yang sedang menyala.
 * Alat dan jawabannya selalu dari aplikasinya sendiri, jadi ekstensi ini tidak perlu dibuat ulang setiap kali aplikasi berubah.
 * Claude Desktop biasanya dibuka lebih dulu daripada aplikasinya. Selama belum menyala, daftar alat diambil dari alat.json.
 *
 * Berjalan di Node.js bawaan Claude Desktop, jadi hanya memakai modul bawaan Node.
 */
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createInterface } from 'node:readline';

const HOST = '127.0.0.1', OFF = 'Wastra Video is not running. Ask the user to start it: double-click start.bat in the Wastra Video folder (or "Wastra Video" in the ready-made package), keep the black window open, then try again.';
const LOST = 'The connection to Wastra Video was lost while it was working. The edit may or may not have been made: make sure the app is running, then check with get_project before repeating it.';
/** start.bat memakai port kosong pertama dari sepuluh ini. */
const PORTS = Array.from({ length: 10 }, (_, i) => (Number(process.env.PORT) || 3600) + i);
const saved = JSON.parse(readFileSync(new URL('./alat.json', import.meta.url), 'utf8'));

// stdout khusus untuk protokol.
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

// ---------- mencari aplikasinya ----------
function isWastra(port, ms) {
  return new Promise((done) => {
    const r = request({ host: HOST, port, path: '/api/hello', timeout: ms }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (s) => { if (text.length < 10_000) text += s; }).on('error', () => done(false));
      res.on('end', () => { try { done(JSON.parse(text).app === 'wastra-video'); } catch { done(false); } });
    });
    r.on('timeout', () => r.destroy()).on('error', () => done(false)).on('close', () => done(false)).end();
  });
}
let port = 0;
async function find() {
  if (port && await isWastra(port, 5000)) return port;
  const found = await Promise.all(PORTS.map((p) => isWastra(p, 3000)));
  return (port = PORTS[found.indexOf(true)] ?? 0);
}

// ---------- meneruskan ----------
let version = '';
const working = new Map();
/** Jawabannya JSON biasa atau aliran kejadian (kabar kemajuan, lalu hasilnya). Tanpa batas waktu: ekspor dan voice over bisa lama. */
function forward(message, to) {
  return new Promise((done, fail) => {
    const body = JSON.stringify(message);
    const r = request({ host: HOST, port: to, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': Buffer.byteLength(body), ...(version ? { 'mcp-protocol-version': version } : {}) } }, (res) => {
      const stream = /event-stream/.test(res.headers['content-type'] ?? '');
      let text = '', answered = false;
      const pass = (json) => {
        const m = JSON.parse(json);
        if (m.method === undefined) { answered = true; m.id = message.id; if (message.method === 'initialize' && m.result) version = m.result.protocolVersion; }
        say(m);
      };
      const event = (block) => { const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n'); if (data) pass(data); };
      res.setEncoding('utf8').on('data', (s) => {
        text += s;
        if (!stream) return;
        const blocks = text.split(/\r?\n\r?\n/);
        text = blocks.pop();
        try { blocks.forEach(event); } catch (e) { fail(e); r.destroy(); }
      }).on('error', fail).on('end', () => {
        try { if (text.trim()) (stream ? event : pass)(text); } catch (e) { return fail(e); }
        if (answered) done(); else fail(new Error('no answer'));
      });
    });
    working.set(message.id, r);
    r.on('error', fail).on('close', () => fail(new Error('closed'))).end(body);
  });
}

/** Jawaban selama aplikasinya belum menyala. */
function offline({ id, method, params }) {
  const result = (value) => say({ jsonrpc: '2.0', id, result: value });
  if (method === 'initialize') {
    version = saved.versions.includes(params?.protocolVersion) ? params.protocolVersion : saved.versions[0];
    return result({ ...saved.initialize, protocolVersion: version });
  }
  if (method === 'ping') return result({});
  if (method === 'tools/call') return result({ content: [{ type: 'text', text: OFF }], isError: true });
  if (saved.lists[method]) return result(saved.lists[method]);
  say({ jsonrpc: '2.0', id, error: Object.hasOwn(saved.known, method) ? { code: -32000, message: OFF } : { code: -32601, message: 'Method not found' } });
}

async function handle(message) {
  if (message.method === 'notifications/cancelled') { const r = working.get(message.params?.requestId); working.delete(message.params?.requestId); return void r?.destroy(); }
  // Kabar lain dan jawaban dari Claude tidak perlu diteruskan: aplikasinya melayani tiap permintaan secara terpisah.
  if (message.method === undefined || message.id === undefined) return;
  const to = await find();
  if (!to) return offline(message);
  try { await forward(message, to); } catch {
    if (!working.has(message.id)) return; // dibatalkan
    if (message.method === 'tools/call') say({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: LOST }], isError: true } });
    else say({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: LOST } });
  } finally { working.delete(message.id); }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return say({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  void handle(message);
}).on('close', () => process.exit(0));
