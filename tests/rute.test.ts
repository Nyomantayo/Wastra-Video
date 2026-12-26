/** Rute perjalanan: jejak GPX dan KML, pencocokan jam kamera, GPS di rekaman 360, dan gambarnya di hasil ekspor. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeRoute, meters, nearest, readTrail, ROUTE_POINTS, writeGpx, type Fix } from '../shared/gpx.ts';
import { applyOps, createProject, type OpInput } from '../shared/ops.ts';
import type { Media, Overlay, Project, Route } from '../shared/project.ts';
import { planOf } from '../shared/route-map.ts';
import { clockOf, coverOf, guessOffset, liveOf, liveValues, routeAt, routeKm, routeOverlays, spansOf, widestValues } from '../shared/route.ts';

const dir = mkdtempSync(join(tmpdir(), 'wastra-rute-'));
process.env.EDITOR_WORKSPACE = dir;
const { ffmpeg } = await import('../server/lib/ffmpeg.ts'), { gpu } = await import('../server/lib/gpu.ts'), { Graph } = await import('../server/lib/graph.ts'), { ROOT } = await import('../server/lib/paths.ts');
const { readGps } = await import('../server/lib/insv.ts'), { recordedAt } = await import('../server/lib/recorded.ts'), { trailOf } = await import('../server/features/rute.ts'), store = await import('../server/lib/store.ts');
const { opencl } = await gpu();

const START = Date.UTC(2026, 7, 14, 1, 0, 0) / 1000, LAT = -7.2, LON = 109.9, M = 1 / 111320;
/** Sejuta acak yang selalu sama. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
/** Jalan ke utara 1,5 m/dtk selama 10 menit, berhenti 10 menit, lalu ke timur 10 menit; GPS bergetar +-1 m dan jalannya naik 90 m. */
function walk(shake = 2): Fix[] {
  const r = dice(7), out: Fix[] = [], c = Math.cos(LAT * Math.PI / 180);
  for (let s = 0; s <= 1800; s++) {
    const n = Math.min(s, 600) * 1.5, e = Math.max(0, s - 1200) * 1.5;
    out.push({ lat: LAT + (n + r() * shake) * M, lon: LON + ((e + r() * shake) * M) / c, ele: 2000 + Math.min(s, 600) * 0.15 + r() * 1.5, t: START + s });
  }
  return out;
}
const route = (extra: Partial<Route> = {}): Route => ({ id: 'r', ...makeRoute({ name: 'Uji', points: walk(), places: [{ name: 'Kawah', lat: LAT + 450 * M, lon: LON }] }, ''), ...extra });

