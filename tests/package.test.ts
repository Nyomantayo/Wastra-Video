/** Paket proyek: ZIP besar, memendekkan rekaman tanpa mengubah hasil, dan membuka paket di tempat kosong. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import type { Job, Media, Project } from '../shared/project.ts';

const TMP = mkdtempSync(join(tmpdir(), 'wastra-paket-'));
process.env.EDITOR_WORKSPACE = join(TMP, 'ws');
const { makeFolders } = await import('../server/lib/paths.ts');
makeFolders();
const { ZipReader, ZipWriter } = await import('../server/lib/zip.ts'), { ffmpeg, probe } = await import('../server/lib/ffmpeg.ts'), { getJob } = await import('../server/lib/jobs.ts');
const { importFile } = await import('../server/media.ts'), { plainError } = await import('../server/lib/errors.ts'), store = await import('../server/lib/store.ts'), pack = await import('../server/lib/package.ts');
const { ensureSlotMedia } = await import('../server/lib/contoh.ts'), { SLOT_MEDIA } = await import('../shared/slot.ts'), { matteFile } = await import('../server/lib/mediadata.ts'), { swapClip } = await import('../shared/replace.ts');
const { shiftSource, usedRange } = await import('../shared/pack.ts'), { createProject } = await import('../shared/ops.ts'), { AudioItem, Clip, Overlay } = await import('../shared/project.ts'), { layoutClips, toSourceTime } = await import('../shared/timeline.ts'), { cameraAt } = await import('../shared/camera.ts');
const settle = async (j: Job): Promise<Job> => { while (['queued', 'running'].includes(getJob(j.id).status)) await new Promise((r) => setTimeout(r, 25)); const d = getJob(j.id); assert.equal(d.status, 'done', d.error); return d; };

test('ZIP: isi, nama berhuruf non-Latin, dan file yang dikompres program lain', async () => {
  const file = join(TMP, 'a.zip'), big = join(TMP, 'isi.bin'), data = Buffer.alloc(3_000_000, 'wastra video ');
  writeFileSync(big, data);
  const w = await ZipWriter.create(file);
  await w.add('media/Pasar 市場.bin', { path: big });
  await w.add('kosong.txt', Buffer.alloc(0));
  await w.add('proyek.json', Buffer.from('{"a":1}'));
  await w.close();
  const r = await ZipReader.open(file);
  assert.deepEqual(r.entries.map((e) => [e.name, e.size]), [['media/Pasar 市場.bin', data.length], ['kosong.txt', 0], ['proyek.json', 7]]);
  await r.extract(r.entries[0]!, join(TMP, 'keluar.bin'));
  assert.ok(readFileSync(join(TMP, 'keluar.bin')).equals(data));
  assert.equal((await r.read(r.entries[2]!)).toString(), '{"a":1}');
  await r.close();
  const fd = openSync(file, 'r+'); writeSync(fd, 'X', 5000); closeSync(fd);
  const bad = await ZipReader.open(file);
  await assert.rejects(bad.extract(bad.entries[0]!, join(TMP, 'rusak.bin')), /rusak atau tidak lengkap/);
  await bad.close();
  // ZIP biasa: dikompres, tanpa ZIP64, seperti buatan program lain.
  const name = Buffer.from('proyek.json'), body = deflateRawSync('{"b":2}'), local = Buffer.alloc(30), dir = Buffer.alloc(46), end = Buffer.alloc(22), crc = crc32('{"b":2}');
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
  dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(7, 24); dir.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + body.length, 16);
  writeFileSync(join(TMP, 'lain-program.zip'), Buffer.concat([local, name, body, dir, name, end]));
  const other = await ZipReader.open(join(TMP, 'lain-program.zip'));
  assert.equal((await other.read(other.entries[0]!)).toString(), '{"b":2}');
  await other.extract(other.entries[0]!, join(TMP, 'b.json'));
  assert.equal(readFileSync(join(TMP, 'b.json'), 'utf8'), '{"b":2}');
  await other.close();
  writeFileSync(join(TMP, 'bukan.zip'), 'halo');
  await assert.rejects(ZipReader.open(join(TMP, 'bukan.zip')), /rusak/);
});
test('rentang yang dipakai dan geserannya: gambar dan kamera di setiap saat tetap menunjuk rekaman yang sama', () => {
  const p: Project = { ...createProject('uji'), clips: [Clip.parse({ id: 'a', mediaId: 'm', in: 20, out: 30, speed: 2, camera: [{ t: 21, yaw: 0, pitch: 0, fov: 90 }, { t: 28, yaw: 40, pitch: 5, fov: 60 }], masks: [], audioFrom: { mediaId: 'mik', offset: 4 } }), Clip.parse({ id: 'b', mediaId: 'n', in: 1, out: 4 })],
    overlays: [Overlay.parse({ id: 'v', type: 'video', mediaId: 'm', in: 41, start: 0, duration: 3, x: 0.5, y: 0.5, width: 0.2, aspect: 1.5, camera: [{ t: 42, yaw: 10, pitch: 0, fov: 90 }] })], audio: [AudioItem.parse({ id: 's', mediaId: 'n', in: 7, start: 1, duration: 2, track: 'music', loop: true })] };
  assert.deepEqual(usedRange(p, 'm'), { from: 20, to: 44 });
  assert.deepEqual(usedRange(p, 'mik'), { from: 24, to: 34 });
  assert.equal(usedRange(p, 'n'), null, 'suara yang diulang butuh file utuh');
  const q = shiftSource(shiftSource(p, { id: 'm', duration: 27 }, 18.5), { id: 'mik', duration: 16 }, 21), [x, y] = [p, q].map((v) => layoutClips(v.clips)[0]!);
  for (const t of [0, 1.3, 4.9]) {
    assert.ok(Math.abs(toSourceTime(x!, t) - 18.5 - toSourceTime(y!, t)) < 1e-6);
    assert.ok(Math.abs(cameraAt(x!.clip.camera, toSourceTime(x!, t)).yaw - cameraAt(y!.clip.camera, toSourceTime(y!, t)).yaw) < 1e-6);
    assert.ok(Math.abs((toSourceTime(x!, t) + 4 - 21) - (toSourceTime(y!, t) + y!.clip.audioFrom!.offset)) < 1e-6, 'mikrofon tetap serempak');
  }
  const o = q.overlays[0]!;
  assert.ok(o.type === 'video' && o.in === 22.5 && o.camera[0]!.t === 23.5);
});

let id = '', long: Media, zipWhole = '';
before(async () => {
  mkdirSync(join(TMP, 'asal'));
  const file = join(TMP, 'asal', 'panjang.mp4');
  // Dengan B-frame dan keyframe jarang, seperti rekaman HP.
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30000/1001:d=40', '-f', 'lavfi', '-i', 'sine=440:d=40', '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-g', '75', '-bf', '3', '-c:a', 'aac', '-shortest', file] });
  long = await importFile(file, { wait: true });
  id = store.addProject('Jalan ke pasar').project.id;
  store.editProject(id, [{ op: 'clip.add', clip: { id: 'a', mediaId: long.id, in: 20, out: 23 } }, { op: 'clip.add', clip: { id: 'b', mediaId: long.id, in: 25, out: 26 } }]);
});
test('hanya bagian yang dipakai: lebih kecil, dan gambarnya persis sama sesudah dibuka lagi', async () => {
  const { whole, used } = { whole: pack.planPackage(id, false), used: pack.planPackage(id, true) };
  assert.ok(used.bytes < whole.bytes * 0.5 && !whole.missing.length);
  const a = await settle(pack.packProject(id, { onlyUsed: false })), b = await settle(pack.packProject(id, { onlyUsed: true }));
  zipWhole = a.output!.path;
  assert.ok(b.output!.size < a.output!.size * 0.6, `${b.output!.size} dari ${a.output!.size}`);
  assert.equal((b.result as { trimmed: number }).trimmed, 1);
  assert.ok(existsSync(long.path), 'rekaman asli tidak disentuh');
  const opened = store.getProject((await settle(await pack.unpackProject(b.output!.path))).projectId!).project, clip = opened.clips[0]!, m = store.getMedia(clip.mediaId);
  assert.ok(opened.id !== id && opened.name === 'Jalan ke pasar' && m.id !== long.id && m.duration < 16 && m.name === long.name);
  const info = await probe(m.path), start = Number(info.streams.find((s: any) => s.codec_type === 'video').start_time) - Number(info.format.start_time);
  assert.ok(Math.abs(start) < 0.0005, `gambar mulai ${start} detik sesudah awal file`);
  const frame = async (path: string, t: number) => { const c: Buffer[] = []; await ffmpeg({ args: ['-ss', t.toFixed(6), '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], onStdout: (x) => c.push(x) }); return Buffer.concat(c); };
  for (const [i, t] of [[0, 0.01], [0, 1.51], [1, 0.51]] as const) assert.ok((await frame(long.path, store.getProject(id).project.clips[i]!.in + t)).equals(await frame(m.path, opened.clips[i]!.in + t)), `klip ${i} detik ${t}`);
});
test('di komputer yang sama rekaman yang masih ada tidak digandakan; paket yang bukan milik kita ditolak', async () => {
  const count = store.listMedia().length, opened = store.getProject((await settle(await pack.unpackProject(zipWhole))).projectId!).project;
  assert.equal(opened.clips[0]!.mediaId, long.id);
  assert.equal(store.listMedia().length, count);
  const file = join(TMP, 'jahat.zip'), w = await ZipWriter.create(file), project = store.getProject(id).project;
  await w.add('proyek.json', Buffer.from(JSON.stringify({ format: 'wastra-paket', version: 1, project, media: [{ id: 'x', file: '../../keluar.mp4', size: 1, whole: true, info: {} }], fonts: [], luts: [] })));
  await w.close();
  await assert.rejects(pack.unpackProject(file), /tidak wajar/);
  const other = join(TMP, 'lain.zip'), v = await ZipWriter.create(other);
  await v.add('foto.txt', Buffer.from('x')); await v.close();
  await assert.rejects(pack.unpackProject(other), /bukan paket Wastra Video/);
  assert.ok(statSync(zipWhole).size > 0);
});
test('paket yang isinya rusak: pesannya memberi tahu apa yang harus dilakukan, bukan catatan program', async () => {
  const base = { format: 'wastra-paket', version: 1, project: store.getProject(id).project, media: [], fonts: [], luts: [] }, count = store.projectSummaries().length;
  for (const [i, bad] of [null, { ...base, media: [null] }, { ...base, fonts: 5 }, { ...base, project: undefined }].entries()) {
    const file = join(TMP, `rusak-${i}.zip`), w = await ZipWriter.create(file);
    await w.add('proyek.json', Buffer.from(JSON.stringify(bad))); await w.close();
    await assert.rejects(pack.unpackProject(file), (e: Error) => { assert.match(plainError(e), /^Isi paket ini rusak\. Salin ulang/, `isi ke-${i}`); return true; });
  }
  assert.equal(store.projectSummaries().length, count);
  // Satu potongan yang rusak tidak menggagalkan sisanya, tetapi jumlahnya disebutkan.
  const project = store.getProject(id).project, file = join(TMP, 'sebagian.zip'), w = await ZipWriter.create(file);
  await w.add('proyek.json', Buffer.from(JSON.stringify({ ...base, project: { ...project, clips: [project.clips[0], { ...project.clips[1], in: 'rusak' }] } }))); await w.close();
  const job = await settle(await pack.unpackProject(file));
  assert.equal((job.result as { lost: number }).lost, 1);
  assert.equal(store.getProject(job.projectId!).project.clips.length, 1);
});
test('penghapus latar: topeng dan gambar latarnya ikut dikemas, rekamannya tetap utuh', async () => {
  const picture = join(TMP, 'asal', 'latar.png'), name = 'orang1x590x130', files = [false, true].map((v) => matteFile(long.id, name, v));
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=teal:s=64x36', '-frames:v', '1', '-update', '1', picture] });
  const back = await importFile(picture, { wait: true });
  files.forEach((f, i) => writeFileSync(f, `topeng ${i}`));
  const p = store.addProject('Tanpa latar').project.id;
  store.editProject(p, [{ op: 'clip.add', clip: { id: 'm', mediaId: long.id, in: 20, out: 23, matte: { file: name, from: 19.7, to: 24, background: { type: 'image', mediaId: back.id } } } }]);
  assert.equal(usedRange(store.getProject(p).project, long.id), null);
  assert.throws(() => store.removeMedia(back.id), /masih dipakai/);
  const job = await settle(pack.packProject(p, { onlyUsed: true }));
  assert.deepEqual(job.result, { package: true, files: 2, trimmed: 0 });
  for (const f of files) unlinkSync(f);
  const clip = store.getProject((await settle(await pack.unpackProject(job.output!.path))).projectId!).project.clips[0]!;
  assert.equal(clip.matte!.file, name);
  assert.deepEqual([false, true].map((v) => readFileSync(matteFile(clip.mediaId, name, v), 'utf8')), ['topeng 0', 'topeng 1']);
  // Rekaman lain berarti gambar lain: topengnya dilepas, dan pemakai diberi tahu.
  const swap = swapClip(clip, long, { ...long, id: 'baru' });
  assert.equal(swap.clip.matte, null); assert.deepEqual(swap.dropped, ['latar']);
});
test('bagian kosong dari template tetap kosong di tempat tujuan, dan gambar penggantinya tidak dikemas', async () => {
  ensureSlotMedia();
  const p = store.addProject('Contoh').project.id;
  store.editProject(p, [{ op: 'clip.add', clip: { id: 'x', mediaId: SLOT_MEDIA, in: 0, out: 4, slot: { hint: 'Pintu masuk', seconds: 4 } } }, { op: 'clip.add', clip: { id: 'y', mediaId: long.id, in: 5, out: 8 } }]);
  const job = await settle(pack.packProject(p, { onlyUsed: false }));
  assert.equal((job.result as { files: number }).files, 1);
  const opened = store.getProject((await settle(await pack.unpackProject(job.output!.path))).projectId!).project;
  assert.deepEqual(opened.clips.map((c) => [c.mediaId, c.slot?.hint]), [[SLOT_MEDIA, 'Pintu masuk'], [long.id, undefined]]);
});
