/** Street View: letak dan arah dari jejak, koordinat yang ditempel, tanda di JPEG, dan file hasil untuk diunggah. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { makeRoute, readTrail, type Fix } from '../shared/gpx.ts';
import type { Media } from '../shared/project.ts';
import { bearing, checkTrack, compass, courseAt, framesFor, photoChecks, placeAt, readPlace, trackOf, trackOfRoute, videoChecks } from '../shared/streetview.ts';

const dir = mkdtempSync(join(tmpdir(), 'wastra-sv-'));
process.env.EDITOR_WORKSPACE = dir;
const { gpu } = await import('../server/lib/gpu.ts'), { ffmpeg, probe } = await import('../server/lib/ffmpeg.ts'), store = await import('../server/lib/store.ts'), { importFile } = await import('../server/media.ts');
const { tagPano } = await import('../server/lib/pano-photo.ts'), { streetPhoto, streetVideo } = await import('../server/features/streetview.ts'), { cancelJob, listJobs } = await import('../server/lib/jobs.ts'), { DIR } = await import('../server/lib/paths.ts');
const { opencl } = await gpu(), START = Date.UTC(2026, 7, 14, 5, 42, 0) / 1000;
/** Berjalan ke timur di Bali, 1,4 m/detik; `lost` = detik tanpa sinyal. */
const walk = (seconds: number, lost: [number, number] = [0, 0], from = START): Fix[] => Array.from({ length: seconds + 1 }, (_, i) => ({ t: from + i, lat: -8.45, lon: 115.35 + (i * 1.4) / 110_110, ele: 500 + i * 0.05 })).filter((_, i) => i <= lost[0] || i >= lost[1]);

test('koordinat yang ditempel dibaca dalam semua bentuk yang umum, dan yang meragukan ditolak', () => {
  const near = (s: string, lat: number, lon: number) => { const p = readPlace(s); assert.ok(p && Math.abs(p.lat - lat) < 1e-4 && Math.abs(p.lon - lon) < 1e-4, `${s} -> ${JSON.stringify(p)}`); };
  near('-8.4095, 115.1889', -8.4095, 115.1889); near(' -8.4095 115.1889 ', -8.4095, 115.1889); near('-8,4095 115,1889', -8.4095, 115.1889); near('-8,4095; 115,1889', -8.4095, 115.1889);
  near('8°24\'34.2"S 115°11\'20.0"E', -8.40950, 115.18889); near('8° 24\' 34,2" LS, 115° 11\' 20" BT', -8.4095, 115.18889);
  near('https://www.google.com/maps/@-8.4095,115.1889,17z', -8.4095, 115.1889); near('https://www.google.com/maps?q=-8.4095,115.1889', -8.4095, 115.1889);
  near('https://www.google.com/maps/place/Pura/@-8.5,115.2,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d-8.4095!4d115.1889', -8.4095, 115.1889);
  for (const s of ['', 'pantai', 'https://maps.app.goo.gl/abc123', '115.1889', '-98.4, 115.1', '-8.4, 215.1', '0, 0', '8°24\'S 7°11\'N']) assert.equal(readPlace(s), null, s);
});

test('letak dan arah dibaca dari jejak, dan tidak dikarang saat diam atau saat GPS terputus', () => {
  const t = trackOf(walk(300, [100, 200]));
  assert.deepEqual([0, 45, 90, 180, 270].map((d) => compass(d)), ['utara', 'timur laut', 'timur', 'selatan', 'barat']); assert.ok(Math.abs(bearing({ lat: 0, lon: 0 }, { lat: -1, lon: 0 }) - 180) < 1e-6);
  assert.ok(Math.abs(placeAt(t, START + 50.5)!.lon - (115.35 + (50.5 * 1.4) / 110_110)) < 1e-7); assert.equal(courseAt(t, START + 50), 90);
  assert.equal(placeAt(t, START + 150), null); assert.equal(placeAt(t, START - 5), null); assert.equal(placeAt(t, START + 400), null);
  assert.equal(courseAt(trackOf(walk(60).map((p) => ({ ...p, lon: 115.35 }))), START + 30), null);
});

test('rute yang dijarangkan diisi lagi tiap detik, tetapi GPS yang terputus tetap terlihat', () => {
  const whole = trackOfRoute({ ...makeRoute({ name: '', points: walk(7000), places: [] }, 'x') }), c = checkTrack(whole, START, START + 7000);
  assert.ok(c.longestGap <= 1.5 && c.covered > 0.999, JSON.stringify(c)); assert.ok(Math.abs(c.meters - 9800) < 150 && c.top >= 4 && c.top <= 7);
  const broken = checkTrack(trackOfRoute(makeRoute({ name: '', points: walk(7000, [3000, 3060]), places: [] }, 'x')), START, START + 7000); assert.ok(broken.longestGap >= 50, `sela ${broken.longestGap}`);
  assert.ok(checkTrack(trackOfRoute(makeRoute({ name: '', points: walk(300, [100, 112]), places: [] }, 'x')), START, START + 300).longestGap >= 11);
  assert.deepEqual(trackOfRoute({ start: null, points: [] }), []);
});

