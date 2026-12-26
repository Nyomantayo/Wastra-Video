/** Jenis hasil ekspor, batas ukuran file, ekspor per bagian, pemeriksaan hasil, dan antreannya. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { Job, Project } from '../shared/project.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-ekspor-'));
const { DIR, makeFolders } = await import('../server/lib/paths.ts');
makeFolders();
const { budget, ExportOptions, partsOf, sized } = await import('../shared/deliver.ts'), { createProject, newId } = await import('../shared/ops.ts'), { Clip, Marker } = await import('../shared/project.ts');
const { exportProject, preview, inspectResult } = await import('../server/export.ts'), { cancelJob, enqueue, getJob, orderQueue, pauseQueue, queueState } = await import('../server/lib/jobs.ts');
const { ffmpeg, probe } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts'), { codecs } = await import('../server/lib/codecs.ts');
const { convertMedia, freezeFrame, savePhoto } = await import('../server/render.ts'), { importFile } = await import('../server/media.ts'), store = await import('../server/lib/store.ts');
const { opencl } = await gpu(), skip = !opencl && 'GPU dengan OpenCL tidak ada', has = await codecs();

const settle = async (j: Job): Promise<Job> => { while (['queued', 'running'].includes(getJob(j.id).status)) await new Promise((r) => setTimeout(r, 25)); return getJob(j.id); };
const run = async (id: string, o: object) => { const j = await settle(await exportProject(id, ExportOptions.parse(o))); assert.equal(j.status, 'done', j.error); return j; };
const streams = async (j: Job, i = 0) => { const x = await probe((j.outputs ?? [j.output!])[i]!.path); return { v: x.streams.find((s: any) => s.codec_type === 'video'), a: x.streams.find((s: any) => s.codec_type === 'audio'), length: Number(x.format.duration) }; };

test('ukuran file dibagi: suara dulu, gambarnya mengecil bila jatahnya sedikit', () => {
  const hd = { width: 1920, height: 1080 }, short = budget(16e6, 30, hd, 30, 720), long = budget(16e6, 180, hd, 30, 720), never = budget(16e6, 3600, hd, 30, 720);
  assert.ok(short.ok && short.short === 720 && short.video > 3500 && short.video < 6000);
  assert.ok(long.ok && long.short < 720 && ((long.video + long.audio) * 1000 * 180) / 8 < 16e6);
  assert.ok(!never.ok && never.longest > 180 && never.longest < 3600);
  assert.deepEqual(sized(1080, 1920, 720), { width: 720, height: 1280 });
});
test('bagian per bab dan per klip', () => {
  const p: Project = { ...createProject('uji'), clips: [Clip.parse({ id: 'a', mediaId: 'm', in: 0, out: 4 }), Clip.parse({ id: 'b', mediaId: 'm', in: 0, out: 5, transition: { type: 'dissolve', duration: 1 } })] };
  assert.deepEqual(partsOf(p, 'clips').map((x) => [x.from, x.to]), [[0, 3], [4, 8]], 'klip tanpa transisinya');
  assert.deepEqual(partsOf(p, 'chapters'), []);
  p.markers = [Marker.parse({ id: 'k', t: 2, name: 'Isi', kind: 'chapter' }), Marker.parse({ id: 'l', t: 5, name: '', kind: 'chapter' }), Marker.parse({ id: 'm', t: 3, name: 'catatan' })];
  assert.deepEqual(partsOf(p, 'chapters'), [{ name: 'Pembuka', from: 0, to: 2 }, { name: 'Isi', from: 2, to: 5 }, { name: 'Bab 2', from: 5, to: 8 }]);
});
test('antrean: dijeda, dilanjutkan dari awal antrean, dan diurutkan ulang', async () => {
  const log: string[] = [], work = (name: string, ms: number) => ({ signal }: { signal: AbortSignal }) => new Promise<void>((res, rej) => { log.push(name); const t = setTimeout(res, ms); signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('stop')); }); });
  const [a, b, c] = ['a', 'b', 'c'].map((n) => enqueue('export', n, {}, work(n, 60)));
  await new Promise((r) => setTimeout(r, 20));
  pauseQueue(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([a, b, c].map((j) => getJob(j!.id).status), ['queued', 'queued', 'queued']);
  assert.deepEqual(queueState(), { paused: true, order: [a!.id, b!.id, c!.id] });
  const convert = enqueue('convert', 'konversi', {}, async () => {});
  assert.equal((await settle(convert)).status, 'done', 'konversi tidak ikut dijeda');
  orderQueue([c!.id, a!.id]);
  cancelJob(b!.id);
  pauseQueue(false);
  await Promise.all([a, c].map((j) => settle(j!)));
  assert.deepEqual(log, ['a', 'c', 'a']);
  assert.equal(getJob(b!.id).status, 'cancelled');
  pauseQueue(true);
  assert.equal((await settle(enqueue('export', 'baru', {}, async () => {}))).status, 'done', 'antrean kosong yang dijeda tidak menahan ekspor baru');
});

let id = '', silent = '';
before(async () => {
  if (skip) return;
  const make = async (name: string, video: string, audio: string) => { const file = join(process.env.EDITOR_WORKSPACE!, name); await ffmpeg({ args: ['-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', audio, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30', '-c:a', 'aac', '-shortest', file] }); return importFile(file, { wait: true }); };
  const m = await make('uji.mp4', 'testsrc2=s=640x360:r=30:d=6', 'sine=440:d=6'), black = await make('gelap.mp4', 'color=black:s=640x360:r=30:d=3', 'anullsrc=d=3');
  const build = (name: string, clips: object[]) => { const p = store.addProject(name).project.id; store.editProject(p, [{ op: 'project.update', canvas: { width: 640, height: 360, fps: 30 } }, ...clips.map((c) => ({ op: 'clip.add' as const, clip: { id: newId('clip'), ...c } }))] as never); return p; };
  id = build('Uji ekspor', [{ mediaId: m.id, in: 0, out: 3 }, { mediaId: m.id, in: 3, out: 6, transition: { type: 'dissolve', duration: 0.5 } }]);
  silent = build('Gelap', [{ mediaId: black.id, in: 0, out: 3 }]);
});

test('setiap jenis file punya isi, ukuran, dan panjang yang benar', { skip }, async () => {
  const kinds: [string, string, string | null][] = [['mp4', 'h264', 'aac'], ['master', 'h264', 'aac'], ...(has.hevc ? [['hevc', 'hevc', 'aac'] as [string, string, string]] : []), ...(has.av1 ? [['av1', 'av1', 'aac'] as [string, string, string]] : []), ['prores', 'prores', 'pcm_s24le']];
  for (const [format, video, audio] of kinds) {
    const j = await run(id, { format, size: format === 'mp4' ? 180 : undefined, fps: format === 'mp4' ? 15 : undefined }), { v, a } = await streams(j), fps = format === 'mp4' ? 15 : 30;
    assert.deepEqual([v.codec_name, a.codec_name, v.width, Number(v.nb_frames)], [video, audio, format === 'mp4' ? 320 : 640, Math.round(5.5 * fps)], format);
    assert.deepEqual((j.result as { checks: { ok: boolean }[] }).checks.map((c) => c.ok), [true, true, true], `${format}: ${JSON.stringify(j.result)}`);
  }
  assert.equal(store.getProject(id).project.canvas.fps, 30, 'proyeknya tidak berubah');
  for (const format of ['mp3', 'm4a', 'wav']) { const { v, a, length } = await streams(await run(id, { format })); assert.ok(!v && a && Math.abs(length - 5.5) < 0.1, `${format} ${length}`); }
  for (const format of ['gif', ...(has.webp ? ['webp'] : [])]) {
    const j = await run(id, { format, size: 180, range: { from: 1, to: 3 } });
    if (format === 'gif') { const { v } = await streams(j); assert.deepEqual([v.codec_name, v.width, Number(v.nb_frames ?? 30)], ['gif', 320, 30]); }
    assert.ok(j.output!.size > 5000 && j.output!.file.endsWith(`.${format}`));
  }
  for (const format of ['png', 'jpg']) { const { v } = await streams(await run(id, { format, t: 1 })); assert.deepEqual([v.codec_name, v.width, v.height], [format === 'png' ? 'png' : 'mjpeg', 640, 360]); }
  await assert.rejects(exportProject(id, ExportOptions.parse({ format: 'gif', mode: '360' })), /360/);
});
test('batas ukuran file dipatuhi, dan yang mustahil ditolak dengan jalan keluar', { skip }, async () => {
  const j = await run(id, { targetBytes: 400_000 });
  assert.ok(statSync(j.output!.path).size <= 400_000 && statSync(j.output!.path).size > 250_000, String(j.output!.size));
  await assert.rejects(exportProject(id, ExportOptions.parse({ targetBytes: 200_000, range: { from: 0, to: 5 }, split: 'clips' })), /per bagian/);
});
test('satu file per klip, dan perkiraannya mendekati hasil', { skip }, async () => {
  const guess = (await preview(id, ExportOptions.parse({ size: 270, quality: 'medium' }))).estimate!, real = await run(id, { size: 270, quality: 'medium' });
  assert.equal(guess.from, 'sample');
  assert.ok(Math.abs(guess.bytes! / real.output!.size - 1) < 0.35, `perkiraan ${guess.bytes}, nyatanya ${real.output!.size}`);
  const again = (await preview(id, ExportOptions.parse({ size: 270, quality: 'medium' }))).estimate!;
  assert.equal(again.from, 'cache');
  assert.ok(Math.abs(again.bytes! / real.output!.size - 1) < 0.05, `perkiraan ${again.bytes}, nyatanya ${real.output!.size}`);
  const parts = await run(id, { split: 'clips' });
  assert.equal(parts.outputs!.length, 2);
  assert.deepEqual([Number((await streams(parts, 0)).v.nb_frames), Number((await streams(parts, 1)).v.nb_frames)], [75, 75]);
  assert.match(parts.outputs![1]!.file, /_02-/);
});
test('hasil yang hitam atau tanpa suara diberi tahu', { skip }, async () => {
  const bad = ((await run(silent, {})).result as { checks: { ok: boolean; text: string }[] }).checks.filter((c) => !c.ok).map((c) => c.text);
  assert.equal(bad.length, 3, bad.join('\n'));
  assert.match(bad.join(), /tidak terdengar.*hitam.*hitam/s);
  const j = await run(id, {}), project = store.getProject(id).project;
  const short = await inspectResult(j.output!.path, { frames: 200, fps: 30, project, lufs: -14 });
  assert.match(short.find((c) => !c.ok)!.text, /Panjang hasilnya 5,5 detik, padahal/);
});
/** Isi folder hasil, tanpa yang sudah ada sebelumnya. */
const fresh = () => { const old = new Set(readdirSync(DIR.exports)); return () => readdirSync(DIR.exports).filter((f) => !old.has(f)); };
const until = async (ok: () => boolean) => { for (let i = 0; i < 4000 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok()); };
test('ekspor yang dibatalkan tidak meninggalkan file setengah jadi', { skip }, async () => {
  const made = fresh(), j = await exportProject(id, ExportOptions.parse({ targetBytes: 900_000 }));
  await until(() => made().some((f) => f.includes('.part.')));
  cancelJob(j.id);
  assert.equal((await settle(j)).status, 'cancelled');
  assert.deepEqual(made(), []);
  const c = convertMedia(store.getProject(id).project.clips[0]!.mediaId, 'mp4-flat-1080', 'off');
  await until(() => made().some((f) => f.includes('.part.')));
  cancelJob(c.id);
  assert.equal((await settle(c)).status, 'cancelled');
  assert.deepEqual(made(), []);
});
test('antrean yang dijeda di tengah ekspor per klip tidak menggandakan bagian yang sudah jadi', { skip }, async () => {
  const made = fresh(), j = await exportProject(id, ExportOptions.parse({ split: 'clips', targetBytes: undefined, size: 240 }));
  await until(() => made().some((f) => !f.includes('.part.')));
  pauseQueue(true);
  await until(() => getJob(j.id).status !== 'running');
  await new Promise((r) => setTimeout(r, 1100)); // nama file memuat detiknya
  pauseQueue(false);
  const done = await settle(j);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(made().sort(), done.outputs!.map((o) => o.file).sort());
});
test('foto dan konversi yang selesai pada detik yang sama tidak saling menimpa', { skip }, async () => {
  const m = store.getProject(id).project.clips[0]!.mediaId, view = (t: number) => ({ t, yaw: 0, pitch: 0, roll: 0, fov: 90, lens: 0, stab: 'off' as const, w: 640, h: 360, equirect: false });
  const photos = await Promise.all([0.5, 1.5, 2.5].map((t) => savePhoto(m, view(t)))), frozen = await Promise.all([1, 1].map((t) => freezeFrame(m, t, 'off')));
  assert.equal(new Set(photos.map((p) => p.file)).size, 3);
  assert.equal(new Set(frozen).size, 2);
  const two = await Promise.all([convertMedia(m, 'mp4-flat-1080', 'off'), convertMedia(m, 'mp4-flat-1080', 'off')].map(settle));
  assert.equal(new Set(two.map((j) => j.output!.file)).size, 2);
});