test('GPX: awalan nama, atribut terbalik, entitas, titik kosong, dan nama tempat', () => {
  const t = readTrail(`<?xml version="1.0"?><gpx xmlns="x"><metadata><name>Berkas</name></metadata><wpt lat="-7.2" lon='109.9'><name>Kopi &amp; Teh &#233;</name></wpt>
    <trk><name><![CDATA[Naik <b>Gunung]]></name><trkseg><trkpt lon="109.9" lat="-7.2"><ele>2000.5</ele><time>2026-08-14T01:00:00Z</time></trkpt><trkpt lat="0" lon="0"/><ns:trkpt lat="-7.201" lon="109.901"><ns:ele>2010</ns:ele><ns:time>2026-08-14T08:00:10+07:00</ns:time></ns:trkpt></trkseg></trk></gpx>`);
  assert.equal(t.name, 'Naik Gunung'); assert.deepEqual(t.places, [{ name: 'Kopi & Teh é', lat: -7.2, lon: 109.9 }]);
  assert.deepEqual(t.points, [{ lat: -7.2, lon: 109.9, ele: 2000.5, t: START }, { lat: -7.201, lon: 109.901, ele: 2010, t: START + 10 }]);
  const again = readTrail(writeGpx('A & B', t.points)); assert.equal(again.name, 'A & B'); assert.deepEqual(again.points, t.points);
  assert.equal(readTrail('<gpx><rte><name>Rencana</name><rtept lat="1" lon="2"><name>A</name></rtept><rtept lat="1.1" lon="2"/></rte></gpx>').points.length, 2);
});
test('KML dari Google My Maps, dan file lain ditolak dengan petunjuk', () => {
  const t = readTrail('<kml><Document><name>Peta desa</name><Placemark><name>Jalur</name><LineString><coordinates>\n 109.9,-7.2,0 109.91,-7.2,0 109.91,-7.21,0 </coordinates></LineString></Placemark><Placemark><name>Balai desa</name><Point><coordinates>109.91,-7.2,0</coordinates></Point></Placemark></Document></kml>');
  const r = makeRoute(t, ''); assert.deepEqual([r.name, r.start, r.points.length, r.points[0]![3]], ['Peta desa', null, 3, null]);
  assert.ok(Math.abs(r.points[2]![5] - 2.217) < 0.01); assert.deepEqual(r.places.map((p) => [p.name, Math.round(p.km * 100)]), [['Balai desa', 110]]);
  assert.throws(() => trailOf(Buffer.from('PK\x03\x04'), 'a.kmz'), /KML/); assert.throws(() => trailOf(Buffer.from('halo'), 'a.gpx'), /bukan file GPX/); assert.throws(() => makeRoute({ name: '', points: [], places: [] }, ''), /tidak berisi jejak/);
});
test('jarak, laju, dan tanjakan tidak membesar karena getaran GPS', () => {
  const r = route(), raw = walk().reduce((s, p, i, a) => s + (i ? meters(a[i - 1]!, p) : 0), 0) / 1000;
  assert.ok(Math.abs(routeKm(r) - 1.8) < 0.08, `${routeKm(r)} km dari 1,8`); assert.ok(raw > 2.2, `tanpa penyaring ${raw} km`);
  assert.ok(Math.abs(r.points.at(-1)![6] - 90) < 8, `menanjak ${r.points.at(-1)![6]} m`); assert.ok(r.points.length <= 1200 && r.points.length > ROUTE_POINTS * 0.8);
  assert.ok(Math.abs(routeAt(r, 0, 300).speed! - 5.4) < 1); assert.ok(routeAt(r, 0, 900).speed! < 0.8, 'berhenti');
  assert.equal(routeAt(r, 0, 100).place, ''); assert.equal(routeAt(r, 0, 1000).place, 'Kawah');
  // Satu titik yang salah baca satelit tidak ikut dihitung.
  const p = walk(0); p[500] = { ...p[500]!, lat: p[500]!.lat + 3000 * M }; assert.ok(Math.abs(routeKm({ id: 'x', ...makeRoute({ name: '', points: p, places: [] }, '') }) - 1.8) < 0.03);
  assert.equal(nearest(r.points, { lat: LAT, lon: LON }).km, 0);
});
test('jam kamera yang menulis waktu setempat seolah UTC dicocokkan sendiri; jam yang benar tidak digeser', () => {
  const r = route({ zone: 420 }), day = (from: number) => [{ from: START + from, to: START + from + 300 }];
  assert.deepEqual(guessOffset(r, day(600)), { offset: 0, covered: 1 });
  assert.equal(guessOffset(r, day(600 + 7 * 3600)).offset, -7 * 3600); assert.equal(guessOffset(r, day(600 + 8 * 3600)).offset, -8 * 3600);
  assert.equal(guessOffset(r, day(40 * 86400)).covered, 0);
  assert.equal(coverOf(r, []), null); assert.equal(coverOf({ ...r, offset: -7 * 3600 }, day(7 * 3600 + 1650)), 0.5);
  const tag = (t: string, k = 'creation_time') => recordedAt({ format: { tags: { [k]: t } } });
  assert.equal(tag('2026-08-14T01:00:00.000000Z'), START); assert.equal(tag('2026-08-14T08:00:00+0700', 'com.apple.quicktime.creationdate'), START); assert.equal(tag('1904-01-01T00:00:00Z'), undefined); assert.equal(recordedAt({}), undefined);
});
test('catatan GPS di trailer .insv: 53 byte per titik, belahan selatan negatif, tanpa sinyal dilewati', () => {
  const rec = (status: string, lat: number, ns: string, lon: number, ew: string, ele: number) => { const b = Buffer.alloc(53); b.writeUInt32LE(START, 0); b.writeUInt16LE(250, 8); b.write(status, 10); b.writeDoubleLE(lat, 11); b.write(ns, 19); b.writeDoubleLE(lon, 20); b.write(ew, 28); b.writeDoubleLE(1.5, 29); b.writeDoubleLE(90, 37); b.writeDoubleLE(ele, 45); return b; };
  assert.deepEqual(readGps(Buffer.concat([rec('A', 7.2, 'S', 109.9, 'E', 2000), rec('V', 7.2, 'S', 109.9, 'E', 0), rec('A', 40.1, 'N', 74.5, 'W', 12), Buffer.alloc(20)])), [{ lat: -7.2, lon: 109.9, ele: 2000, t: START + 0.25 }, { lat: 40.1, lon: -74.5, ele: 12, t: START + 0.25 }]);
});

