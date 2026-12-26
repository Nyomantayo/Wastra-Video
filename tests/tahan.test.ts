/** Keadaan yang jarang tetapi nyata: dibatalkan di saat yang salah, disk penuh, file sedang dipegang program lain. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-tahan-'));
const { DIR, makeFolders } = await import('../server/lib/paths.ts');
makeFolders();
const { ffmpeg } = await import('../server/lib/ffmpeg.ts'), store = await import('../server/lib/store.ts');
const { plainError, UserError } = await import('../server/lib/errors.ts'), { enqueue, getJob } = await import('../server/lib/jobs.ts'), { importFile } = await import('../server/media.ts'), { analyzeShake } = await import('../server/lib/shake.ts'), { shakeStamp } = await import('../server/lib/mediadata.ts'), { sharing } = await import('../server/lib/share.ts');
const TMP = mkdtempSync(join(tmpdir(), 'wastra-tahan-file-'));

test('FFmpeg tidak dijalankan bila pekerjaannya sudah dibatalkan', async () => {
  const stop = new AbortController(), out = join(TMP, 'batal.wav');
  stop.abort();
  await assert.rejects(ffmpeg({ args: ['-f', 'lavfi', '-i', 'sine=d=1', out], signal: stop.signal }), /Dibatalkan/);
  assert.ok(!existsSync(out), 'tetap dikerjakan sampai selesai');
});
test('gambar yang gagal dibuat menggagalkan ekspornya, bukan memendekkan videonya', async () => {
  const pictures = function* () { yield Buffer.alloc(16 * 16 * 4); yield Buffer.alloc(16 * 16 * 4); throw new Error('gambar rusak'); };
  await assert.rejects(ffmpeg({ args: ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '16x16', '-framerate', '10', '-i', 'pipe:0', '-frames:v', '10', '-f', 'null', '-'], input: pictures() }), /gambar rusak/);
});
test('perubahan yang gagal disimpan tidak mengubah proyek maupun riwayatnya', () => {
  const { project: { id } } = store.addProject('Penuh'), set = (name: string) => store.editProject(id, [{ op: 'project.update', name }]);
  set('Satu');
  const before = store.getProject(id), block = join(DIR.projects, `${id}.json.tmp`);
  mkdirSync(block); // file sementaranya tidak bisa ditulis, seperti saat disk penuh
  assert.throws(() => set('Dua'));
  assert.deepEqual(store.getProject(id), before);
  assert.throws(() => store.stepHistory(id, 'undo'));
  assert.deepEqual(store.getProject(id), before);
  rmdirSync(block);
  assert.equal(store.stepHistory(id, 'undo').project.name, 'Penuh');
  assert.equal(store.stepHistory(id, 'redo').project.name, 'Satu');
  assert.ok(!store.getProject(id).canRedo);
});
test('proyek tetap tersimpan walau filenya sedang dibaca antivirus atau pencadangan', { skip: process.platform !== 'win32' && 'hanya Windows yang mengunci file' }, async () => {
  const { project: { id } } = store.addProject('Dipegang'), file = join(DIR.projects, `${id}.json`);
  // Hanya panggilan .NET: Start-Sleep memuat modul dulu, dan di komputer lambat itu makan beberapa detik selagi filenya dipegang.
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$h=[IO.File]::Open('${file}','Open','Read','ReadWrite'); [Console]::WriteLine('siap'); [Threading.Thread]::Sleep(300); $h.Close()`], { stdio: ['ignore', 'pipe', 'ignore'] }), gone = once(holder, 'close');
  await once(holder.stdout, 'data');
  assert.throws(() => renameSync(file, `${file}.x`), /EPERM|EBUSY/);
  store.editProject(id, [{ op: 'project.update', name: 'Tersimpan' }]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).name, 'Tersimpan');
  await gone;
});
test('galat komputer dan FFmpeg sampai ke pemakai sebagai kalimat yang bisa ditindaklanjuti', async () => {
  const code = (code: string, path?: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code, path });
  assert.match(plainError(code('ENOSPC')), /disk habis/);
  assert.match(plainError(new Error('FFmpeg gagal (kode 4294967268): av_interleaved_write_frame(): No space left on device')), /disk habis/);
  assert.match(plainError(code('ENOENT', 'E:\\rekaman\\pantai.mp4')), /"pantai\.mp4" tidak ditemukan.*flashdisk/);
  assert.match(plainError(code('EBUSY', 'C:\\a\\b.mp4')), /"b\.mp4" sedang dipakai/);
  assert.match(plainError(new Error('FFmpeg gagal (kode 1): [x] CL_MEM_OBJECT_ALLOCATION_FAILURE')), /Memori/);
  assert.equal(plainError(new UserError('Klip terlalu pendek')), 'Klip terlalu pendek');
  const job = enqueue('analyze', 'uji', {}, async () => { await ffmpeg({ args: ['-i', join(TMP, 'tidak-ada.mp4'), '-f', 'null', '-'] }); });
  while (['queued', 'running'].includes(getJob(job.id).status)) await new Promise((r) => setTimeout(r, 20));
  assert.match(getJob(job.id).error!, /^Video atau suaranya gagal diolah\. Coba sekali lagi/);
});
test('analisis yang ditunggu dua pekerjaan hanya berhenti bila keduanya batal', async () => {
  const file = join(TMP, 'goyang.mp4');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file] });
  const m = await importFile(file, { wait: true }), first = new AbortController(), second = new AbortController(), seen: number[] = [];
  const a = analyzeShake(m, undefined, first.signal), b = analyzeShake(m, (p) => seen.push(p), second.signal);
  setTimeout(() => first.abort(), 150);
  await assert.rejects(a, /Dibatalkan/);
  assert.equal(shakeStamp(m.id), 0, 'yang batal tidak menunggu yang lain selesai');
  await b;
  assert.ok(shakeStamp(m.id) > 0 && seen.length > 0);
});
test('pekerjaan bersama dihentikan begitu tidak ada yang menunggu, lalu bisa dimulai lagi', async () => {
  const share = sharing<string>(), stopped: string[] = [], work = (name: string) => (signal: AbortSignal) => new Promise<string>((ok, no) => { const t = setTimeout(() => ok(name), 60); signal.addEventListener('abort', () => { clearTimeout(t); stopped.push(name); no(new Error('berhenti')); }); });
  const a = new AbortController(), b = new AbortController(), both = [share('x', work('satu'), { signal: a.signal }), share('x', work('dua'), { signal: b.signal })];
  a.abort();
  await assert.rejects(both[0]!, /Dibatalkan/);
  assert.deepEqual(stopped, []);
  b.abort();
  await assert.rejects(both[1]!, /Dibatalkan/);
  assert.deepEqual(stopped, ['satu']);
  assert.equal(await share('x', work('tiga')), 'tiga');
  await assert.rejects(share('x', work('empat'), { signal: a.signal }), /Dibatalkan/);
});
test('daftar rekaman yang rusak diganti cadangannya, supaya semua proyek tetap bisa dibuka', () => {
  const { project: { id } } = store.addProject('Selamat'), file = join(DIR.projects, '..', 'media.json'), shape = { kind: 'video', width: 64, height: 36, fps: 30, duration: 1, size: 1, status: 'ready', createdAt: '2026-01-01' };
  store.saveMedia({ ...shape, id: 'cad', name: 'cad', path: join(TMP, 'cad.mp4') } as never);
  store.loadStore();
  // Listrik padam saat menulis: ukurannya benar, isinya tinggal nol.
  writeFileSync(file, Buffer.alloc(300));
  store.loadStore();
  assert.equal(store.findMedia('cad')?.name, 'cad');
  assert.equal(store.getProject(id).project.name, 'Selamat');
  assert.equal(readFileSync(`${file}.rusak`).length, 300, 'yang rusak disimpan, bukan ditimpa');
  assert.ok(JSON.parse(readFileSync(file, 'utf8')));
  // Cadangan yang tidak bisa ditulis (disk penuh) tidak boleh menghalangi aplikasi dibuka.
  unlinkSync(`${file}.cadangan`);
  mkdirSync(`${file}.cadangan`);
  store.loadStore();
  assert.equal(store.findMedia('cad')?.name, 'cad');
  rmdirSync(`${file}.cadangan`);
  // Tanpa cadangan pun pesannya harus menyebut file mana yang bermasalah.
  writeFileSync(file, '');
  assert.throws(() => store.loadStore(), (e: Error) => e instanceof UserError && e.message.includes(file));
  assert.equal(store.findMedia('cad')?.name, 'cad', 'yang di memori tidak ikut hilang');
});
