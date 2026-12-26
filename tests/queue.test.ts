import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alive } from '../web/src/state/queue.ts';

const o = (n: number) => ({ type: 'ops' as const, n }), undo = { type: 'undo' as const, n: 0 }, redo = { type: 'redo' as const, n: 0 };
const left = (...tasks: { type: 'ops' | 'undo' | 'redo'; n: number }[]) => alive(tasks).map((t) => t.n);

test('perubahan yang belum terkirim langsung hilang dari layar saat diurungkan', () => {
  assert.deepEqual(left(o(1), o(2)), [1, 2]);
  assert.deepEqual(left(o(1), o(2), undo), [1]);
  assert.deepEqual(left(o(1), o(2), undo, undo), []);
  assert.deepEqual(left(o(1), o(2), undo, undo, redo), [1]);
});
test('mengedit setelah mengurungkan membuang yang bisa diulangi', () => {
  assert.deepEqual(left(o(1), undo, o(2), redo), [2]);
});
test('mengurungkan yang sudah tersimpan tidak menyentuh perubahan sesudahnya', () => {
  assert.deepEqual(left(undo, o(1)), [1]);
  assert.deepEqual(left(redo, o(1), undo), []);
});
