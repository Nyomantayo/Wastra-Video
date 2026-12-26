/** Menulis tanda foto 360 (GPano XMP) serta letak dan jam (EXIF GPS) ke JPEG tanpa mengubah gambarnya. */
import type { Place } from '../../shared/streetview.ts';

export interface PanoTags { width: number; height: number; place: Place | null; /** arah kompas tengah foto */ heading: number | null; /** detik unix */ time: number | null; /** false = jam kamera yang zonanya tidak diketahui */ utc: boolean; /** jam setempat, menit dari UTC */ zone: number; camera: string }

const two = (n: number) => String(n).padStart(2, '0');
type Entry = [tag: number, type: 1 | 2 | 3 | 4 | 5 | 7, count: number, data: Buffer];
const ascii = (tag: number, s: string): Entry => { const b = Buffer.from(`${s}\0`, 'latin1'); return [tag, 2, b.length, b]; };
const ratio = (tag: number, ...v: [number, number][]): Entry => { const b = Buffer.alloc(v.length * 8); v.forEach(([a, c], i) => { b.writeUInt32LE(a, i * 8); b.writeUInt32LE(c, i * 8 + 4); }); return [tag, 5, v.length, b]; };
const long = (tag: number, v: number): Entry => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return [tag, 4, 1, b]; };
/** Satu daftar tag TIFF; isi di atas 4 byte ditaruh sesudah daftarnya. */
function ifd(entries: Entry[], at: number): Buffer {
  const list = [...entries].sort((a, b) => a[0] - b[0]), head = Buffer.alloc(2 + list.length * 12 + 4), rest: Buffer[] = [];
  let free = at + head.length;
  head.writeUInt16LE(list.length);
  list.forEach(([tag, type, count, data], i) => {
    const o = 2 + i * 12;
    head.writeUInt16LE(tag, o); head.writeUInt16LE(type, o + 2); head.writeUInt32LE(count, o + 4);
    if (data.length <= 4) data.copy(head, o + 8);
    else { head.writeUInt32LE(free, o + 8); const pad = Buffer.concat([data, Buffer.alloc(data.length & 1)]); rest.push(pad); free += pad.length; }
  });
  return Buffer.concat([head, ...rest]);
}
function degrees(tag: number, v: number): Entry {
  // Dibulatkan sekali di satuan terkecil, supaya detiknya tidak pernah menjadi 60.
  const n = Math.round(Math.abs(v) * 3600 * 10_000);
  return ratio(tag, [Math.floor(n / 36_000_000), 1], [Math.floor((n % 36_000_000) / 600_000), 1], [n % 600_000, 10_000]);
}
function exif(o: PanoTags): Buffer {
  const maker = /insta360/i.test(o.camera) ? 'Insta360' : o.camera.split(' ')[0] || 'Wastra', main: Entry[] = [ascii(0x010f, maker), ascii(0x0110, o.camera || 'Wastra Video'), ascii(0x0131, 'Wastra Video')], sub: Entry[] = [[0x9000, 7, 4, Buffer.from('0232')], long(0xa002, o.width), long(0xa003, o.height)], gps: Entry[] = [[0, 1, 4, Buffer.from([2, 3, 0, 0])]];
  if (o.time !== null) {
    const d = new Date((o.time + o.zone * 60) * 1000), s = `${d.getUTCFullYear()}:${two(d.getUTCMonth() + 1)}:${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`, u = new Date(o.time * 1000), z = Math.abs(o.zone);
    main.push(ascii(0x0132, s)); sub.push(ascii(0x9003, s));
    if (o.utc) sub.push(ascii(0x9011, `${o.zone < 0 ? '-' : '+'}${two(Math.floor(z / 60))}:${two(z % 60)}`));
    if (o.utc) gps.push(ratio(7, [u.getUTCHours(), 1], [u.getUTCMinutes(), 1], [u.getUTCSeconds(), 1]), ascii(29, `${u.getUTCFullYear()}:${two(u.getUTCMonth() + 1)}:${two(u.getUTCDate())}`));
  }
  if (o.place) {
    gps.push(ascii(1, o.place.lat < 0 ? 'S' : 'N'), degrees(2, o.place.lat), ascii(3, o.place.lon < 0 ? 'W' : 'E'), degrees(4, o.place.lon), ascii(18, 'WGS-84'));
    if (o.place.ele !== null) gps.push([5, 1, 1, Buffer.from([o.place.ele < 0 ? 1 : 0])], ratio(6, [Math.round(Math.abs(o.place.ele) * 100), 100]));
  }
  if (o.heading !== null) gps.push(ascii(16, 'T'), ratio(17, [Math.round(o.heading * 100), 100]));
  const size = (e: Entry[]) => ifd(e, 0).length, withLinks = (a: number, b: number) => [...main, long(0x8769, a), long(0x8825, b)], first = size(withLinks(0, 0)), a = 8 + first, b = a + size(sub);
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]), ifd(withLinks(a, b), 8), ifd(sub, a), ifd(gps, b)]);
}
function xmp(o: PanoTags): Buffer {
  const tag = { ProjectionType: 'equirectangular', UsePanoramaViewer: 'True', CroppedAreaImageWidthPixels: o.width, CroppedAreaImageHeightPixels: o.height, FullPanoWidthPixels: o.width, FullPanoHeightPixels: o.height, CroppedAreaLeftPixels: 0, CroppedAreaTopPixels: 0, StitchingSoftware: 'Wastra Video', ...(o.heading !== null && { PoseHeadingDegrees: o.heading.toFixed(1), InitialViewHeadingDegrees: Math.round(o.heading) % 360 }) };
  return Buffer.from(`http://ns.adobe.com/xap/1.0/\0<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:GPano="http://ns.google.com/photos/1.0/panorama/">${Object.entries(tag).map(([k, v]) => `<GPano:${k}>${v}</GPano:${k}>`).join('')}</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`, 'utf8');
}
export function tagPano(jpg: Buffer, o: PanoTags): Buffer {
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) throw new Error('Bukan JPEG');
  const app1 = (b: Buffer) => { const h = Buffer.from([0xff, 0xe1, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); };
  // JFIF (APP0) dan EXIF sama-sama ingin berada paling depan; pembaca EXIF yang ketat gagal bila JFIF mendahuluinya.
  let at = 2;
  while (jpg[at] === 0xff && (jpg[at + 1] === 0xe0 || jpg[at + 1] === 0xe1)) at += 2 + jpg.readUInt16BE(at + 2);
  return Buffer.concat([jpg.subarray(0, 2), app1(exif(o)), app1(xmp(o)), jpg.subarray(at)]);
}