test('pemeriksaan memakai batas dari Google', () => {
  const good = checkTrack(trackOf(walk(200)), START, START + 200), bad = (s: number, w: number, c: typeof good | null) => videoChecks(s, w, c).filter((x) => !x.ok).map((x) => x.text).join(' ');
  assert.equal(bad(200, 7680, good), ''); assert.match(bad(60, 7680, good), /2 menit/); assert.match(bad(4000, 7680, good), /60 menit/); assert.match(bad(200, 2880, good), /terlalu kecil/);
  assert.match(bad(200, 7680, null), /Belum ada jejak/); assert.match(bad(200, 7680, { ...good, covered: 0.5 }), /50%/); assert.match(bad(200, 7680, { ...good, longestGap: 8 }), /8 detik/); assert.match(bad(200, 7680, { ...good, covered: 0 }), /tidak bertemu/); assert.match(bad(200, 7680, { ...good, top: 400 }), /lompatan/);
  assert.deepEqual([5, 44, 60, 90].map((v) => framesFor(v)), [5, 5, 7, 10]); assert.equal(framesFor(90, 8), 8);
  assert.deepEqual(photoChecks({ width: 3840, height: 1920, bytes: 8e6, place: null, heading: null }).map((x) => x.ok), [true, true, false, false]);
  assert.equal(photoChecks({ width: 2880, height: 1440, bytes: 80e6, place: null, heading: 0 }).filter((x) => !x.ok).length, 3);
});

/** Pembaca EXIF kecil yang tidak berbagi kode dengan penulisnya. */
function exifOf(jpg: Buffer) {
  assert.equal(jpg.toString('latin1', 6, 10), 'Exif'); assert.equal(jpg[2], 0xff); assert.equal(jpg[3], 0xe1);
  const b = jpg.subarray(12), size: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 }, read = (at: number) => {
    const out: Record<number, any> = {}; let last = -1;
    for (let i = 0; i < b.readUInt16LE(at); i++) { const o = at + 2 + i * 12, tag = b.readUInt16LE(o), type = b.readUInt16LE(o + 2), n = b.readUInt32LE(o + 4), len = n * size[type]!, p = len > 4 ? b.readUInt32LE(o + 8) : o + 8; assert.ok(tag > last, 'tag harus urut'); last = tag; out[tag] = type === 2 ? b.toString('latin1', p, p + n - 1) : type === 5 ? Array.from({ length: n }, (_, k) => b.readUInt32LE(p + k * 8) / b.readUInt32LE(p + k * 8 + 4)) : type === 4 ? b.readUInt32LE(p) : b[p]; }
    return out;
  };
  const main = read(b.readUInt32LE(4)); return { main, sub: read(main[0x8769]), gps: read(main[0x8825]) };
}
test('tanda foto 360 dan letaknya bisa dibaca kembali, dan gambarnya tidak berubah', async () => {
  const c = createCanvas(64, 32), x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 64, 32);
  const raw = c.toBuffer('image/jpeg', 90), jpg = tagPano(raw, { width: 3840, height: 1920, place: { lat: -8.99999999, lon: 115.5, ele: -3.25 }, heading: 271.5, time: START + 3725, utc: true, zone: 480, camera: 'Insta360 X5' }), e = exifOf(jpg);
  assert.deepEqual([e.gps[1], e.gps[2], e.gps[3], e.gps[4], e.gps[5], e.gps[6], e.gps[17]], ['S', [9, 0, 0], 'E', [115, 30, 0], 1, [3.25], [271.5]]);
  assert.deepEqual([e.main[0x0110], e.sub[0x9003], e.sub[0x9011], e.gps[29], e.gps[7]], ['Insta360 X5', '2026:08:14 14:44:05', '+08:00', '2026:08:14', [6, 44, 5]]);
  assert.match(jpg.toString('latin1'), /<GPano:ProjectionType>equirectangular<.*<GPano:FullPanoWidthPixels>3840<.*<GPano:PoseHeadingDegrees>271\.5</s);
  const plain = tagPano(raw, { width: 3840, height: 1920, place: null, heading: null, time: START, utc: false, zone: 0, camera: '' }), p = exifOf(plain);
  assert.doesNotMatch(plain.toString('latin1'), /PoseHeading/); assert.deepEqual([p.gps[2], p.gps[7], p.sub[0x9011]], [undefined, undefined, undefined], 'yang tidak diketahui tidak ditulis');
  assert.equal(tagPano(jpg, { width: 3840, height: 1920, place: null, heading: null, time: null, utc: false, zone: 0, camera: '' }).toString('latin1').split('GPano:ProjectionType>').length, 3, 'tanda lama diganti, bukan ditumpuk');
  const a = await loadImage(raw), b = await loadImage(jpg); assert.deepEqual([b.width, b.height], [a.width, a.height]);
});

