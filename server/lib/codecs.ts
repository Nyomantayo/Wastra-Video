/** Pengaturan encoder untuk tiap jenis hasil. Tiap potongan langsung dirender dengan encoder tujuannya, jadi tidak ada penurunan mutu dua kali. */
import type { OutputFormat } from '../../shared/deliver.ts';
import { ffmpeg } from './ffmpeg.ts';
import { encoderArgs, gpu, hardware, type Gpu, type Quality } from './gpu.ts';

const tries = async (args: string[]) => { try { await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=gray:s=320x240:r=30:d=0.2', ...args, '-f', 'null', '-'] }); return true; } catch { return false; } };
export interface Codecs { hevc: boolean; av1: 'av1_nvenc' | 'av1_amf' | 'av1_qsv' | 'libsvtav1' | null; /** encoder AV1 di kartu grafis; di prosesor jauh lebih lambat */ av1Fast: boolean; prores: boolean; webp: boolean; mp3: boolean }
let cached: Promise<Codecs> | null = null, seen: Promise<Gpu> | null = null;
/** Dicoba sungguhan, bukan ditebak dari daftar: FFmpeg menyebut encoder kartu grafis walaupun kartunya tidak ada. */
export function codecs(): Promise<Codecs> {
  // Kartu grafis diperiksa ulang setelah FFmpeg dipasang dari dalam aplikasi; jenis hasilnya ikut diperiksa lagi.
  if (gpu() !== seen) { seen = gpu(); cached = null; }
  return (cached ??= detect());
}
async function detect(): Promise<Codecs> {
  const [hevcN, hevcX, prores, webp, mp3] = await Promise.all([hardware('hevc', 640, 360, 30, 60, { q: 24, limit: [] }), tries(['-c:v', 'libx265', '-x265-params', 'log-level=none']), tries(['-c:v', 'prores_ks', '-pix_fmt', 'yuv422p10le']), tries(['-c:v', 'libwebp_anim']), ffmpeg({ args: ['-f', 'lavfi', '-i', 'anullsrc=d=0.1', '-c:a', 'libmp3lame', '-f', 'null', '-'] }).then(() => true, () => false)]);
  let av1: Codecs['av1'] = null;
  for (const c of ['av1_nvenc', 'av1_amf', 'av1_qsv', 'libsvtav1'] as const) if (await tries(['-c:v', c])) { av1 = c; break; }
  return { hevc: !!hevcN || hevcX, av1, av1Fast: !!av1 && av1 !== 'libsvtav1', prores, webp, mp3 };
}

const BT709 = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709'];
const LEVEL = { high: 0, medium: 1, small: 2 } as const;
/**
 * Batas bitrate H.265 dan AV1 diukur terhadap H.264 pada rekaman dedaunan yang rumit: tanpa B-frame, encoder kartu grafis butuh kira-kira
 * 3/4 (H.265) dan 3/5 (AV1) bitrate H.264 untuk mutu yang mirip, bukan setengahnya.
 */
/** Argumen encoder satu potongan, tanpa B-frame supaya potongan bisa disambung tanpa encode ulang. */
export async function pieceArgs(format: OutputFormat, w: number, h: number, quality: Quality, fps: number, deep: boolean): Promise<string[]> {
  const has = await codecs(), g = String(Math.round(fps * 2)), i = LEVEL[quality], tiny = Math.min(w, h) < 160;
  const cap = (share: number) => { const r = `${Math.max(3, Math.round((w * h * fps * share) / 1e6))}M`; return ['-maxrate', r, '-bufsize', r]; };
  if (format === 'prores') return ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le', ...BT709];
  if (format === 'master') return (await gpu()).nvenc && !tiny && w <= 4096
    ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', '12', '-b:v', '0', ...cap(0.9), '-spatial-aq', '1', '-g', String(Math.round(fps / 2)), '-bf', '0', '-pix_fmt', 'yuv420p', ...BT709]
    : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-g', String(Math.round(fps / 2)), '-bf', '0', '-pix_fmt', 'yuv420p', ...BT709];
  // 10-bit dipilih untuk mutu, jadi MP4 10-bit memakai batas yang sama longgarnya. Di atas 4K tetap memakai pengaturan video 360.
  if (w <= 4096 && (format === 'hevc' || (format === 'mp4' && deep))) {
    const q = [20, 25, 30][i]!, limit = cap([0.27, 0.135, 0.065][i]!), fast = await hardware('hevc', w, h, fps, Math.round(fps * 2), { q, limit, deep });
    if (fast) return fast;
    if (format === 'hevc') return ['-c:v', 'libx265', '-preset', 'veryfast', '-crf', String(q), ...limit, '-x265-params', 'log-level=error', '-g', g, '-bf', '0', '-tag:v', 'hvc1', '-pix_fmt', deep ? 'yuv420p10le' : 'yuv420p', ...BT709];
  }
  if (format === 'av1') {
    const px = deep ? ['-pix_fmt', has.av1 === 'libsvtav1' ? 'yuv420p10le' : 'p010le'] : ['-pix_fmt', 'yuv420p'];
    if (has.av1 === 'libsvtav1' || tiny) return ['-c:v', 'libsvtav1', '-preset', '8', '-crf', String([26, 34, 42][i]), '-g', g, '-svtav1-params', 'pred-struct=1', ...px, ...BT709];
    const nv = ['-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', String([26, 33, 41][i]), '-b:v', '0', '-spatial-aq', '1'];
    return ['-c:v', has.av1!, ...(has.av1 === 'av1_nvenc' ? nv : ['-b:v', `${Math.round((w * h * fps * [0.09, 0.05, 0.025][i]!) / 1e6 * 10) / 10}M`]), ...cap([0.22, 0.11, 0.05][i]!), '-g', g, '-bf', '0', ...px, ...BT709];
  }
  return encoderArgs(w, h, quality, fps, deep);
}
/** Suara untuk tiap jenis hasil; bawaan AAC 256 kbps. */
export const soundArgs = (format: OutputFormat, kbps?: number): { ext: string; args: string[] } | undefined =>
  format === 'mp3' ? { ext: 'mp3', args: ['-c:a', 'libmp3lame', '-b:a', '320k'] }
  : format === 'wav' || format === 'prores' ? { ext: 'wav', args: ['-c:a', 'pcm_s24le'] }
  : kbps ? { ext: 'm4a', args: ['-c:a', 'aac', '-b:a', `${kbps}k`, '-movflags', '+faststart'] } : undefined;
