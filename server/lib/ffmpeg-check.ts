/** FFmpeg mana yang dipasang dari dalam aplikasi, dan apakah FFmpeg yang ada sudah lengkap. */
import { capture, FFMPEG, FFMPEG_DIR } from './ffmpeg.ts';
import type { Remote } from './download.ts';
import { ffmpegAge, FFMPEG_TESTED } from '../../shared/pc.ts';

/**
 * Lisensi GPL 3: aplikasi ini tidak menyertakannya di paket, pemakai mengunduhnya langsung dari pembuatnya. Versi "shared" dipilih
 * karena separuh lebih kecil: pustakanya tidak digandakan di ffmpeg.exe dan ffprobe.exe.
 */
export const FFMPEG_BUILD: Remote & { version: string; page: string } = {
  version: '8.1.2', page: 'https://github.com/GyanD/codexffmpeg/releases/tag/8.1.2',
  url: 'https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/ffmpeg-8.1.2-full_build-shared.zip', size: 105_925_481, sha256: '274923c68904a9b76c73b908f57923dafba81155856cd742138515ded570d066',
};

/**
 * Bagian FFmpeg yang dipakai aplikasi, dikelompokkan menurut akibatnya bagi pemakai. Filter baru di kode wajib dicatat di sini
 * (dijaga tests/setup.test.ts), supaya FFmpeg yang kurang lengkap ketahuan sebelum ekspor gagal di tengah jalan.
 */
export const NEEDS: { part: string; essential?: true; filters: string[]; encoders?: string[] }[] = [
  {
    part: 'mengolah gambar dan suara', essential: true,
    filters: ['acompressor', 'adelay', 'afade', 'aformat', 'alimiter', 'alphamerge', 'ametadata', 'anullsrc', 'apad', 'areverse', 'aresample', 'asetnsamples', 'asetpts', 'atrim', 'bwdif', 'chromakey', 'color', 'colorchannelmixer', 'concat', 'copy', 'crop', 'despill',
      'drawbox', 'ebur128', 'equalizer', 'extractplanes', 'format', 'fps', 'gblur', 'highpass', 'hqdn3d', 'hwdownload', 'hwupload', 'loop', 'lut3d', 'lutyuv', 'mergeplanes', 'null', 'nullsrc', 'overlay', 'pad', 'premultiply', 'program_opencl', 'reverse', 'scale', 'select', 'setparams', 'setpts', 'setsar', 'settb', 'shuffleplanes',
      'split', 'tile', 'tonemap', 'tpad', 'trim', 'unsharp', 'volume', 'xfade', 'zscale'],
    encoders: ['aac', 'bmp', 'flac', 'libx264', 'libx265', 'mjpeg', 'pcm_s16le', 'png', 'prores_aw'],
  },
  { part: 'teks otomatis', filters: ['whisper'] },
  { part: 'penstabil gambar', filters: ['vidstabdetect', 'vidstabtransform'] },
  { part: 'gerak lambat halus', filters: ['minterpolate'] },
  { part: 'penghapus latar', filters: ['fillborders'] },
  { part: 'kecepatan suara AI', filters: ['atempo'] },
  { part: 'teks takarir', filters: ['subtitles'] },
  { part: 'ekspor GIF, WebP, ProRes, MP3, dan WAV', filters: ['palettegen', 'paletteuse'], encoders: ['libwebp_anim', 'prores_ks', 'libmp3lame', 'pcm_s24le'] },
  { part: 'timelapse tanpa kedip', filters: ['deflicker'] },
];
/** Hanya mempercepat, atau pilihannya disembunyikan bila tidak ada (AV1); ketiadaannya tidak dilaporkan sebagai kekurangan. */
export const FASTER = { filters: ['scale_cuda', 'vstack'], encoders: ['h264_nvenc', 'hevc_nvenc', 'h264_amf', 'hevc_amf', 'h264_qsv', 'hevc_qsv', 'av1_nvenc', 'av1_amf', 'av1_qsv', 'libsvtav1'] };

export interface FfmpegState {
  state: 'ok' | 'partial' | 'broken' | 'missing'; version: string; source: 'app' | 'pc' | 'env';
  /** bagian aplikasi yang tidak bisa dipakai */
  parts: string[];
  /** nama filter dan encoder yang tidak ada, untuk laporan masalah */
  lacks: string[];
}
export const filterNames = (text: string) => new Set([...text.matchAll(/^\s[TSC.|]{2,3}\s+(\w+)\s/gm)].map((m) => m[1]!));
export const encoderNames = (text: string) => new Set([...text.matchAll(/^\s[VAS][A-Z.]{5}\s+(\S+)/gm)].map((m) => m[1]!));

let cached: Promise<FfmpegState> | null = null;
export const forgetFfmpeg = () => { cached = null; };
export const checkFfmpeg = (): Promise<FfmpegState> => (cached ??= (async (): Promise<FfmpegState> => {
  const source = process.env.FFMPEG_PATH ? 'env' : FFMPEG.startsWith(FFMPEG_DIR) ? 'app' : 'pc';
  try {
    const [about, filters, encoders, probe] = await Promise.all([capture('ffmpeg', ['-version']), capture('ffmpeg', ['-filters']), capture('ffmpeg', ['-encoders']), capture('ffprobe', ['-version'])]);
    const version = /version (\S+)/.exec(about.out)?.[1] ?? '', f = filterNames(filters.out), e = encoderNames(encoders.out);
    if (!version || !f.size || !probe.out) return { state: 'broken', version, source, parts: [], lacks: ['ffmpeg tidak bisa dijalankan'] };
    const gaps = NEEDS.map((n) => ({ ...n, lacks: [...n.filters.filter((x) => !f.has(x)), ...(n.encoders ?? []).filter((x) => !e.has(x))] })).filter((n) => n.lacks.length);
    const old = ffmpegAge(version) === 'old';
    return { state: old || gaps.some((n) => n.essential) ? 'broken' : gaps.length ? 'partial' : 'ok', version, source, parts: gaps.map((n) => n.part), lacks: [...(old ? [`versi ${version} lebih lama dari ${FFMPEG_TESTED[0]}`] : []), ...gaps.flatMap((n) => n.lacks)] };
  } catch { return { state: 'missing', version: '', source, parts: [], lacks: [] }; }
})());
