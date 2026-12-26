/** Perekam: jam rekaman, laju tetap, penulis berkas, pemulihan, dan susunan di timeline. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import type { Recording } from '../shared/rekam.ts';
import { AudioClock, FrameGrid, RecTimeline, SourceClock, SteadyAudio } from '../web/src/features/rekam/clock.ts';
import { cluster, header, type Block } from '../web/src/features/rekam/mkv.ts';

const DIR = (process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-rekam-')));
const { ffmpeg, probe, packetTimes } = await import('../server/lib/ffmpeg.ts'), { routes } = await import('../server/http.ts'), store = await import('../server/lib/store.ts');
await import('../server/features/rekam.ts');
const { cutOps } = await import('../shared/cut.ts'), { applyOps, createProject, newId } = await import('../shared/ops.ts'), { Clip } = await import('../shared/project.ts');
const { placeRecording, REC_LOOK } = await import('../shared/rekam.ts'), { shadowAt } = await import('../shared/shadow.ts'), { spotsFromClicks, zoomKeys } = await import('../shared/zoom.ts'), { cameraAt } = await import('../shared/camera.ts');
const { parseTarget, readCursor } = await import('../server/lib/cursor.ts');

test('waktu rekaman berhenti selama dijeda', () => {
  const t = new RecTimeline();
  assert.equal(t.at(5), null);
  t.start(10); t.pause(14); t.start(20);
  assert.equal(t.at(9.9), null);
  assert.equal(t.at(12), 2);
  assert.equal(t.at(17), null);
  assert.equal(t.at(21), 5);
  assert.equal(t.length(25), 9);
  // Suara yang melewati saat jeda dan saat lanjut hanya diambil bagian yang ikut terekam.
  assert.deepEqual(t.overlap(13, 8), [{ skip: 0, take: 1, at: 3 }, { skip: 7, take: 1, at: 4 }]);
  t.pause(30);
  assert.equal(t.length(99), 14);
});

test('jam gambar dan jam suara disamakan', () => {
  const video = new SourceClock(), sound = new SourceClock();
  for (const [stamp, now] of [[18000, 3.04], [18000.1, 3.11], [18000.2, 3.23]] as const) video.seen(stamp, now);
  assert.ok(Math.abs(video.toPage(18001) - 4.01) < 1e-6);
  sound.seen(7.2, 7.24);
  assert.equal(sound.toPage(7.3), 7.3);
});

test('jam suara: kiriman pertama dengan jam halaman, sisanya dengan jam worker', () => {
  const c = new AudioClock(-3);
  assert.ok(Math.abs(c.toPage(3.01, 0.02) - 0.01) < 1e-9);
  assert.equal(c.toPage(0.02, 0.03), 0.02);
  assert.equal(c.toPage(0.5, 2.6), 0.5, 'worker yang sempat macet tetap memakai cap aslinya');
  assert.ok(Math.abs(c.toPage(90_000, 5) - 5) < 1e-9);
});

test('laju tetap: layar diam terisi, frame berlebih dibuang, semua trek sama panjang', () => {
  const out: string[] = [], closed: string[] = [], g = new FrameGrid<string>(10, (f, n) => { assert.equal(n, out.length); out.push(f); }, (f) => closed.push(f));
  g.put('awal', null);
  g.put('a', 0.31); g.put('b', 0.33); g.put('c', 0.62);
  g.fill(1);
  assert.deepEqual(out, ['awal', 'awal', 'awal', 'b', 'b', 'b', 'c', 'c', 'c', 'c']);
  g.put('telat', 0.7); // sampai sesudah kotaknya terisi: dipakai kotak berikutnya
  g.fill(1.2);
  assert.deepEqual(out.slice(10), ['telat', 'telat']);
  g.close();
  assert.deepEqual(closed, ['awal', 'a', 'b', 'c', 'telat']);
});

test('suara: jam mikrofon yang meleset, kiriman yang hilang, dan panjang akhir', () => {
  const rate = 48000, run = (ppm: number, lost: (i: number) => boolean) => {
    const pcm: number[] = [], a = new SteadyAudio(rate, 1, (x) => { for (const v of x) pcm.push(v); });
    // Nada yang fasenya mengikuti waktu nyata, jadi letak tiap sampel bisa dicek dari isinya.
    const real = 1 + ppm / 1e6, blocks = Math.floor((60 / real) * 100);
    for (let i = 0; i < blocks; i++) {
      const at = ((i * 480) / rate) * real, jitter = Math.sin(i * 7.3) * 0.0008;
      if (!lost(i)) a.push([Float32Array.from({ length: 480 }, (_, k) => 0.5 * Math.sin(2 * Math.PI * 5 * (at + (k / rate) * real)))], at + Math.max(0, jitter));
    }
    a.finish(60);
    return { pcm, length: a.written };
  };
  for (const ppm of [0, 400, -400]) {
    const { pcm, length } = run(ppm, () => false);
    assert.ok(Math.abs(length - 60 * rate) < 50, `panjang ${length}`);
    for (const t of [10.05, 30.05, 58.05]) {
      // Titik nol terdekat dari gelombang 5 Hz: selisihnya dari t menunjukkan melesetnya suara.
      let best = Infinity;
      for (let i = Math.round((t - 0.09) * rate); i < (t + 0.09) * rate; i++) if (pcm[i]! <= 0 !== pcm[i + 1]! <= 0) { const d = (i / rate) % 0.1; best = Math.min(best, Math.abs(d < 0.05 ? d : d - 0.1)); }
      assert.ok(best < 0.004, `${ppm} ppm, detik ${t}: meleset ${(best * 1000).toFixed(1)} ms`);
    }
    let jump = 0;
    for (let i = 1; i < 59.9 * rate; i++) jump = Math.max(jump, Math.abs(pcm[i]! - pcm[i - 1]!));
    assert.ok(jump < 60, `lompatan ${jump}`); // gelombangnya sendiri bergerak paling banyak 11 per sampel
  }
  const { pcm, length } = run(0, (i) => i >= 1000 && i < 1100);
  assert.ok(Math.abs(length - 60 * rate) < 50, `panjang ${length}`);
  assert.ok(pcm.slice(10.1 * rate, 10.9 * rate).every((v) => v === 0), 'bagian yang hilang diisi hening');
});

/** Rekaman VP9 kecil: tiap frame satu blok, seperti yang dikirim browser. */
async function vp9(seconds: number, fps: number): Promise<Uint8Array[]> {
  const file = join(DIR, `uji-${seconds}.ivf`);
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `testsrc=s=160x90:r=${fps}:d=${seconds}`, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', String(fps), '-lag-in-frames', '0', '-auto-alt-ref', '0', file] });
  const b = readFileSync(file), out: Uint8Array[] = [];
  for (let at = 32; at < b.length;) { const n = b.readUInt32LE(at); out.push(b.subarray(at + 12, at + 12 + n)); at += 12 + n; }
  return out;
}
async function videoParts(seconds: number, fps = 30): Promise<Uint8Array[]> {
  const frames = await vp9(seconds, fps), out = [header({ kind: 'video', codec: 'vp09.00.31.08', width: 160, height: 90, fps })];
  for (let i = 0; i < frames.length; i += fps) out.push(cluster(frames.slice(i, i + fps).map((data, k): Block => ({ t: (i + k) / fps, key: k === 0, data }))));
  return out;
}
/** Nada 1 kHz yang berbunyi 0,1 detik tepat di awal tiap detik. */
function audioParts(seconds: number, rate = 48000): Uint8Array[] {
  const out = [header({ kind: 'audio', rate, channels: 1 })];
  for (let t = 0; t < seconds; t++) out.push(cluster(Array.from({ length: 50 }, (_, k) => ({ t: t + k / 50, key: true, data: new Uint8Array(Int16Array.from({ length: rate / 50 }, (_, i) => (k < 5 ? 12000 * Math.sin((2 * Math.PI * 1000 * i) / rate) : 0)).buffer) }))));
  return out;
}
async function call(method: string, url: string, data?: unknown): Promise<any> {
  const u = new URL(url, 'http://x'), r = routes.map(([m, re, h]) => ({ m, h, hit: re.exec(u.pathname) })).find((x) => x.m === method && x.hit)!;
  const req = Readable.from(data === undefined ? [] : [data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(JSON.stringify(data))]);
  return r.h({ req: req as never, res: {} as ServerResponse, p: r.hit!.slice(1), q: u.searchParams });
}
/** Kirim potongan berurutan mulai byte `at`; hasilnya letak akhir. */
async function send(id: string, track: string, parts: readonly Uint8Array[], at = 0): Promise<number> {
  for (const p of parts) { const r = await call('PUT', `/api/rekam/${id}/${track}?at=${at}`, p); at += p.length; assert.equal(r.size, at); }
  return at;
}
const done = async (id: string): Promise<Recording> => { for (;;) { const r = await call('GET', `/api/rekam/${id}`); if (r.status !== 'menyiapkan') return r; await new Promise((x) => setTimeout(x, 50)); } };

