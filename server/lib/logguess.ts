/**
 * Menebak apakah rekaman memakai lengkung log, dari catatan yang ditulis kamera di dalam filenya. Hanya catatan yang menyebut
 * nama lengkungnya yang dipercaya; bila ragu hasilnya kosong dan pemakai memilih sendiri di pengaturan medianya.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import type { LogKind } from '../../shared/project.ts';

const MARKS: [LogKind, RegExp][] = [
  ['slog3', /s-?log3/i],
  ['clog3', /C-?Log ?3|Canon Log 3/],
  // Huruf besar dan tanda hubung wajib, supaya judul seperti "vlog liburan" tidak ikut dianggap V-Log.
  ['vlog', /V-Log(?![a-z])/],
  ['applelog', /com\.apple\.(?:quicktime\.)?log|apple[ _-]log/i],
  // D-Log M sengaja tidak dikenali: rumusnya tidak pernah diterbitkan.
  ['dlog', /\bd[-_]log\b(?!(?:[-_ ]?)m)/i],
];
export const logIn = (text: string): LogKind | undefined => MARKS.find(([, re]) => re.test(text))?.[0];

const HEAD = 4e6;
/** Semua bagian file MP4/MOV selain gambar dan suaranya, sebagai teks. */
function notes(path: string): string {
  const size = statSync(path).size, fd = openSync(path, 'r'), head = Buffer.alloc(16), out: string[] = [];
  try {
    for (let at = 0, n = 0; at + 8 <= size && n < 200; n++) {
      if (readSync(fd, head, 0, 16, at) < 8) break;
      const type = head.toString('latin1', 4, 8);
      let len = head.readUInt32BE(0);
      if (len === 1) len = Number(head.readBigUInt64BE(8)); else if (len === 0) len = size - at;
      if (len < 8 || !/^[\w \xa9-]{4}$/.test(type)) break;
      if (type !== 'mdat' && type !== 'free' && type !== 'skip') {
        // Catatan kamera ada di awal atau di akhir bagian moov; tengahnya hanya daftar frame.
        for (const [from, many] of len > HEAD * 2 ? [[at, HEAD], [at + len - HEAD, HEAD]] as const : [[at, len]] as const) {
          const b = Buffer.alloc(Math.min(many, size - from));
          out.push(b.toString('latin1', 0, readSync(fd, b, 0, b.length, from)));
        }
      }
      at += len;
    }
  } finally { closeSync(fd); }
  // Judul dan keterangan ditulis orang, bukan kamera: video berjudul "belajar S-Log3" belum tentu rekaman log.
  return out.join('\n').replace(/(?:\xa9nam|\xa9des|\xa9alb|\xa9lyr|desc|ldes)[\s\S]{4}data[\s\S]{8}[^\0]*/g, '');
}

/** v dan info dari ffprobe. */
export function guessLog(path: string, v: any, info: any): LogKind | undefined {
  try {
    const tags = JSON.stringify([info?.format?.tags, (info?.streams as any[] | undefined)?.map((s) => s.tags)]), found = logIn(tags);
    if (found) return found;
    if (/\.(mp4|mov|m4v|mxf)$/i.test(path)) { const seen = logIn(notes(path)); if (seen) return seen; }
    // Drone DJI mencatat mode warnanya di file .SRT di sebelah videonya.
    const srt = path.replace(/\.[^.]+$/, '.SRT');
    if (srt !== path && existsSync(srt)) { const seen = logIn(readFileSync(srt, 'latin1').slice(0, 4000)); if (seen) return seen; }
    // iPhone tidak menulis nama lengkungnya: Apple Log = 10-bit BT.2020 dengan lengkung yang sengaja dikosongkan (HDR-nya selalu bertanda HLG).
    const apple = /"com\.apple\.quicktime\.make":"Apple"/i.test(tags) || /apple/i.test(String(info?.format?.tags?.make ?? ''));
    if (apple && v?.color_primaries === 'bt2020' && (!v.color_transfer || v.color_transfer === 'unknown') && /10|12/.test(v.pix_fmt ?? '')) return 'applelog';
  } catch (e) { console.error('Catatan warna rekaman tidak terbaca:', (e as Error).message); }
  return undefined;
}
