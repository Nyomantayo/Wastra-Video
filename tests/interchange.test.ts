/** Timeline untuk aplikasi lain: yang ditulis harus terbaca kembali sebagai potongan yang sama. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTrail } from '../shared/gpx.ts';
import { parseSrt } from '../server/lib/captions.ts';
import { fileUrl, foreignOps, fromEdl, fromFcpxml, parseXml, toEdl, toFcpxml, urlPath } from '../shared/interchange.ts';
import { applyOps, createProject } from '../shared/ops.ts';
import { AudioItem, Clip, Marker, Overlay, type Media, type Project } from '../shared/project.ts';
import { layoutClips, projectDuration } from '../shared/timeline.ts';

const media = (id: string, kind: Media['kind'], duration: number, path: string) => ({ id, name: path.split('\\').at(-1)!, kind, path, duration, width: 1920, height: 1080, fps: 30, hasAudio: kind !== 'image', is360: false }) as Media;
const list = [media('a', 'video', 60, 'C:\\Rekaman & lain\\pasar 1.mp4'), media('b', 'video', 40, 'C:\\Rekaman & lain\\kebun.mp4'), media('m', 'audio', 90, 'D:\\Musik\\lagu <asli>.mp3'), media('f', 'image', 0, 'C:\\Rekaman & lain\\papan.png')];
const find = (id: string) => list.find((m) => m.id === id), byFile = (file: string) => list.find((m) => m.path === file);
const project = (fps: 30 | 29.97): Project => ({
  ...createProject('Uji "timeline"', { width: 1920, height: 1080, fps } as never), clips: [Clip.parse({ id: '1', mediaId: 'a', in: 5, out: 11, name: 'Pagi & siang' }), Clip.parse({ id: '2', mediaId: 'b', in: 4, out: 12, speed: 2, volume: 0.5, transition: { type: 'dissolve', duration: 1 } }), Clip.parse({ id: '3', mediaId: 'a', in: 20, out: 24 })],
  overlays: [Overlay.parse({ id: 'v', type: 'video', mediaId: 'b', in: 30, start: 2, duration: 2, x: 0.5, y: 0.5, width: 0.3, aspect: 1.78 })], audio: [AudioItem.parse({ id: 's', kind: 'music', mediaId: 'm', in: 10, start: 1, duration: 9, volume: 0.25 })],
  markers: [Marker.parse({ id: 'x', t: 0, name: 'Mulai', kind: 'chapter' }), Marker.parse({ id: 'y', t: 9.5, name: 'cek' })],
});
const rebuild = (f: ReturnType<typeof fromEdl>) => { const r = foreignOps(f, byFile); return { ...r, project: applyOps(createProject('baru', { width: f.width, height: f.height } as never), r.ops, find) }; };
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, seharusnya ${b}`);

test('alamat file dan XML', () => {
  assert.equal(fileUrl('C:\\Rekaman & lain\\a#1.mp4'), 'file:///C:/Rekaman%20%26%20lain/a%231.mp4');
  assert.equal(urlPath('file:///C:/Rekaman%20%26%20lain/a%231.mp4'), 'C:/Rekaman & lain/a#1.mp4');
  assert.equal(urlPath('file://localhost/Volumes/x.mov'), '/Volumes/x.mov');
  const n = parseXml('<?xml version="1.0"?><!DOCTYPE a><!-- x --><a b=\'1 &amp; 2\'><c/><c>teks &lt;</c></a>').kids[0]!;
  assert.deepEqual([n.attr.b, n.kids.length, n.kids[1]!.text], ['1 & 2', 2, 'teks <']);
  assert.throws(() => parseXml('<a><b></a>'), /tidak cocok/);
  assert.throws(() => parseXml('<a>'), /tidak ditutup/);
});
for (const fps of [30, 29.97] as const) for (const kind of ['fcpxml', 'edl'] as const) test(`${kind} ${fps} fps: ditulis lalu dibaca kembali`, () => {
  const p = project(fps), text = kind === 'edl' ? toEdl(p, find) : toFcpxml(p, find), f = kind === 'edl' ? fromEdl(text, fps) : fromFcpxml(text), frame = 1.6 / fps;
  // FCPXML menulis alamat bergaya URL.
  for (const c of [...f.clips, ...f.extras]) c.file = c.file.replaceAll('/', '\\');
  const { project: q, clips, skipped, squeezed } = rebuild(f), A = layoutClips(p.clips), B = layoutClips(q.clips);
  assert.deepEqual([clips, skipped], [3, []]);
  near(squeezed, 0, frame, 'ruang kosong');
  near(f.fps, fps, 0.01, 'fps');
  A.forEach((a, i) => {
    const b = B[i]!;
    assert.equal(b.clip.mediaId, a.clip.mediaId);
    near(b.start, a.start, frame, `mulai ${i}`); near(b.end, a.end, frame, `akhir ${i}`); near(b.clip.in, a.clip.in, frame * 2, `in ${i}`); near(b.clip.out, a.clip.out, frame * 2, `out ${i}`); near(b.clip.speed, a.clip.speed, 0.03, `kecepatan ${i}`); near(b.transition, a.transition, frame, `transisi ${i}`);
  });
  near(projectDuration(q), projectDuration(p), frame, 'panjang');
  assert.deepEqual(q.markers.map((m) => [m.name, m.kind]), [['Mulai', 'chapter'], ['cek', 'note']]);
  near(q.markers[1]!.t, 9.5, frame, 'penanda');
  if (kind === 'edl') return;
  near(q.clips[1]!.volume, 0.5, 0.01, 'volume');
  const s = q.audio[0]!, o = q.overlays[0]!;
  assert.ok(s.kind === 'music' && s.mediaId === 'm' && o.type === 'video');
  near(s.start, 1, frame, 'musik'); near(s.in, 10, frame, 'musik in'); near(s.duration, 9, frame, 'musik lama'); near(s.volume, 0.25, 0.01, 'musik volume');
  near(o.start, 2, frame, 'video kecil'); near(o.in, 30, frame, 'video kecil in');
});
test('timeline aplikasi lain: ruang kosong dirapatkan, rekaman yang tidak ada disebut, layar hitam dilewati', () => {
  const edl = ['TITLE: Dari Resolve', 'FCM: NON-DROP FRAME', '', '001  AX  V  C  00:00:05:00 00:00:07:00 01:00:00:00 01:00:02:00', '* FROM CLIP NAME: C:\\Rekaman & lain\\pasar 1.mp4', '002  BL  V  C  00:00:00:00 00:00:01:00 01:00:02:00 01:00:03:00', '003  AX  V  C  00:00:01:00 00:00:03:00 01:00:03:00 01:00:05:00', '* FROM CLIP NAME: hilang.mov', '004  AX  B  C  00:00:10:00 00:00:12:00 01:00:06:00 01:00:08:00', '* FROM CLIP NAME: C:\\Rekaman & lain\\kebun.mp4', '* LOC: 01:00:07:00 RED sini'].join('\r\n');
  const f = fromEdl(edl, 30);
  for (const c of f.clips) c.file = c.name;
  const { project: q, skipped, squeezed } = rebuild(f);
  assert.deepEqual([q.clips.map((c) => [c.mediaId, c.in, c.out]), skipped, squeezed > 0], [[['a', 5, 7], ['b', 10, 12]], ['hilang.mov'], true]);
  assert.equal(q.markers[0]!.t, 3);
  assert.throws(() => fromEdl('halo', 30), /tidak ada potongan/);
  assert.throws(() => fromFcpxml('<fcpxml></fcpxml>'), /tidak ada timeline/);
});
test('file dari luar yang rusak atau terpotong dibaca cepat, tidak membuat aplikasi berhenti', () => {
  const many = (s: string) => s.repeat(Math.ceil(300_000 / s.length)), began = performance.now(), tries: (() => unknown)[] = [
    ...['<!--', '<?', '<![CDATA[', '<!DOCTYPE', '<!DOCTYPE a>', '<a b="', '<a ', '<a>'].map((x) => () => fromFcpxml(`<fcpxml>${many(x)}`)),
    ...['<trkpt lat="1" lon="2">', '<trkpt a="', '<trkpt ', '<trk>', '<wpt lat="1" lon="2"><name>'].map((x) => () => readTrail(`<gpx>${many(x)}`)),
    ...['<', '<![CDATA['].map((x) => () => readTrail(`<gpx><trk><name>${many(x)}</name></trk></gpx>`)),
    ...['<Placemark>', '<name', '<name>'].map((x) => () => readTrail(`<kml>${many(x)}`)),
    () => parseSrt(`00:00:01,000 --> 00:00:03,500\n${many('<')}`), () => fromEdl(`TITLE:${many(' ')}\n001  AX V C ${many(' ')}`, 30),
  ];
  for (const f of tries) try { f(); } catch (e) { assert.ok(!(e instanceof RangeError || e instanceof TypeError), String(e)); }
  assert.ok(performance.now() - began < 5000, `${Math.round(performance.now() - began)} ms`);
  const doc = parseXml('<?xml version="1.0"?><!DOCTYPE fcpxml [ <!ENTITY a "b>"> ]><!-- <x> --><r a="1>2"><![CDATA[<b> & c]]> &amp; d<k/></r>');
  assert.deepEqual([doc.kids[0]!.tag, doc.kids[0]!.attr.a, doc.kids[0]!.text, doc.kids[0]!.kids.length], ['r', '1>2', '<b> & c & d', 1]);
});
