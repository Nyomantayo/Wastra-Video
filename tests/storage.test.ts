/** Mengganti tempat penyimpanan: penyalinan, pembatalan, drive yang hilang, dan salinan lama. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { Media } from '../shared/project.ts';

const base = mkdtempSync(join(tmpdir(), 'wastra-simpan-')), A = join(base, 'awal'), settings = join(base, 'atur.json');
delete process.env.EDITOR_WORKSPACE;
process.env.WASTRA_SETTINGS = settings;
mkdirSync(A);
writeFileSync(settings, JSON.stringify({ path: A }));
const paths = await import('../server/lib/paths.ts'), store = await import('../server/lib/store.ts'), s = await import('../server/lib/storage.ts');
const { filterPath } = await import('../server/lib/ffmpeg.ts'), { addTour, getTour } = await import('../server/lib/tours.ts');

const wait = async () => { for (let i = 0; i < 400; i++) { const x = await s.storageStatus(); if (!x.moving) return x; await new Promise((r) => setTimeout(r, 10)); } throw new Error('tidak selesai'); };
const video = join(A, 'uploads', 'rekaman, uji.mp4'), outside = join(base, 'di-luar.mp4');
writeFileSync(video, Buffer.alloc(3_000_000, 7));
writeFileSync(outside, 'x');
const media = (id: string, path: string) => ({ id, name: id, path, kind: 'video', size: statSync(path).size, createdAt: '2026-01-01', status: 'ready' }) as unknown as Media;
store.saveMedia(media('med_a', video));
store.saveMedia(media('med_b', outside));
const project = store.addProject('Liburan').project, tour = addTour('Desa');

test('alamat file di dalam folder dicatat relatif, yang di luar tetap utuh', () => {
  const saved = JSON.parse(readFileSync(join(A, 'media.json'), 'utf8')) as Media[];
  assert.deepEqual(saved.map((m) => m.path), ['uploads/rekaman, uji.mp4', outside]);
});
test('alamat di teks filter FFmpeg aman untuk drive lain dan tanda baca', () => {
  assert.equal(filterPath('D:\\Wastra Video\\a.cube'), 'D\\\\:/Wastra Video/a.cube');
  assert.equal(filterPath("D:/a,b[1]/it's;x.cube"), "D\\\\:/a\\,b\\[1\\]/it\\\\\\'s\\;x.cube");
});
test('ROOT memakai huruf drive yang sama dengan alamat modul', () => {
  assert.equal(pathToFileURL(join(paths.ROOT, 'server', 'index.ts')).href, new URL('../server/index.ts', import.meta.url).href);
});
test('folder yang tidak cocok ditolak dengan alasan', async () => {
  await assert.rejects(s.inspect('video'), /alamat folder yang lengkap/);
  await assert.rejects(s.inspect(join(paths.ROOT, 'server')), /bagian dari aplikasi/);
  await assert.rejects(s.inspect(join(A, 'dalam')), /bagian dari aplikasi/);
  await assert.rejects(s.inspect(outside), /bukan folder/);
  assert.equal((await s.inspect(A)).state, 'same');
  assert.equal((await s.inspect(`"${join(base, 'baru')}"`)).path, join(base, 'baru'));
  assert.equal((await s.inspect(parse(base).root)).path, join(parse(base).root, 'Wastra Video'));
  // Folder yang sudah berisi file lain tidak dicampur.
  assert.equal((await s.inspect(base)).path, join(base, 'Wastra Video'));
});
test('dibatalkan: tetap di tempat lama dan tidak meninggalkan sisa', async () => {
  const to = join(base, 'batal');
  await s.startMove(to);
  assert.throws(() => s.guardStorage('POST', '/api/projects'), /sedang dipindahkan/);
  assert.doesNotThrow(() => s.guardStorage('GET', '/api/projects'));
  await assert.rejects(s.startMove(join(base, 'lain')), /masih berjalan/);
  s.cancelMove();
  const now = await wait();
  assert.equal(now.path, A);
  assert.equal(now.error, null);
  assert.ok(!existsSync(to));
});
test('gagal di tengah: data lama tetap dipakai dan alasannya disampaikan', async () => {
  const to = join(base, 'gagal');
  mkdirSync(to);
  writeFileSync(join(to, '.wastra-belum-selesai'), '');
  writeFileSync(join(to, 'asing.txt'), 'milik orang lain');
  await s.startMove(to);
  const now = await wait();
  assert.equal(now.path, A);
  assert.match(now.error!, /tetap aman di tempat semula.*asing\.txt/);
  assert.ok(existsSync(join(to, 'asing.txt')) && !existsSync(join(to, 'uploads')));
});
test('pindah: data terbaca dari tempat baru, salinan lama masih utuh', async () => {
  const to = join(base, 'Wastra Video');
  writeFileSync(join(A, 'render-cache', `${'a'.repeat(24)}.mp4`), 'potongan');
  mkdirSync(join(A, 'render-cache', 'img'), { recursive: true });
  for (const f of [`${'b'.repeat(20)}.lut`, `${'c'.repeat(20)}.png`, `tur-${'d'.repeat(20)}-4096.webp`]) writeFileSync(join(A, 'render-cache', 'img', f), 'pembantu');
  await s.startMove(to);
  const now = await wait();
  assert.equal(now.error, null);
  assert.equal(now.path, to);
  assert.equal(store.getMedia('med_a').path, join(to, 'uploads', 'rekaman, uji.mp4'));
  assert.equal(store.getMedia('med_b').path, outside);
  assert.equal(store.getProject(project.id).project.name, 'Liburan');
  assert.equal(getTour(tour.id).name, 'Desa'); assert.ok(existsSync(join(to, 'tours', `${tour.id}.json`)));
  assert.ok(readFileSync(store.getMedia('med_a').path).equals(readFileSync(video)));
  assert.ok(Math.abs(statSync(store.getMedia('med_a').path).mtimeMs - statSync(video).mtimeMs) < 2);
  assert.ok(!existsSync(join(to, '.wastra-belum-selesai')) && !existsSync(join(to, 'render-cache', `${'a'.repeat(24)}.mp4`)));
  assert.equal(JSON.parse(readFileSync(settings, 'utf8')).path, to);
  assert.deepEqual(now.old.map((o) => [o.path, o.exists]), [[A, true]]);
  // Perubahan setelah pindah hanya masuk ke tempat baru.
  store.editProject(project.id, [{ op: 'project.update', name: 'Liburan 2' }]);
  assert.match(readFileSync(join(A, 'projects', `${project.id}.json`), 'utf8'), /"Liburan"/);
  await assert.rejects(s.inspect(A), /salinan lama/);
});
test('salinan lama: hanya file yang sudah tersalin yang dihapus', () => {
  writeFileSync(join(A, 'inbox', 'baru-ditaruh.mp4'), 'milik pengguna');
  assert.throws(() => s.removeOld(base), /tidak tercatat/);
  const r = s.removeOld(A);
  assert.equal(r.kept, 1);
  assert.ok(r.freed > 3_000_000);
  assert.ok(existsSync(join(A, 'inbox', 'baru-ditaruh.mp4')) && !existsSync(join(A, 'uploads')) && !existsSync(join(A, 'render-cache')) && !existsSync(join(A, 'tours')) && !existsSync(join(A, 'media.json')));
  assert.ok(existsSync(store.getMedia('med_a').path));
  assert.equal(JSON.parse(readFileSync(settings, 'utf8')).old.length, 0);
});
test('drive hilang: ditolak dengan jelas, tidak dibuat ulang, dan pulih saat kembali', async () => {
  const now = paths.WORKSPACE, away = `${now} (dicabut)`;
  renameSync(now, away);
  assert.throws(() => s.guardStorage('GET', '/api/projects'), /tidak ditemukan/);
  assert.doesNotThrow(() => s.guardStorage('GET', '/api/storage'));
  assert.equal((await s.storageStatus()).missing, true);
  assert.ok(!existsSync(now));
  await s.useExisting(away);
  assert.equal(paths.WORKSPACE, away);
  assert.equal(store.getProject(project.id).project.name, 'Liburan 2');
  assert.equal(store.getMedia('med_a').path, join(away, 'uploads', 'rekaman, uji.mp4'));
});
