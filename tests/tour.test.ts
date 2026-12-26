/** Tur virtual: isi yang tersimpan, letak titik di layar, dan paket yang bisa dibuka tanpa internet serta tanpa data dari komputer pemakai. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Media } from '../shared/project.ts';
import { arriving, inkFor, PAGE_TEXT, widthFor, type TourPage } from '../shared/tour-page.ts';
import { linkPlaces, removePlace, Tour, tourNotes } from '../shared/tour.ts';
import { across, aim, onScreen } from '../web/src/viewer/sphere.ts';

const dir = mkdtempSync(join(tmpdir(), 'wastra-tur-'));
process.env.EDITOR_WORKSPACE = dir;
const { gpu } = await import('../server/lib/gpu.ts'), { DIR } = await import('../server/lib/paths.ts'), store = await import('../server/lib/store.ts'), { importFile } = await import('../server/media.ts'), { listJobs } = await import('../server/lib/jobs.ts'), { unzip } = await import('../server/lib/zip.ts');
const { addTour, dataJs, exportTour, getTour, indexHtml, listTours, photoJs, removeTour, saveTour, tourFile } = await import('../server/lib/tours.ts');
const { opencl } = await gpu();
const make = (places: object[], more: object = {}) => Tour.parse({ id: 'tur_x', name: 'Desa', createdAt: '', updatedAt: '', places, ...more });
const at = (id: string, spots: object[] = [], more: object = {}) => ({ id, mediaId: `med_${id}`, name: id.toUpperCase(), spots, ...more }), to = (id: string, target: string, yaw = 0) => ({ id, kind: 'go', yaw, pitch: 0, to: target });

test('titik ke tempat lain ikut membuat titik kembali sekali saja, dan ikut hilang bersama tempatnya', () => {
  let t = linkPlaces(make([at('a'), at('b', [], { look: { yaw: 100, pitch: 0, fov: 90 } })]), 'a', 'b', { yaw: 20, pitch: -5 }, true, 's1');
  assert.deepEqual([t.places[0]!.spots[0]!.id, t.places[0]!.spots[0]!.to, t.places[1]!.spots[0]!.to, t.places[1]!.spots[0]!.yaw], ['s1', 'b', 'a', -80]);
  t = linkPlaces(t, 'a', 'b', { yaw: 60, pitch: 0 }, true);
  assert.equal(t.places[0]!.spots.length, 2); assert.equal(t.places[1]!.spots.length, 1);
  const left = removePlace(t, 'b'); assert.equal(left.places.length, 1); assert.equal(left.places[0]!.spots.length, 0); assert.equal(t.places.length, 2);
});

test('yang membuat pengunjung tersesat disebutkan: tanpa nama, jalan buntu, tidak tercapai, titik kosong', () => {
  assert.deepEqual(tourNotes(make([at('a')])), []);
  assert.deepEqual(tourNotes(make([at('a', [to('s1', 'b')]), at('b', [to('s2', 'a')])])), []);
  const n = tourNotes(make([at('a', [to('s1', 'b')]), at('b', [], { name: ' ' }), at('c', [to('s2', 'a'), { id: 's3', kind: 'info', yaw: 0, pitch: 0 }])]));
  assert.deepEqual(n.map((x) => x.place), ['b', 'b', 'c', 'c']);
  assert.match(n[0]!.text, /belum punya nama/); assert.match(n[1]!.text, /belum ada titik/); assert.match(n[2]!.text, /belum bisa dicapai/); assert.match(n[3]!.text, /masih kosong/);
});

test('titik yang diseret jatuh tepat di bawah penunjuk, juga saat menengadah dan di layar tegak', () => {
  for (const [w, h] of [[1280, 720], [390, 844]] as const) for (const look of [{ yaw: 0, pitch: 0, fov: 90 }, { yaw: 170, pitch: 40, fov: 60 }, { yaw: -95, pitch: -65, fov: 110 }]) for (const [x, y] of [[w / 2, h / 2], [w * 0.1, h * 0.9], [w * 0.85, h * 0.2]] as const) {
    const l = across(look, w, h), a = aim(l, x, y, w, h), p = onScreen(l, a.yaw, a.pitch, w, h)!;
    assert.ok(Math.hypot(p.x - x, p.y - y) < 0.01, `${w}x${h} ${JSON.stringify(look)} ${x},${y} -> ${JSON.stringify(p)}`);
  }
  assert.equal(onScreen({ yaw: 0, pitch: 0, fov: 90 }, 180, 0, 100, 100), null);
});

test('tiba dengan membelakangi jalan pulang, dan foto berat hanya dimuat bila memang diperlukan', () => {
  const page = { places: [{ look: { yaw: 5, pitch: 3, fov: 80 }, spots: [{ kind: 'go', yaw: 0, pitch: 0, to: 1, label: '' }] }, { look: { yaw: 70, pitch: 0, fov: 90 }, spots: [{ kind: 'go', yaw: 150, pitch: -10, to: 0, label: '' }] }] } as unknown as TourPage;
  assert.deepEqual(arriving(page, 0, 1), { yaw: -30, pitch: 0, fov: 90 }); assert.deepEqual(arriving(page, null, 1), page.places[1]!.look);
  const all = [1024, 4096, 7680], o = { pixels: 1920, fov: 90, max: 16384, frugal: false };
  assert.equal(widthFor(all, o), 7680); assert.equal(widthFor(all, { ...o, pixels: 1000 }), 4096); assert.equal(widthFor(all, { ...o, frugal: true }), 4096); assert.equal(widthFor(all, { ...o, max: 4096 }), 4096); assert.equal(widthFor([800], o), 800); assert.equal(widthFor([1024, 4096], { ...o, max: 2048 }), 1024);
  assert.deepEqual([inkFor('#f2b632'), inkFor('#ffffff'), inkFor('#123a7a'), inkFor('#000000')], ['#111111', '#111111', '#ffffff', '#ffffff']);
  assert.deepEqual(Object.keys(PAGE_TEXT.en), Object.keys(PAGE_TEXT.id));
});

test('tersimpan utuh, dua jendela tidak saling menimpa, dan yang dihapus masuk trash', () => {
  const t = addTour('  Desa  '); assert.equal(t.name, 'Desa'); assert.equal(addTour(' ').name, 'Tur virtual');
  const a = saveTour(t.id, { ...t, text: 'Halo', id: 'tur_lain', createdAt: 'x' }); assert.deepEqual([a.id, a.rev, a.text, a.createdAt], [t.id, 1, 'Halo', t.createdAt]);
  assert.throws(() => saveTour(t.id, { ...t, text: 'Lama' }), (e: { status?: number }) => e.status === 409); assert.equal(getTour(t.id).text, 'Halo');
  assert.throws(() => saveTour(t.id, { ...a, accent: 'red;}' }), /tidak sesuai/); assert.throws(() => saveTour(t.id, { ...a, places: [at('a', [], { look: { yaw: 0, pitch: 0, fov: 500 } })] }), /tidak sesuai/);
  for (const bad of ['../data', 'tur_../x', 'prj_1']) assert.throws(() => getTour(bad), /tidak ditemukan/);
  assert.deepEqual(readdirSync(DIR.tours).filter((f) => !f.endsWith('.json')), []);
  removeTour(t.id); assert.equal(listTours().some((x) => x.id === t.id), false); assert.ok(readdirSync(DIR.trash).some((f) => f.startsWith(t.id)));
  assert.throws(() => exportTour(addTour('Kosong').id), /belum punya tempat/);
});

test('teks pemakai tidak bisa keluar dari halaman atau skripnya', () => {
  const nasty = '</script><img src=x onerror=alert(1)> & "kutip" \u2028 $&', page: TourPage = { lang: 'id', name: nasty, text: nasty, accent: '#f2b632', start: 0, places: [{ name: nasty, text: '', look: { yaw: 0, pitch: 0, fov: 90 }, photo: 1, widths: [1024], spots: [] }] }, html = indexHtml(page), js = dataJs(page), box: { window: { TUR?: TourPage } } = { window: {} };
  assert.ok(!html.includes('<img')); assert.equal(html.match(/<\/script>/g)!.length, 2); assert.ok(!html.includes('type="module"') && !/https?:/.test(html));
  assert.ok(!js.includes('</script')); vm.runInNewContext(js, box); assert.equal(box.window.TUR!.name, nasty);
  let got: string[] = []; vm.runInNewContext(photoJs('1-1024', Buffer.from('abc')), { TUR_FOTO: (...a: string[]) => { got = a; } }); assert.deepEqual(got, ['1-1024', 'data:image/webp;base64,YWJj']);
});

test('paket hasil lengkap, bisa dibuka dari folder, dan tidak memuat nama rekaman atau jalur file', { skip: !opencl && 'butuh OpenCL', timeout: 180_000 }, async () => {
  const wide = createCanvas(2048, 1024), x = wide.getContext('2d'); x.fillStyle = '#204060'; x.fillRect(0, 0, 2048, 1024); x.fillStyle = '#ff2020'; x.fillRect(1024 + 512 - 40, 472, 80, 80);
  const small = createCanvas(300, 200); small.getContext('2d').fillRect(0, 0, 300, 200);
  const { writeFileSync } = await import('node:fs'), secret = 'rahasia-rekaman-asli', add = async (name: string, data: Buffer, is360: boolean): Promise<Media> => { const f = join(dir, name); writeFileSync(f, data); const m = await importFile(f, { is360 }); for (let i = 0; i < 400 && store.findMedia(m.id)?.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 50)); return store.getMedia(m.id); };
  const pano = await add(`${secret}.png`, await wide.encode('png'), true), picture = await add(`${secret}-kecil.png`, await small.encode('png'), false);
  // Penampilnya dibangun di folder uji, karena uji berjalan sebelum `npm run build`.
  const { buildTour } = await import('../web/tur.build.ts'); await buildTour(join(dir, 'dist')); DIR.web = join(dir, 'dist');
  const viewer = readFileSync(join(DIR.web, 'tur.js'), 'utf8'); assert.ok(viewer.length < 60_000, `${viewer.length}`); assert.doesNotMatch(viewer, /^\s*(import|export)\b|\bfetch\(|XMLHttpRequest|https?:\/\/(?!www\.w3\.org)/m);

  const t = addTour('Desa Wisata'), saved = saveTour(t.id, { ...t, places: [
    { id: 'gerbang', mediaId: pano.id, stab: 'off', name: 'Gerbang', spots: [to('s1', 'balai', 90), { id: 's2', kind: 'info', yaw: 10, pitch: 0, label: 'Pohon', image: picture.id }, { id: 's3', kind: 'info', yaw: 0, pitch: 0 }] },
    { id: 'balai', mediaId: pano.id, stab: 'off', name: '', spots: [to('s4', 'gerbang'), to('s5', 'sudah-hilang')] }] });
  assert.throws(() => store.removeMedia(pano.id), /tur “Desa Wisata”/); assert.throws(() => store.removeMedia(picture.id), /tur “Desa Wisata”/);
  const job = exportTour(saved.id); let now = job;
  for (let i = 0; i < 1200 && (now.status === 'queued' || now.status === 'running'); i++) { await new Promise((r) => setTimeout(r, 50)); now = listJobs().find((j) => j.id === job.id)!; }
  assert.equal(now.status, 'done', now.error ?? '');
  const folder = (now.result as { folder: string }).folder, files = (d: string, p = ''): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f), `${p}${f}/`) : [p + f])).sort();
  // Fotonya hanya 2048 piksel, jadi tidak ada ukuran besar yang diada-adakan.
  assert.deepEqual(files(folder), ['BACA-DULU.txt', 'foto/1-1024.js', 'foto/1-2048.js', 'foto/2-1024.js', 'foto/2-2048.js', 'gambar/1.webp', 'index.html', 'isi.js', 'tur.js']);
  const box: { window: { TUR?: TourPage } } = { window: {} }; vm.runInNewContext(readFileSync(join(folder, 'isi.js'), 'utf8'), box); const page = JSON.parse(JSON.stringify(box.window.TUR)) as TourPage;
  assert.deepEqual(page.places.map((p) => [p.name, p.widths, p.spots.map((s) => [s.kind, s.to ?? null, s.label])]), [['Gerbang', [1024, 2048], [['go', 1, 'Tempat 2'], ['info', null, 'Pohon']]], ['Tempat 2', [1024, 2048], [['go', 0, 'Gerbang']]]]);
  assert.deepEqual(page.places[0]!.spots[1]!.image, { file: 'gambar/1.webp', width: 300, height: 200 });
  const leaks = [secret, dir, basename(dir), pano.id, picture.id, t.id, 'gerbang"', 'mediaId', 's1'];
  for (const f of files(folder)) { const raw = readFileSync(join(folder, f)), photo = /base64,([^"]+)"/.exec(raw.toString('latin1')), body = photo ? Buffer.concat([raw.subarray(0, 80), Buffer.from(photo[1]!, 'base64')]) : raw; for (const s of leaks.slice(0, f === 'tur.js' || photo || f.endsWith('.webp') ? 6 : undefined)) assert.ok(!body.includes(s), `${f} memuat ${s}`); assert.ok(!body.includes('EXIF') && !body.includes('http://ns.adobe.com'), f); }
  // Kotak merah di 90 derajat ke kanan harus tetap di sana.
  const data = /base64,([^"]+)"/.exec(readFileSync(join(folder, 'foto', '1-2048.js'), 'latin1'))![1]!, img = await loadImage(Buffer.from(data, 'base64')), c = createCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0);
  assert.deepEqual([img.width, img.height], [2048, 1024]); const red = g.getImageData(1536, 512, 1, 1).data, blue = g.getImageData(400, 512, 1, 1).data; assert.ok(red[0]! > 200 && red[1]! < 80, `${red}`); assert.ok(blue[0]! < 80 && blue[2]! > 60, `${blue}`);
  const out = join(dir, 'ekstrak'); await unzip(`${folder}.zip`, out, (n) => n); assert.deepEqual(files(out), files(folder).map((f) => `tur-desa-wisata/${f}`)); for (const f of files(folder)) assert.ok(readFileSync(join(out, 'tur-desa-wisata', f)).equals(readFileSync(join(folder, f))), f);
  assert.equal(String((await tourFile(t.id, 'isi.js')).data), readFileSync(join(folder, 'isi.js'), 'utf8')); await assert.rejects(tourFile(t.id, 'gambar/9.webp'), /tidak ditemukan/); await assert.rejects(tourFile(t.id, 'foto/9-1024.js'), /tidak ditemukan/); await assert.rejects(tourFile(t.id, '../data.json'), /tidak ditemukan/);
  assert.deepEqual(readdirSync(DIR.exports).filter((f) => f.includes('.part')), []); assert.ok(existsSync(`${folder}.zip`));
});
