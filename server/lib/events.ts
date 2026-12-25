import type { ServerResponse } from 'node:http';

const clients = new Set<ServerResponse>();
export function subscribe(res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.write(': ok\n\n');
  clients.add(res);
  res.on('close', () => clients.delete(res));
}
export function publish(event: string, data: unknown): void {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000).unref();
