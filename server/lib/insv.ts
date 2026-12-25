/**
 * Pembaca file Insta360 (.insv).
 *
 * File .insv adalah MP4 biasa (dua stream video fisheye, satu per lensa) ditambah "trailer"
 * di ujung file yang berisi kalibrasi lensa pabrik, data gyro/accelerometer, dan waktu tiap frame.
 */
import { open } from 'node:fs/promises';

const MAGIC = '8db42d694ccc418790edff439fe026bf';

export interface LensCalibration {
  xi: number; fx: number; fy: number; cx: number; cy: number;
  /** derajat, sesuai metadata */
  yaw: number; pitch: number; roll: number;
  k1: number; k2: number; k3: number; p1: number; p2: number;
}
export interface InsvInfo {
  model: string;
  firmware: string;
  /** dua lensa; satuan piksel pada gambar kalibrasi berukuran calibSize */
  lenses: [LensCalibration, LensCalibration] | null;
  calibSize: number;
  /** ukuran gambar sensor sebelum/sesudah crop */
  cropSrc: number;
  cropDst: number;
  /** mikrodetik, jam yang sama dengan sampel gyro */
  firstFrameTs: number;
  rollingShutterMs: number;
  accelRangeG: number;
  gyroRangeDps: number;
  /** jumlah sampel IMU; tiap sampel: tsMikrodetik, ax,ay,az (g), gx,gy,gz (rad/dtk) */
  imu: Float64Array | null;
  /** per frame video: waktu sebenarnya (mikrodetik, jam gyro) dan lama pencahayaan (detik); null bila tidak tercatat */
  shots: Float64Array | null;
}

type PbField = { wire: number; varint?: number; bytes?: Buffer; f64?: number };

/** Decoder protobuf minimal: hanya level teratas, field terakhir menang. */
function parseProtobuf(b: Buffer): Map<number, PbField> {
  const out = new Map<number, PbField>();
  let i = 0;
  const varint = () => {
    let r = 0, m = 1;
    for (;;) {
      if (i >= b.length) throw new Error('protobuf terpotong');
      const c = b[i++]!;
      r += (c & 127) * m;
      m *= 128;
      if (!(c & 128)) return r;
    }
  };
  while (i < b.length) {
    const key = varint();
    const field = Math.floor(key / 8), wire = key % 8;
    if (wire === 0) out.set(field, { wire, varint: varint() });
    else if (wire === 1) { out.set(field, { wire, f64: b.readDoubleLE(i) }); i += 8; }
    else if (wire === 5) { out.set(field, { wire, f64: b.readFloatLE(i) }); i += 4; }
    else if (wire === 2) { const l = varint(); out.set(field, { wire, bytes: b.subarray(i, i + l) }); i += l; }
    else break;
  }
  return out;
}

/** Field 54/56: "2_" lalu per lensa 19 angka: xi fx fy cx cy yaw pitch roll tx ty tz k1 k2 k3 p1 p2 W H tipe. */
function parseMeiOffset(s: string): { lenses: [LensCalibration, LensCalibration]; size: number } | null {
  const v = s.split('_').map(Number);
  if (v[0] !== 2 || v.length < 39 || v.some((x) => !Number.isFinite(x))) return null;
  const height = v[1 + 17]!;
  const lens = (o: number, xShift: number): LensCalibration => ({
    xi: v[o]!, fx: v[o + 1]!, fy: v[o + 2]!, cx: v[o + 3]! - xShift, cy: v[o + 4]!,
    yaw: v[o + 5]!, pitch: v[o + 6]!, roll: v[o + 7]!,
    k1: v[o + 11]!, k2: v[o + 12]!, k3: v[o + 13]!, p1: v[o + 14]!, p2: v[o + 15]!,
  });
  return { lenses: [lens(1, 0), lens(20, height)], size: height };
}