test('berkas mentah yang terpotong di tengah tetap terbaca sampai gugus terakhir', async () => {
  const parts = await videoParts(3), file = join(DIR, 'potong.mkv'), whole = Buffer.concat(parts);
  writeFileSync(file, whole);
  assert.equal((await packetTimes(file)).length, 90);
  // Terputus di tengah gugus ketiga, lalu ekornya nol seperti sesudah listrik padam.
  writeFileSync(file, whole.subarray(0, whole.length - parts[3]!.length / 2));
  appendFileSync(file, Buffer.alloc(50_000));
  const times = await packetTimes(file);
  assert.ok(times.length > 60 && times.length < 90, `${times.length} frame`);
  assert.ok(times.every((t, i) => Math.abs(t - i / 30) < 1e-3));
});

test('potongan yang terkirim dua kali dilewati, yang hilang diminta lagi', async () => {
  const r: Recording = await call('POST', '/api/rekam', { parts: [{ track: 'mik' }] }), id = r.id;
  assert.equal(r.status, 'merekam');
  assert.equal((await call('PUT', `/api/rekam/${id}/mik?at=0`, new Uint8Array([1, 2, 3, 4]))).size, 4);
  assert.equal((await call('PUT', `/api/rekam/${id}/mik?at=2`, new Uint8Array([3, 4, 5]))).size, 5);
  const gap = await call('PUT', `/api/rekam/${id}/mik?at=9`, new Uint8Array([9]));
  assert.deepEqual([gap.size, gap.gap], [5, true]);
  assert.deepEqual([...readFileSync(join(DIR, 'recordings', id, 'mik.mkv'))], [1, 2, 3, 4, 5]);
  await assert.rejects(call('PUT', `/api/rekam/${id}/lain?at=0`, new Uint8Array([1])), /track harus/);
  await call('DELETE', `/api/rekam/${id}`);
  assert.ok(readdirSync(join(DIR, 'trash')).some((f) => f.includes(id)), 'dipindah ke trash, tidak dihapus');
  await assert.rejects(call('GET', `/api/rekam/${id}`), /tidak ditemukan/);
});

