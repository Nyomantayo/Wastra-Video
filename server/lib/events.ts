import type { ServerResponse } from 'node:http';

const clients = new Set<ServerResponse>();
export function subscribe(res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.write(': ok\n\n');
  clients.add(res);
  res.on('close', () => clients.delete(res));
}
/** Tab yang dibekukan browser tidak membaca kiriman, dan semuanya menumpuk di memori sini. Diputus saja: begitu bangun, halamannya menyambung dan membaca ulang semuanya sendiri. */
const STUCK = 32e6;
const send = (msg: string) => { for (const c of clients) if (c.writableLength > STUCK) { clients.delete(c); c.destroy(); } else c.write(msg); };
export function publish(event: string, data: unknown): void {
  send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
setInterval(() => send(': ping\n\n'), 20000).unref();