export async function readInsv(path: string): Promise<InsvInfo | null> {
  const f = await open(path, 'r');
  try {
    const { size } = await f.stat();
    if (size < 78) return null;
    const read = async (pos: number, len: number) => {
      const b = Buffer.alloc(len);
      const { bytesRead } = await f.read(b, 0, len, pos);
      if (bytesRead !== len) throw new Error('trailer .insv terpotong');
      return b;
    };
    const tail = await read(size - 78, 78);
    if (tail.toString('latin1', 46) !== MAGIC) return null;
    const trailerLen = tail.readUInt32LE(38);
    const start = size - trailerLen;
    if (start < 0) return null;

    // Kumpulkan record: format baru punya tabel indeks (record id 0); format lama ditelusuri mundur.
    const records = new Map<number, { off: number; len: number }>();
    let end = size - 78;
    let id = tail.readUInt16LE(0), len = tail.readUInt32LE(2);
    if (id === 0) {
      const table = await read(end - len, len);
      for (let i = 0; i + 10 <= len; i += 10) {
        const l = table.readUInt32LE(i + 2);
        if (l) records.set(table[i]!, { off: start + table.readUInt32LE(i + 6), len: l });
      }
    } else {
      for (;;) {
        end -= len;
        if (end < start) break;
        records.set(id >> 8, { off: end, len });
        end -= 6;
        if (end < start) break;
        const h = await read(end, 6);
        id = h.readUInt16LE(0); len = h.readUInt32LE(2);
      }
    }

    const metaRec = records.get(1);
    if (!metaRec) return null;
    const pb = parseProtobuf(await read(metaRec.off, metaRec.len));
    const str = (n: number) => pb.get(n)?.bytes?.toString('latin1') ?? '';
    const calib = parseMeiOffset(str(54)) ?? parseMeiOffset(str(56));
    const crop = pb.get(27)?.bytes ? parseProtobuf(pb.get(27)!.bytes!) : null;
    const imuCfg = pb.get(65)?.bytes ? parseProtobuf(pb.get(65)!.bytes!) : null;
    const accelRangeG = imuCfg?.get(1)?.varint ?? 32;
    const gyroRangeDps = imuCfg?.get(2)?.varint ?? 2000;

    let imu: Float64Array | null = null;
    const gyroRec = records.get(3);
    if (gyroRec && gyroRec.len % 20 === 0 && imuCfg) {
      const raw = await read(gyroRec.off, gyroRec.len);
      const n = raw.length / 20;
      imu = new Float64Array(n * 7);
      const ka = accelRangeG / 32768, kg = ((gyroRangeDps / 32768) * Math.PI) / 180;
      for (let i = 0; i < n; i++) {
        const o = i * 20, t = i * 7;
        imu[t] = Number(raw.readBigUInt64LE(o));
        for (let j = 0; j < 3; j++) {
          imu[t + 1 + j] = (raw.readUInt16LE(o + 8 + j * 2) - 32768) * ka;
          imu[t + 4 + j] = (raw.readUInt16LE(o + 14 + j * 2) - 32768) * kg;
        }
      }
    }
    // Waktu tiap frame. Laju sebenarnya sedikit berbeda dari fps di MP4: pada rekaman 19 menit selisihnya sampai 45 ms.
    const firstFrameTs = pb.get(24)?.varint ?? 0, shotRec = records.get(4);
    let shots: Float64Array | null = null;
    if (shotRec && shotRec.len % 16 === 0 && firstFrameTs) {
      const raw = await read(shotRec.off, shotRec.len), list: number[] = [];
      for (let o = 0; o < raw.length; o += 16) {
        const t = Number(raw.readBigUInt64LE(o)), e = raw.readDoubleLE(o + 8);
        // Beberapa catatan pertama dibuat sebelum rekaman dimulai.
        if (t >= firstFrameTs - 1000 && t < firstFrameTs + 1e12) list.push(t, e > 0 && e < 1 ? e : 0);
      }
      if (list.length && list[0]! - firstFrameTs < 1e6) shots = Float64Array.from(list);
    }
    return {
      model: str(2), firmware: str(3),
      lenses: calib?.lenses ?? null, calibSize: calib?.size ?? 0,
      cropSrc: crop?.get(1)?.varint ?? calib?.size ?? 0,
      cropDst: crop?.get(3)?.varint ?? calib?.size ?? 0,
      firstFrameTs,
      rollingShutterMs: pb.get(25)?.f64 ?? 0,
      accelRangeG, gyroRangeDps, imu, shots,
    };
  } finally {
    await f.close();
  }
}