const video = (id: string, at?: number): Media => ({ id, name: `${id}.mp4`, kind: 'video', is360: false, path: join(dir, `${id}.mp4`), size: 1, duration: 60, width: 640, height: 360, fps: 30, frames: 1800, hasAudio: false, hasMotion: false, camera: '', createdAt: '', status: 'ready', progress: 1, ...(at !== undefined && { recordedAt: at }) });
for (const m of [video('a', START + 300), video('b'), video('c', START + 1500)]) store.saveMedia(m);
const PARTS = ['map', 'profile', 'kecepatan', 'tinggi', 'jarak', 'tempat'] as const;
const build = (r: Route, by: 'clock' | 'even', ops: OpInput[] = []): Project => {
  let p = applyOps(createProject('x', { width: 640, height: 360 }), [{ op: 'clip.add', clip: { id: 'k1', mediaId: 'a', in: 10, out: 20, speed: 2 } }, { op: 'clip.add', clip: { id: 'k2', mediaId: 'b', in: 0, out: 5 } }, { op: 'clip.add', clip: { id: 'k3', mediaId: 'c', in: 0, out: 10 } }, { op: 'route.add', route: r }], store.findMedia);
  p = applyOps(p, routeOverlays(p.canvas, { id: 'r', by }, PARTS, { start: 0, duration: 20, group: 'g' }).map((o, i) => ({ op: 'overlay.add' as const, overlay: { ...o, id: `o${i}` } })), store.findMedia);
  return applyOps(p, ops, store.findMedia);
};
test('letak di rute mengikuti klip yang tampil, kecepatannya, dan geseran jam', () => {
  const p = build(route(), 'clock'), clock = clockOf(p.clips, store.findMedia)!;
  // Klip pertama dua kali lebih cepat; klip kedua tidak punya jam, jadi jamnya tertahan di akhir klip pertama.
  assert.deepEqual([0, 2, 5, 7, 10, 15].map((t) => clock(t) - START), [310, 314, 320, 320, 1500, 1505]);
  const live = liveOf(p, p.overlays[0]!, store.findMedia)!; assert.ok(live.clocked); assert.ok(Math.abs(live.at(2).sec - 314) < 0.01);
  const moved = build(route(), 'clock', [{ op: 'route.update', id: 'r', patch: { offset: 100 } }]); assert.ok(Math.abs(liveOf(moved, moved.overlays[0]!, store.findMedia)!.at(2).sec - 414) < 0.01);
  assert.equal(applyOps(p, [{ op: 'route.update', id: 'r', patch: { offset: 5 } }], store.findMedia).routes[0]!.points, p.routes[0]!.points, 'titiknya tidak disalin');
  const even = build(route(), 'even'), e = liveOf(even, even.overlays[0]!, store.findMedia)!; assert.ok(!e.clocked && Math.abs(e.at(10).km - routeKm(route()) / 2) < 0.001);
  assert.deepEqual([liveValues(live, 2).tinggi, liveValues(live, 2).jam], [liveValues(live, 2.4).tinggi, '01:05']); assert.equal(widestValues(live).tinggi.length, 5); assert.equal(widestValues(live).tempat, 'Kawah');
  // Jejak tanpa jam tetap bergerak.
  const drawn = build(route({ start: null }), 'clock'), d = liveOf(drawn, drawn.overlays[0]!, store.findMedia)!; assert.ok(!d.clocked); assert.equal(liveValues(d, 3).kecepatan, '-');
  assert.equal(spansOf(p.clips, store.findMedia).length, 2);
});
test('rute dihapus bersama peta dan angkanya, dan tidak ikut tersalin tiap perubahan', () => {
  const p = build(route(), 'clock', [{ op: 'overlay.add', overlay: { id: 'lain', type: 'text', text: 'Tetap', start: 0, duration: 3 } }]);
  const same = applyOps(p, [{ op: 'project.update', name: 'Baru' }], store.findMedia); assert.equal(same.routes, p.routes);
  assert.deepEqual(applyOps(p, [{ op: 'route.remove', id: 'r' }], store.findMedia).overlays.map((o) => o.id), ['lain']); assert.equal(p.overlays.length, PARTS.length + 1);
  assert.throws(() => applyOps(p, [{ op: 'route.update', id: 'tidak-ada', patch: { offset: 1 } }], store.findMedia));
});
test('file di komputer menjadi rute di proyek, dengan jam yang sudah dicocokkan', async () => {
  const { addRoute } = await import('../server/features/rute.ts'), id = store.addProject('Uji').project.id, path = join(dir, 'jejak.gpx');
  writeFileSync(path, writeGpx('Jejak', walk())); store.editProject(id, [{ op: 'clip.add', clip: { mediaId: 'a', in: 0, out: 60 } }]);
  const r = await addRoute(id, trailOf(Buffer.from(writeGpx('Jejak', walk().map((p) => ({ ...p, t: p.t! - 8 * 3600 })))), 'x.gpx'), 'Pagi');
  assert.deepEqual([r.name, r.offset, r.covered], ['Pagi', -8 * 3600, 1]); assert.equal(store.getProject(id).project.routes[0]!.id, r.id);
});