test('layar, kamera, mikrofon, dan suara komputer menjadi media lalu masuk proyek serempak', async () => {
  const { id } = await call('POST', '/api/rekam', { parts: [{ track: 'layar', fps: 30 }, { track: 'kamera', fps: 30 }, { track: 'mik' }, { track: 'sistem' }] }) as Recording;
  await Promise.all([send(id, 'layar', await videoParts(4)), send(id, 'kamera', await videoParts(4)), send(id, 'mik', audioParts(4)), send(id, 'sistem', audioParts(4))]);
  await call('PATCH', `/api/rekam/${id}`, { seconds: 4, marks: [{ t: 1.5 }, { t: 2 }] });
  await call('POST', `/api/rekam/${id}/selesai`, { seconds: 4 });
  const r = await done(id);
  assert.equal(r.status, 'siap', r.error);
  assert.deepEqual(Object.keys(r.media).sort(), ['kamera', 'layar', 'sistem']);
  const screen = store.getMedia(r.media.layar!), info = await probe(screen.path), v = info.streams.find((s: any) => s.codec_type === 'video'), a = info.streams.find((s: any) => s.codec_type === 'audio');
  assert.deepEqual([v.codec_name, v.avg_frame_rate, Number(v.nb_frames), Number(v.start_time)], ['vp9', '30/1', 120, 0]);
  assert.equal(a.codec_name, 'aac');
  assert.ok(Math.abs(Number(a.duration) - 4) < 0.05, `suara ${a.duration}`);
  assert.equal((await probe(store.getMedia(r.media.kamera!).path)).streams.length, 1, 'kamera tanpa suara');
  // Nada tiap detik harus tetap di awal detik sesudah dibungkus ulang.
  const pcm: Buffer[] = [];
  await ffmpeg({ args: ['-i', screen.path, '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], onStdout: (c) => pcm.push(c) });
  const all = Buffer.concat(pcm), at = (i: number) => Math.abs(all.readInt16LE(i * 2));
  for (const sec of [1, 2, 3]) { let i = (sec - 0.1) * 48000; while (at(i) < 3000) i++; assert.ok(Math.abs(i / 48000 - sec) < 0.005, `nada detik ${sec} berbunyi di ${i / 48000}`); }
  assert.ok(!existsSync(join(DIR, 'recordings', id, 'layar.mkv')), 'potongan mentah dibuang setelah hasilnya lengkap');

  const placed = await call('POST', `/api/rekam/${id}/pasang`, {}), { project } = store.getProject(placed.projectId);
  const [clip] = project.clips, [cam] = project.overlays, [sound] = project.audio;
  assert.deepEqual([clip!.mediaId, clip!.in, clip!.out, clip!.fit], [r.media.layar, 0, 4, 'contain']);
  assert.ok(cam?.type === 'video' && cam.mediaId === r.media.kamera && cam.start === 0 && cam.in === 0 && cam.sync === r.media.layar && cam.duration === 4);
  assert.deepEqual([sound!.mediaId, sound!.start, sound!.sync], [r.media.sistem, 0, r.media.layar]);
  assert.deepEqual(project.markers.map((m) => m.t), [1.5, 2]);
  assert.equal(store.stepHistory(project.id, 'undo').project.clips.length, 0, 'satu langkah undo');
});

test('rekaman yang terputus bisa dipulihkan, suara yang tertinggal diisi hening', async () => {
  // Zoom otomatis diminta, tetapi klik di dalam tab tidak bisa dicatat: rekamannya tetap jadi.
  const { id } = await call('POST', '/api/rekam', { parts: [{ track: 'kamera', fps: 30 }, { track: 'mik' }], look: { ...REC_LOOK, zoom: true }, cursor: { label: 'web-contents-media-stream://1', width: 1, height: 1 } }) as Recording, video = await videoParts(3), whole = Buffer.concat(video);
  await send(id, 'kamera', [whole.subarray(0, whole.length - 20)]);
  await send(id, 'mik', audioParts(2));
  await call('PATCH', `/api/rekam/${id}`, { seconds: 2.5 });
  await call('POST', `/api/rekam/${id}/selesai`, {});
  const r = await done(id), info = await probe(store.getMedia(r.media.kamera!).path), len = (type: string) => Number(info.streams.find((s: any) => s.codec_type === type).duration);
  assert.equal(r.status, 'siap', r.error);
  assert.deepEqual([r.noClicks, r.clicks], [true, []]);
  assert.ok(len('video') > 2.9 && Math.abs(len('audio') - len('video')) < 0.05, `${len('video')} / ${len('audio')}`);
});

test('naskah tersimpan, bisa diubah, dan masuk trash saat dihapus', async () => {
  const s = await call('POST', '/api/naskah', { name: 'Pembuka', text: 'Halo' });
  assert.equal((await call('PUT', `/api/naskah/${s.id}`, { text: 'Halo semua' })).name, 'Pembuka');
  assert.deepEqual((await call('GET', '/api/naskah')).map((x: any) => x.text), ['Halo semua']);
  await call('DELETE', `/api/naskah/${s.id}`);
  assert.equal((await call('GET', '/api/naskah')).length, 0);
  assert.ok(readdirSync(join(DIR, 'trash')).some((f) => f.includes(s.id)));
});

test('klik dibaca dari catatan kursor, di luar bingkai dan selama jeda dilewati', async () => {
  assert.deepEqual(parseTarget('window:12345:0'), { kind: 'window', id: 12345 });
  assert.equal(parseTarget('web-contents-media-stream://1'), null);
  const file = join(DIR, 'kursor.txt'), line = (ms: number, x: number, y: number, down: number) => `${ms} ${x} ${y} ${down} 100 100 1000 500`;
  writeFileSync(file, [line(1000, 600, 350, 0), line(2000, 600, 350, 1), line(2100, 600, 350, 0), line(3000, 50, 50, 1), line(3100, 50, 50, 0), line(5000, 700, 350, 1), line(5100, 700, 350, 0), line(7000, 1100, 600, 1), '7001 11'].join('\n'));
  const clicks = await readCursor(file, (ms) => (ms >= 4000 && ms < 6000 ? null : (ms - 1000 - (ms >= 6000 ? 2000 : 0)) / 1000), [7100]);
  // Klik di detik ke-7 adalah tombol perekam sendiri.
  assert.deepEqual(clicks, [{ t: 1, x: 0.5, y: 0.5 }]);
});

test('zoom otomatis: klik berdekatan jadi satu, gambar kembali utuh, tepinya tidak terlewati', () => {
  const spots = spotsFromClicks([{ t: 5, x: 0.5, y: 0.5 }, { t: 6, x: 0.55, y: 0.5 }, { t: 20, x: 1, y: 0 }], 60), keys = zoomKeys([], spots, 0, 60), fov = (t: number) => cameraAt(keys, t).fov;
  assert.equal(spots.length, 2);
  assert.equal(fov(0), 100); assert.equal(fov(4), 100); assert.equal(fov(15), 100); assert.equal(fov(50), 100);
  assert.equal(fov(5), 55); assert.equal(fov(7), 55); assert.equal(fov(20.5), 55);
  const c = cameraAt(keys, 20.5);
  assert.ok(Math.abs(c.yaw - 22.5) < 0.01 && Math.abs(c.pitch - 22.5) < 0.01, JSON.stringify(c));
  assert.ok(keys.every((k, i) => !i || k.t > keys[i - 1]!.t));
  // Gerakan yang sudah dibuat pemakai di luar zoom tidak berubah.
  const own = [{ t: 0, yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0, ease: 'linear' as const }, { t: 40, yaw: 10, pitch: 0, roll: 0, fov: 80, lens: 0, ease: 'linear' as const }], mixed = zoomKeys(own, spots, 0, 60);
  for (const t of [2, 12, 30, 45]) assert.ok(Math.abs(cameraAt(mixed, t).fov - cameraAt(own, t).fov) < 0.6, `detik ${t}: ${cameraAt(mixed, t).fov} / ${cameraAt(own, t).fov}`);
});

test('memotong rekaman layar ikut memotong kamera dan suara komputer', () => {
  const media = { duration: 20, width: 1920, height: 1080, fps: 30 }, rec = { name: 'Uji', media: { layar: 'L', kamera: 'K', sistem: 'S' }, marks: [], clicks: [], look: REC_LOOK }, look = () => ({ ...media, kind: 'video', hasAudio: true }) as never;
  let p = createProject('Uji');
  p = applyOps(p, placeRecording(p, rec, () => media, newId).ops, look);
  const { ops } = cutOps(p, [{ clipId: p.clips[0]!.id, from: 5, to: 8 }]);
  p = applyOps(p, ops, look);
  assert.deepEqual(p.clips.map((c) => [c.in, c.out]), [[0, 5], [8, 20]]);
  for (const list of [p.overlays, p.audio] as { start: number; duration: number; in: number }[][]) {
    const spans = [...list].sort((a, b) => a.start - b.start).map((o) => [o.start, o.in, o.duration].map((v) => Math.round(v * 100) / 100));
    assert.deepEqual(spans, [[0, 0, 5], [5, 8, 12]]);
  }
});

test('membelah lalu menghapus bagian tengah: kamera dan suara komputer ikut, rekaman sesudahnya tidak hilang', () => {
  const media = { duration: 20, width: 1920, height: 1080, fps: 30 }, rec = { name: 'Uji', media: { layar: 'L', kamera: 'K', sistem: 'S' }, marks: [], clicks: [], look: REC_LOOK }, look = () => ({ ...media, kind: 'video', hasAudio: true }) as never;
  let p = createProject('Uji');
  p = applyOps(p, placeRecording(p, rec, () => media, newId).ops, look);
  p = applyOps(p, [{ op: 'clip.split', id: p.clips[0]!.id, at: 5 }], look);
  p = applyOps(p, [{ op: 'clip.split', id: p.clips[1]!.id, at: 8 }], look);
  assert.deepEqual([p.clips.length, p.overlays.length, p.overlays[0]!.duration], [3, 1, 20], 'membelah saja tidak mengubah kamera');
  const middle = p.clips[1]!.id, spans = (q: typeof p) => [q.overlays, q.audio].map((l) => [...(l as { start: number; in: number; duration: number }[])].sort((a, b) => a.start - b.start).map((o) => [o.start, o.in, o.duration].map((v) => Math.round(v * 100) / 100)));
  const cut = applyOps(p, [{ op: 'clip.remove', id: middle, ripple: true }], look), again = applyOps(p, [{ op: 'clip.remove', id: middle, ripple: true }], look);
  assert.deepEqual(spans(cut), [[[0, 0, 5], [5, 8, 12]], [[0, 0, 5], [5, 8, 12]]]);
  assert.deepEqual(cut.overlays.map((o) => o.id), again.overlays.map((o) => o.id), 'UI dan server mendapat id yang sama');
  // Kamera yang digabung dengan tulisan namanya dalam satu grup tetap serempak dengan layar.
  const cam = p.overlays[0]!.id;
  let g = applyOps(p, [{ op: 'overlay.add', overlay: { type: 'text', id: 'nama', text: 'Nama', start: 1, duration: 3 } }], look);
  g = applyOps(g, [cam, 'nama'].map((id) => ({ op: 'overlay.update' as const, id, patch: { group: 'grup' } })), look);
  g = applyOps(g, [{ op: 'clip.remove', id: middle, ripple: true }], look);
  assert.deepEqual(spans({ ...g, overlays: g.overlays.filter((o) => o.type === 'video') }), [[[0, 0, 5], [5, 8, 12]], [[0, 0, 5], [5, 8, 12]]]);
  assert.equal(g.overlays.find((o) => o.id === 'nama')!.start, 1);
});

test('bayangan: gelap di dekat bingkai, hilang di kejauhan', () => {
  const box = { x: 100, y: 100, width: 800, height: 400, corner: 20 };
  assert.ok(shadowAt(500, 300, box, 1000, 600, 1) > 0.6);
  assert.equal(shadowAt(20, 20, box, 1000, 600, 1), 0);
  assert.equal(shadowAt(500, 300, box, 1000, 600, 0), 0);
  assert.equal(Clip.parse({ id: 'c', mediaId: 'm', in: 0, out: 1 }).shadow, 0, 'proyek lama tidak berubah');
});
test('rekaman yang dibuang selagi klik dicatat langsung masuk trash', { skip: process.platform !== 'win32' && 'pencatat klik hanya ada di Windows' }, async () => {
  const { id } = await call('POST', '/api/rekam', { parts: [{ track: 'layar', fps: 30 }], cursor: { label: 'screen:0:0', width: 1920, height: 1080 } });
  await new Promise((r) => setTimeout(r, 400));
  await call('DELETE', `/api/rekam/${id}`);
  assert.ok(!(await call('GET', '/api/rekam')).recordings.some((r: Recording) => r.id === id));
  assert.ok(readdirSync(join(DIR, 'trash')).some((f) => f.startsWith(`rekaman-${id}-`)));
});
