/** Tur virtual dari foto 360: disimpan di sini, dilihat lewat halaman yang sama dengan hasilnya, lalu dibuat menjadi folder dan ZIP. */
import { body, on, sendFile } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { addTour, exportTour, getTour, listTours, removeTour, saveTour, tourFile, tourPhoto, widthsOf } from '../lib/tours.ts';

on('GET', '/api/tours', () => listTours());
on('POST', '/api/tours', async ({ req }) => addTour(String((await body(req)).name ?? '')));
on('GET', '/api/tours/:id', ({ p }) => getTour(p[0]!));
on('PUT', '/api/tours/:id', async ({ req, p }) => saveTour(p[0]!, await body(req)));
on('DELETE', '/api/tours/:id', ({ p }) => { removeTour(p[0]!); return { ok: true }; });
on('POST', '/api/tours/:id/export', ({ p }) => exportTour(p[0]!));
/** Foto satu tempat untuk layar penyusun. */
on('GET', '/api/tours/:id/photo/:place', async ({ req, res, p, q }) => {
  const t = getTour(p[0]!), place = t.places.find((x) => x.id === p[1]);
  if (!place) throw new UserError('Tempat tidak ditemukan', 404);
  const list = widthsOf(place, false), w = q.get('w') === 'kecil' ? list[0]! : list.at(-1)!;
  sendFile(req, res, await tourPhoto(place, w), { cache: 'private, max-age=0, must-revalidate' });
});
for (const at of ['/api/tours/:id/lihat/:file', '/api/tours/:id/lihat/:folder/:file']) on('GET', at, async ({ res, p }) => {
  const { type, data } = await tourFile(p[0]!, p.slice(1).join('/')), b = Buffer.from(data as Buffer);
  res.writeHead(200, { 'content-type': type, 'content-length': b.length, 'cache-control': 'no-cache' }); res.end(b);
});