test('ekspor: titik peta ada di tempat yang dihitung, dan angkanya berubah menurut waktu', { skip: !opencl && 'butuh OpenCL' }, async () => {
  const W = 640, H = 360, S = 360, count = 60, p = build(route(), 'even'), size = W * H * 3;
  const g = await Graph.create(W, H, 30, count), src = g.input('-f', 'lavfi', '-i', `color=0x406080:s=${W}x${H}:r=30:d=${count / 30}`), base = g.label('dasar');
  g.add(`[${src}:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,settb=1/30,setpts=N,setparams=range=tv:colorspace=bt709[${base}]`);
  const out = await g.overlays(base, p, 9, { mode: 'flat' }), rgb = g.label('rgb'), chunks: Buffer[] = [];
  g.add(`[${out}]scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24[${rgb}]`);
  const { args, input, pipes } = g.build(rgb, ['-f', 'rawvideo', 'pipe:1']);
  await ffmpeg({ args, input, pipes, cwd: ROOT, onStdout: (c) => chunks.push(c) });
  const all = Buffer.concat(chunks); assert.equal(all.length / size, count);
  const o = p.overlays[0] as Extract<Overlay, { type: 'shape' }>, plan = planOf(o, p.routes[0]!, o.width * S, o.height * S), live = liveOf(p, o, store.findMedia)!;
  const px = (f: number, x: number, y: number) => { const i = f * size + (Math.round(y) * W + Math.round(x)) * 3; return [...all.subarray(i, i + 3)]; };
  for (const f of [0, 30, 59]) {
    const [x, y] = plan.at(live.at(9 + f / 30)), cx = o.x * W + x, cy = o.y * H + y, ring = px(f, cx + 0.009 * S * 1.35, cy), mid = px(f, cx, cy);
    assert.ok(mid[0]! > 190 && mid[2]! < 120, `titik di bingkai ${f}: ${mid}`); assert.ok(ring[0]! > 170 && ring[2]! > 110, `lingkar putih: ${ring}`);
  }
  const text = p.overlays[4]!, row = (f: number) => { const y0 = Math.round(text.y * H) - 8, b: number[] = []; for (let y = y0; y < y0 + 16; y++) b.push(...all.subarray(f * size + (y * W + Math.round(text.x * W)) * 3, f * size + (y * W + Math.round(text.x * W) + 40) * 3)); return b; };
  const far = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;
  assert.ok(far(row(0), row(59)) > 4, 'angka jarak berganti'); assert.ok(far(row(0), row(5)) < 1.5, 'angka tetap selama setengah detik');
});
