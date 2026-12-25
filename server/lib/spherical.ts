/**
 * Menandai MP4/MOV sebagai video 360 (Spherical Video V1) supaya YouTube, Facebook, VLC, dll mengenalinya.
 * Kotak uuid disisipkan di akhir track video. Aman tanpa menggeser data karena moov ditulis FFmpeg di ujung file.
 */
import { open } from 'node:fs/promises';

const UUID = Buffer.from('ffcc8263f8554a938814587a02521fdd', 'hex');
const XML = '<?xml version="1.0"?><rdf:SphericalVideo xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:GSpherical="http://ns.google.com/videos/1.0/spherical/">'
  + '<GSpherical:Spherical>true</GSpherical:Spherical><GSpherical:Stitched>true</GSpherical:Stitched>'
  + '<GSpherical:StitchingSoftware>Wastra Video</GSpherical:StitchingSoftware><GSpherical:ProjectionType>equirectangular</GSpherical:ProjectionType></rdf:SphericalVideo>';

function boxes(b: Buffer, from: number, to: number): { type: string; start: number; size: number }[] {
  const out = [];
  for (let p = from; p + 8 <= to;) {
    const size = b.readUInt32BE(p);
    if (size < 8 || p + size > to) break;
    out.push({ type: b.toString('latin1', p + 4, p + 8), start: p, size });
    p += size;
  }
  return out;
}

export async function markSpherical(file: string): Promise<void> {
  const f = await open(file, 'r+');
  try {
    const { size } = await f.stat();
    let pos = 0;
    const head = Buffer.alloc(16);
    while (pos + 8 <= size) {
      await f.read(head, 0, 16, pos);
      let len = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      if (len === 1) len = Number(head.readBigUInt64BE(8));
      if (len === 0) len = size - pos;
      if (type === 'moov') {
        if (pos + len !== size) throw new Error('moov harus berada di ujung file');
        const moov = Buffer.alloc(len);
        await f.read(moov, 0, len, pos);
        const trak = boxes(moov, 8, len).find((b) => b.type === 'trak' && moov.subarray(b.start, b.start + b.size).includes('vide', 0, 'latin1'));
        if (!trak) throw new Error('track video tidak ditemukan');
        const box = Buffer.concat([Buffer.alloc(4), Buffer.from('uuid'), UUID, Buffer.from(XML)]);
        box.writeUInt32BE(box.length, 0);
        const end = trak.start + trak.size;
        const next = Buffer.concat([moov.subarray(0, end), box, moov.subarray(end)]);
        next.writeUInt32BE(next.length, 0);
        next.writeUInt32BE(trak.size + box.length, trak.start);
        await f.write(next, 0, next.length, pos);
        return;
      }
      pos += len;
    }
    throw new Error('moov tidak ditemukan');
  } finally {
    await f.close();
  }
}