test('foto dan video yang dibuat memakai letak, jam, dan tengah yang benar', { skip: !opencl && 'butuh OpenCL' }, async () => {
  // Empat warna di empat arah: tengah = hijau, kanan (yaw 90) = merah.
  const file = join(dir, 'pano.mp4'), color = (c: string, x: number) => `drawbox=x=${x}:y=0:w=480:h=960:color=${c}:t=fill`;
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `color=blue:s=1920x960:r=30:d=6,${color('green', 720)},${color('red', 1200)}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-metadata', `creation_time=${new Date((START + 10) * 1000).toISOString()}`, file] });
  const m: Media = await importFile(file); for (let i = 0; i < 400 && store.findMedia(m.id)?.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.findMedia(m.id)!.is360, true);
  const { id } = store.addProject('sv').project;
  await assert.rejects(streetVideo(id, { mediaId: m.id }), /memerlukan jejak GPS/); await assert.rejects(streetPhoto(id, { mediaId: m.id, place: 'pantai' }), /tidak terbaca/);
  const alone = await streetPhoto(id, { mediaId: m.id, t: 1, yaw: 90, place: '-8.4095, 115.1889' }), img = await loadImage(readFileSync(alone.path)), c = createCanvas(img.width, img.height), x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const mid = x.getImageData(img.width / 2, img.height / 2, 1, 1).data; assert.ok(mid[0]! > 180 && mid[1]! < 80, `yaw 90 di tengah: ${mid}`);
  const e = exifOf(readFileSync(alone.path)); assert.ok(Math.abs(e.gps[2][0] + e.gps[2][1] / 60 + e.gps[2][2] / 3600 - 8.4095) < 1e-6); assert.equal(e.gps[7], undefined, 'jam UTC tidak diketahui tanpa jejak');
  const gpx = `<gpx version="1.1"><trk><trkseg>${walk(40).map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><time>${new Date(p.t! * 1000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
  store.editProject(id, [{ op: 'route.add', route: { ...makeRoute(readTrail(gpx), 'jejak'), id: 'rute_1' } }]);
  assert.deepEqual(exifOf(readFileSync((await streetPhoto(id, { mediaId: m.id, t: 2 })).path)).gps[7], [5, 42, 12]);
  const job = await streetVideo(id, { mediaId: m.id, from: 0.4, width: 1920 }); let now = job;
  for (let i = 0; i < 600 && (now.status === 'queued' || now.status === 'running'); i++) { await new Promise((r) => setTimeout(r, 50)); now = listJobs().find((j) => j.id === job.id)!; }
  assert.equal(now.status, 'done', now.error); const out = now.output!, info = await probe(out.path), v = info.streams.find((s: any) => s.codec_type === 'video'), track = readTrail(readFileSync(out.path.replace(/\.mp4$/, '.gpx'), 'utf8'));
  assert.deepEqual([v.width, v.height, v.r_frame_rate, info.streams.length], [1920, 960, '5/1', 1]); assert.ok(readFileSync(out.path).includes('GSpherical:Spherical'));
  assert.equal(Date.parse(info.format.tags.creation_time) / 1000, START + 11, 'mulai di detik bulat berikutnya'); assert.ok(track.points[0]!.t! <= START + 11 && track.points.at(-1)!.t! >= START + 16);
  // Dua foto pada detik yang sama tidak saling menimpa.
  const two = await Promise.all([0, 90].map((yaw) => streetPhoto(id, { mediaId: m.id, t: 1, yaw }))); assert.notEqual(two[0]!.file, two[1]!.file);
  // Dibatalkan di tengah jalan: tidak ada video setengah jadi di folder hasil.
  const half = () => readdirSync(DIR.exports).filter((f) => f.includes('.part.')), stop = await streetVideo(id, { mediaId: m.id, from: 0.4, width: 1920, fps: 'own' });
  for (let i = 0; i < 2000 && !half().length && stop.status !== 'done'; i++) await new Promise((r) => setTimeout(r, 5));
  cancelJob(stop.id); for (let i = 0; i < 100 && half().length; i++) await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(half(), []);
});
