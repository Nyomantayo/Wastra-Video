/** Media: file yang hilang, penggantian rekaman, dan impor satu folder. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const DIR = (process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-media-'))), SRC = mkdtempSync(join(tmpdir(), 'wastra-asli-'));
const { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { importFile } = await import('../server/media.ts'), store = await import('../server/lib/store.ts');
const { checkFiles, judge, locate, relink } = await import('../server/lib/relink.ts');
const { applyOps, createProject } = await import('../shared/ops.ts'), { fitRange } = await import('../shared/replace.ts');

const make = async (path: string, seconds: number, o: { size?: string; crf?: number } = {}) => { await ffmpeg({ args: ['-f', 'lavfi', '-i', `testsrc2=s=${o.size ?? '192x108'}:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=f=440:d=${seconds}`, '-c:v', 'libx264', '-crf', String(o.crf ?? 23), '-pix_fmt', 'yuv420p', '-c:a', 'aac', path] }); return path; };

test('rekaman yang dipindah ditandai hilang, ditemukan di folder barunya, lalu tersambung tanpa disiapkan ulang', async () => {
  const a = await importFile(await make(join(SRC, 'a.mp4'), 1), { wait: true }), b = await importFile(await make(join(SRC, 'b.mp4'), 1.5), { wait: true }), stamp = a.createdAt;
  const baru = join(SRC, 'pindah', 'dalam');
  mkdirSync(baru, { recursive: true });
  renameSync(a.path, join(baru, 'ganti nama.mp4'));
  renameSync(b.path, join(baru, 'b.mp4'));
  await checkFiles();
  assert.ok(store.getMedia(a.id).missing && store.getMedia(b.id).missing);
  store.writeMedia();
  assert.ok(!readFileSync(join(DIR, 'media.json'), 'utf8').includes('missing'), 'tanda hilang tidak disimpan');
  const hit = await locate(undefined, SRC);
  assert.deepEqual(hit.matches.map((m) => [m.id, m.verdict]).sort(), [[a.id, 'same'], [b.id, 'same']].sort());
  // Satu file ditunjuk: yang lain di folder yang sama ikut ditawarkan.
  const one = await locate(a.id, join(baru, 'ganti nama.mp4'));
  assert.deepEqual([one.matches[0]!.id, one.matches.length, one.left.length], [a.id, 2, 0]);
  for (const m of hit.matches) await relink(m.id, m.path);
  assert.ok(!store.getMedia(a.id).missing && existsSync(store.getMedia(a.id).path));
  assert.equal(store.getMedia(a.id).createdAt, stamp, 'preview tidak dibuat ulang');
});

test('file yang salah ditolak dengan alasannya, hasil kompres ulang diterima dan disiapkan ulang', async () => {
  const m = await importFile(await make(join(SRC, 'c.mp4'), 1), { wait: true }), lain = await make(join(SRC, 'lain.mp4'), 2), kecil = await make(join(SRC, 'c-kecil.mp4'), 1, { crf: 40 });
  assert.equal((await judge(m, lain)).verdict, 'different');
  await assert.rejects(relink(m.id, lain), /panjangnya 2,0 detik, yang lama 1,0/);
  assert.equal((await judge(m, kecil)).verdict, 'similar');
  const next = await relink(m.id, kecil);
  assert.equal(next.id, m.id);
  for (let i = 0; i < 100 && store.getMedia(m.id).status === 'processing'; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(store.getMedia(m.id).status, 'ready');
});

test('rekaman hilang yang ditambahkan lagi dari tempat lain memulihkan media lamanya', async () => {
  const m = await importFile(await make(join(SRC, 'd.mp4'), 1), { wait: true }), to = join(SRC, 'pindah', 'd.mp4');
  renameSync(m.path, to);
  const again = await importFile(to);
  assert.deepEqual([again.id, again.path], [m.id, to]);
  // Salinan yang aslinya masih ada tetap menjadi media sendiri.
  mkdirSync(join(SRC, 'salinan'));
  copyFileSync(to, join(SRC, 'salinan', 'd.mp4'));
  assert.notEqual((await importFile(join(SRC, 'salinan', 'd.mp4'), { wait: true })).id, m.id);
});

const ready = async (id: string) => { for (let i = 0; i < 200 && store.getMedia(id).status === 'processing'; i++) await new Promise((r) => setTimeout(r, 50)); return store.getMedia(id); };
test('media yang dihapus selagi disiapkan tidak muncul lagi', async () => {
  const path = await make(join(SRC, 'batal.mp4'), 3), m = await importFile(path);
  store.removeMedia(m.id);
  // Media berikutnya baru disiapkan sesudah yang tadi selesai.
  await importFile(await make(join(SRC, 'sesudah.mp4'), 1), { wait: true });
  assert.equal(store.findMedia(m.id), undefined);
  assert.ok(!readFileSync(join(DIR, 'media.json'), 'utf8').includes(m.id));
});
test('menyiapkan ulang media yang sudah diganti namanya tidak mengubah jenisnya', async () => {
  const gif = join(SRC, 'stiker.gif'), pano = join(SRC, 'beku.png');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=96x96:r=10:d=1', gif] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1920x960', '-frames:v', '1', pano] });
  const a = await importFile(gif, { wait: true }), b = await importFile(pano, { is360: true, wait: true });
  assert.ok(a.kind === 'image' && a.anim && b.is360);
  for (const m of [a, b]) { store.saveMedia(Object.assign(m, { name: 'Nama baru' })); await importFile(m.path, { name: m.name, force: true, id: m.id, wait: true }); }
  const [x, y] = [await ready(a.id), await ready(b.id)];
  assert.deepEqual([x.kind, !!x.anim, x.name], ['image', true, 'Nama baru']);
  assert.ok(y.is360, 'foto 360 dari frame yang dibekukan tetap 360');
  const moved = join(SRC, 'pindah-beku.png');
  renameSync(pano, moved);
  assert.equal((await judge(y, moved)).verdict, 'same');
});

const media = (id: string, duration: number, o: object = {}) => ({ id, kind: 'video' as const, duration, is360: false, status: 'ready' as const, hasAudio: true, ...o });
const list = [media('lama', 20), media('panjang', 30), media('sedang', 12), media('pendek', 3), media('bola', 30, { is360: true, kind: 'equirect' }), media('foto', 0, { kind: 'image', hasAudio: false }), media('lagu', 60, { kind: 'audio' })], cari = (id: string) => list.find((m) => m.id === id);

test('bagian yang dipakai di rekaman pengganti', () => {
  assert.deepEqual(fitRange(5, 9, 30), { from: 5, to: 9, shift: 0 });
  assert.deepEqual(fitRange(10, 14, 12), { from: 8, to: 12, shift: -2 });
  assert.deepEqual(fitRange(10, 14, 3), { from: 0, to: 3, shift: -10 });
});

test('ganti rekaman: potongan, warna, efek, dan titik waktunya ikut', () => {
  const p = applyOps(createProject('uji'), [
    { op: 'clip.add', clip: { id: 'k1', mediaId: 'lama', in: 10, out: 14, grade: { saturation: 1.4 }, camera: [{ t: 10, yaw: 0, pitch: 0, fov: 100 }, { t: 13, yaw: 10, pitch: 0, fov: 60 }], volumeKeys: [{ t: 11, v: 0.5 }], masks: [{ id: 'm', from: 11, to: 12, keys: [{ t: 11, yaw: 0, pitch: 0 }] }] } },
    { op: 'clip.add', clip: { id: 'k2', mediaId: 'lama', in: 2, out: 4 } },
    { op: 'marker.add', marker: { id: 'p', t: 5 } },
  ], cari);
  const one = applyOps(p, [{ op: 'clip.replace', id: 'k1', mediaId: 'sedang' }], cari), k = one.clips[0]!;
  assert.deepEqual([k.mediaId, k.in, k.out, k.grade.saturation], ['sedang', 8, 12, 1.4]);
  assert.deepEqual([k.camera.map((x) => x.t), k.volumeKeys[0]!.t, k.masks[0]!.from, k.masks[0]!.keys[0]!.t], [[8, 11], 9, 9, 9]);
  assert.equal(one.clips[1]!.mediaId, 'lama');
  // Rekaman yang terlalu pendek memendekkan klipnya, dan yang sesudahnya ikut merapat.
  const all = applyOps(p, [{ op: 'media.replace', from: 'lama', to: 'pendek', ripple: true }], cari);
  assert.deepEqual(all.clips.map((c) => [c.mediaId, c.in, c.out]), [['pendek', 0, 3], ['pendek', 1, 3]]);
  assert.equal(all.markers[0]!.t, 4);
  const bola = applyOps(p, [{ op: 'clip.replace', id: 'k1', mediaId: 'bola' }], cari).clips[0]!;
  assert.deepEqual([bola.camera, bola.masks], [[], []]);
  assert.equal(applyOps(p, [{ op: 'clip.replace', id: 'k1', mediaId: 'foto' }], cari).clips[0]!.out, 14);
  // Foto tidak punya kecepatan, tetapi panjang dan gerak zoomnya di timeline tetap sama.
  const cepat = applyOps(p, [{ op: 'clip.update', id: 'k1', patch: { speed: 2 } }], cari), foto = applyOps(cepat, [{ op: 'clip.replace', id: 'k1', mediaId: 'foto' }], cari).clips[0]!;
  assert.deepEqual([foto.speed, foto.in, foto.out, foto.camera.map((x) => x.t)], [1, 10, 12, [10, 11.5]]);
  assert.throws(() => applyOps(p, [{ op: 'media.replace', from: 'lama', to: 'lagu' }], cari), /hanya berisi suara/);
});

test('deretan foto menjadi timelapse dengan panjang dan urutan yang benar', async () => {
  const { sequences, timelapse } = await import('../server/lib/timelapse.ts'), { listJobs } = await import('../server/lib/jobs.ts'), foto = join(SRC, 'foto');
  mkdirSync(foto);
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=black:s=96x64:r=10:d=2,format=yuvj420p,geq=lum=\'10+N*10\':cb=128:cr=128', '-start_number', '1', join(foto, 'IMG_%d.jpg')] });
  const paths = Array.from({ length: 20 }, (_, i) => join(foto, `IMG_${i + 1}.jpg`)).reverse(), [s] = sequences([...paths, join(foto, 'lain.jpg')]);
  assert.deepEqual([s!.count, s!.first, s!.last], [20, 'IMG_1.jpg', 'IMG_20.jpg'], 'IMG_10 sesudah IMG_9');
  assert.equal(sequences(paths.slice(0, 3)).length, 0);
  const job = await timelapse(paths, { rate: 10, name: 'Uji' });
  while (!['done', 'error'].includes(job.status)) await new Promise((r) => setTimeout(r, 50));
  assert.equal(job.status, 'done', listJobs()[0]!.error);
  const m = store.getMedia(job.mediaId!), px: Buffer[] = [];
  assert.deepEqual([m.fps, m.width, m.height, Math.round(m.duration * 100) / 100], [30, 96, 64, 2]);
  await ffmpeg({ args: ['-i', m.path, '-vf', 'fps=10', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], onStdout: (c) => px.push(c) });
  const all = Buffer.concat(px), light = Array.from({ length: 20 }, (_, i) => all[i * 96 * 64 + 3000]!);
  assert.ok(light.every((v, i) => !i || v > light[i - 1]!), `urutan: ${light}`);
  // Satu foto tidak terbaca di tengah jalan: tidak boleh ada video setengah jadi yang tertinggal di folder data. Fotonya berat supaya FFmpeg sudah mulai menulis.
  const berat = join(SRC, 'berat');
  mkdirSync(join(berat, 'B_17.jpg'), { recursive: true });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', "nullsrc=s=1280x720:r=16:d=1,geq='random(1)*255':128:128,format=yuvj420p", '-q:v', '1', '-start_number', '1', join(berat, 'B_%d.jpg')] });
  const bad = await timelapse(Array.from({ length: 17 }, (_, i) => join(berat, `B_${i + 1}.jpg`)), { rate: 1, name: 'Gagal' });
  while (!['done', 'error'].includes(bad.status)) await new Promise((r) => setTimeout(r, 50));
  assert.equal(bad.status, 'error');
  assert.deepEqual(readdirSync(join(DIR, 'uploads')).filter((f) => f.startsWith('Gagal')), []);
});

test('sisip menggeser yang sesudahnya, timpa membiarkan sisanya di tempat', async () => {
  const { insertOps, overwriteOps } = await import('../shared/insert.ts'), { layoutClips } = await import('../shared/timeline.ts');
  const k = (id: string, from: number, to: number, transition = 0) => ({ op: 'clip.add' as const, clip: { id, mediaId: 'lama', in: from, out: to, ...(transition && { transition: { type: 'dissolve' as const, duration: transition } }) } });
  const p = applyOps(createProject('uji'), [k('a', 0, 5), k('b', 5, 10), k('c', 10, 15, 1), { op: 'marker.add', marker: { id: 'm', t: 12 } }], cari), baru = { mediaId: 'panjang', in: 20, out: 23 };
  const lihat = (q: typeof p) => layoutClips(q.clips).map((c) => `${c.clip.mediaId[0]}${c.clip.in.toFixed(1)}@${c.start.toFixed(1)}-${c.end.toFixed(1)}`).join(' ');
  assert.equal(lihat(p), 'l0.0@0.0-5.0 l5.0@5.0-10.0 l10.0@9.0-14.0');
  const s = applyOps(p, insertOps(p, 2, baru, 'x'), cari);
  assert.equal(lihat(s), 'l0.0@0.0-2.0 p20.0@2.0-5.0 l2.0@5.0-8.0 l5.0@8.0-13.0 l10.0@12.0-17.0');
  assert.equal(s.markers[0]!.t, 15);
  assert.equal(lihat(applyOps(p, insertOps(p, 5.02, baru, 'x'), cari)), 'l0.0@0.0-5.0 p20.0@5.0-8.0 l5.0@8.0-13.0 l10.0@12.0-17.0');
  const timpa = (t: number) => lihat(applyOps(p, overwriteOps(p, t, baru, 'x'), cari));
  assert.equal(timpa(1), 'l0.0@0.0-1.0 p20.0@1.0-4.0 l4.0@4.0-5.0 l5.0@5.0-10.0 l10.0@9.0-14.0', 'di dalam satu klip');
  assert.equal(timpa(3), 'l0.0@0.0-3.0 p20.0@3.0-6.0 l6.0@6.0-10.0 l10.0@9.0-14.0', 'melewati sambungan');
  assert.equal(timpa(5), 'l0.0@0.0-5.0 p20.0@5.0-8.0 l8.0@8.0-10.0 l10.0@9.0-14.0', 'tepat di sambungan');
  assert.equal(timpa(6), 'l0.0@0.0-5.0 l5.0@5.0-6.0 p20.0@6.0-9.0 l10.0@9.0-14.0', 'berakhir tepat di awal transisi');
  assert.equal(timpa(5.5), 'l0.0@0.0-5.0 l5.0@5.0-5.5 p20.0@5.5-8.5 l8.5@8.5-9.0 l10.0@9.0-14.0', 'sisanya terlalu pendek untuk transisi');
  assert.equal(timpa(9.5), 'l0.0@0.0-5.0 l5.0@5.0-9.5 p20.0@9.5-12.5 l13.5@12.5-14.0', 'mulai di tengah transisi');
  assert.equal(timpa(13), 'l0.0@0.0-5.0 l5.0@5.0-10.0 l10.0@9.0-13.0 p20.0@13.0-16.0', 'melewati akhir video');
  assert.equal(applyOps(p, overwriteOps(p, 3, baru, 'x'), cari).markers[0]!.t, 12);
});
