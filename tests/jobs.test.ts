import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enqueue, getJob, remaining } from '../server/lib/jobs.ts';

test('sisa waktu dihitung dari laju terakhir, bukan dari awal', () => {
  assert.equal(remaining([[0, 0]]), '');
  assert.equal(remaining([[0, 0.1], [5000, 0.2]]), '', 'terlalu singkat untuk ditebak');
  assert.equal(remaining([[0, 0], [60_000, 0.1], [70_000, 0.12], [100_000, 0.2]]), ' · sisa sekitar 5 menit');
  assert.equal(remaining([[0, 0.5], [1000, 0.9], [11_000, 0.95]]), ' · sisa kurang dari 1 menit');
  assert.equal(remaining([[0, 0.5], [20_000, 0.5]]), '', 'tidak bergerak');
});

test('analisis tidak menunggu ekspor yang lama; ekspor tetap satu per satu', async () => {
  let finish = () => {};
  const long = enqueue('export', 'lama', {}, () => new Promise<void>((r) => { finish = r; }));
  const second = enqueue('export', 'kedua', {}, async () => {}), quick = enqueue('analyze', 'cepat', {}, async () => ({ result: 1 }));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([long, second, quick].map((j) => getJob(j.id).status), ['running', 'queued', 'done']);
  finish();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(getJob(second.id).status, 'done');
});
