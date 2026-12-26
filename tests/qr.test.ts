/** Kode QR: dibuat, dibetulkan bila rusak, dan benar-benar terbaca dari gambar hasil ekspor. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyOps, type OpInput } from '../shared/ops.ts';
import { phoneOf, qrFields, qrOf, qrText, qrWarnings, readQr, type QrFields } from '../shared/qr.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-qr-'));
const { gpu } = await import('../server/lib/gpu.ts'), store = await import('../server/lib/store.ts'), { checkQr } = await import('../server/features/qr.ts');
const { opencl } = await gpu();

test('semua ukuran dan jenis isi terbaca kembali tanpa kesalahan', () => {
  const seen = new Set<number>();
  for (const n of [1, 9, 25, 47, 80, 130, 210, 330, 480, 640, 900, 1300, 1900, 2331]) for (const s of ['7'.repeat(n), 'WASTRA-360: '.repeat(200).slice(0, n), 'Buka tiap hari, 08.00. '.repeat(120).slice(0, n)]) {
    const q = qrOf(s), r = readQr(q.dark, q.size);
    seen.add(q.version); assert.equal(q.size, q.version * 4 + 17); assert.notEqual(q.level, 'L');
    assert.deepEqual([r?.text, r?.fixed], [s, 0], `versi ${q.version}`);
  }
  assert.ok(seen.size > 20 && seen.has(1) && seen.has(40));
  const utf = 'Gua Pindul ☕ é 你好'; assert.equal(readQr(qrOf(utf).dark, qrOf(utf).size)!.text, utf);
  assert.throws(() => qrOf('')); assert.throws(() => qrOf('x'.repeat(2400)), /terlalu panjang/);
  // Pola ini sudah dibaca oleh pembaca lain (OpenCV 5.1), jadi perubahan apa pun pada pembuatnya harus diperiksa ulang dengan cara itu.
  const q = qrOf('https://wa.me/6281234567890?text=Halo%2C%20saya%20mau%20pesan');
  assert.equal(createHash('sha1').update(q.dark).digest('hex').slice(0, 12), '5ea09a66bbfb');
});

test('bagian yang rusak dibetulkan sampai batasnya, lebih dari itu ditolak dan bukan salah baca', () => {
  const text = 'https://desawisatasukamaju.id/pesan', q = qrOf(text), hurt = (from: number, side: number) => { const d = q.dark.slice(); for (let y = from; y < from + side; y++) for (let x = from; x < from + side; x++) d[y * q.size + x]! ^= 1; return d; };
  const some = readQr(hurt(12, 6), q.size)!; assert.equal(some.text, text); assert.ok(some.fixed > 2 && some.fixed <= some.room);
  assert.equal(readQr(hurt(9, 18), q.size), null);
  assert.equal(readQr(new Uint8Array(21 * 21), 21), null); assert.equal(readQr(q.dark, 22), null);
});

test('isian menjadi teks kode, dan bisa dibaca kembali menjadi isian', () => {
  assert.deepEqual(['0812-3456-7890', '+62 812 3456 7890', '81234567890', '0062812345678'].map(phoneOf), ['6281234567890', '6281234567890', '6281234567890', '62812345678']);
  assert.equal(qrText({ kind: 'link', main: ' instagram.com/desa ', extra: '' }), 'https://instagram.com/desa');
  assert.equal(qrText({ kind: 'wa', main: '0812 3456 7890', extra: 'Halo & salam' }), 'https://wa.me/6281234567890?text=Halo%20%26%20salam');
  assert.equal(qrText({ kind: 'wifi', main: 'Kopi;Kita', extra: 'a:b,"c"\\' }), 'WIFI:T:WPA;S:Kopi\\;Kita;P:a\\:b\\,\\"c\\"\\\\;;');
  assert.equal(qrText({ kind: 'wifi', main: 'Bebas', extra: '' }), 'WIFI:T:nopass;S:Bebas;;');
  assert.equal(qrText({ kind: 'lokasi', main: '-7.2048, 109.9061', extra: '' }), 'https://www.google.com/maps/search/?api=1&query=-7.2048%2C109.9061');
  for (const v of [{ kind: 'wifi', main: 'Kopi;Kita', extra: 'a:b,"c"\\' }, { kind: 'wa', main: '+6281234567890', extra: 'Halo & salam, 100%' }, { kind: 'lokasi', main: 'Dieng Kulon', extra: '' }, { kind: 'telepon', main: '+62281234', extra: '' }, { kind: 'teks', main: 'Diskon: 10%', extra: '' }, { kind: 'link', main: 'https://a.id/b?c=d', extra: '' }] as QrFields[]) assert.deepEqual(qrFields(qrText(v)), v);
  assert.equal(qrText({ kind: 'wa', main: '12', extra: '' }), ''); assert.equal(qrFields('https://wa.me/62812?text=%E0%A4%A').kind, 'link');
});

test('peringatan ukuran, warna, dan lama tampil', () => {
  const good = { code: 'https://a.id', width: 0.3, height: 0.3, duration: 8, fill: '#14171a', motifColor: '#ffffff', opacity: 1 };
  assert.deepEqual(qrWarnings(good), []);
  assert.match(qrWarnings({ ...good, width: 0.1 })[0]!, /kecil/); assert.match(qrWarnings({ ...good, fill: '#ffffff', motifColor: '#000000' })[0]!, /lebih gelap/);
  assert.match(qrWarnings({ ...good, fill: '#888888', motifColor: '#cccccc' })[0]!, /mirip/); assert.match(qrWarnings({ ...good, duration: 2 })[0]!, /5 detik/); assert.match(qrWarnings({ ...good, code: '' })[0]!, /kosong/);
});

test('kode terbaca dari gambar hasil ekspor, dan yang tertutup ketahuan', { skip: !opencl && 'butuh OpenCL' }, async () => {
  const { project: p } = store.addProject('qr'), code = 'https://wa.me/6281234567890?text=Halo%2C%20mau%20pesan', add = (id: string, look = {}): OpInput => ({ op: 'overlay.add', overlay: { id, type: 'shape', shape: 'qr', code, start: 0, duration: 8, x: 0.3, y: 0.5, width: 0.32, height: 0.32, fill: '#14171a', motifColor: '#ffffff', ...look } });
  const check = async (ops: OpInput[], id: string) => { const next = applyOps(p, ops, store.findMedia); store.editProject(p.id, ops, 'uji'); const r = await checkQr(p.id, next, next.overlays.find((o) => o.id === id) as never); store.stepHistory(p.id, 'undo', 'uji'); return r; };
  for (const look of [{}, { width: 0.24, height: 0.24 }, { rotation: 13 }, { fill: '#5a1a2b', motifColor: '#f6efe2', radius: 0.1, shadow: true }]) { const r = await check([add('q', look)], 'q'); assert.deepEqual([r.ok, r.problem, r.damage], [true, null, 0], JSON.stringify(look)); }
  const cover: OpInput = { op: 'overlay.add', overlay: { id: 'k', type: 'shape', shape: 'rect', start: 0, duration: 8, x: 0.3, y: 0.5, width: 0.2, height: 0.2, fill: '#808080' } };
  assert.match((await check([add('q'), cover], 'q')).problem!, /tidak terbaca/);
  assert.match((await check([add('q', { x: 0.02 })], 'q')).problem!, /keluar dari layar/);
  assert.match((await check([add('q', { fill: '#dddddd' })], 'q')).problem!, /tidak terbaca/);
});
