/** Deteksi kemampuan mesin sekali saat server menyala. */
import { ffmpeg } from './ffmpeg.ts';

export interface Gpu { opencl: boolean; nvenc: boolean; cuda: boolean; /** encoder HEVC 10-bit di kartu grafis */ hevc10: boolean; name: string }
const works = async (args: string[]) => { try { await ffmpeg({ args }); return true; } catch { return false; } };
let cached: Promise<Gpu> | null = null;

export const gpu = (): Promise<Gpu> => (cached ??= (async () => {
  const src = ['-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1'];
  const [opencl, nvenc, cuda, hevc10] = await Promise.all([
    works(['-init_hw_device', 'opencl=ocl', '-filter_hw_device', 'ocl', ...src, '-vf', 'format=nv12,hwupload,hwdownload,format=nv12', '-f', 'null', '-']),
    works([...src, '-c:v', 'h264_nvenc', '-f', 'null', '-']),
    works(['-init_hw_device', 'cuda', ...src, '-f', 'null', '-']),
    works([...src, '-pix_fmt', 'p010le', '-c:v', 'hevc_nvenc', '-profile:v', 'main10', '-f', 'null', '-']),
  ]);
  return { opencl, nvenc, cuda, hevc10, name: nvenc ? 'NVIDIA NVENC' : 'CPU (x264)' };
})());

/** NVENC menolak gambar yang sangat kecil. */
const TINY = 160;
export type Quality = 'high' | 'medium' | 'small';
/** Argumen encoder untuk segmen; tanpa B-frame supaya segmen bisa disambung tanpa encode ulang. `deep` = 10-bit, selalu HEVC. */
export async function encoderArgs(width: number, height: number, quality: Quality, fps: number, deep = false): Promise<string[]> {
  const has = await gpu(), nvenc = (deep ? has.hevc10 : has.nvenc) && Math.min(width, height) >= TINY, hevc = deep || width > 4096, g = String(Math.round(fps * 2));
  const color = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709', ...(deep ? ['-profile:v', 'main10', '-pix_fmt', nvenc ? 'p010le' : 'yuv420p10le'] : ['-pix_fmt', 'yuv420p'])];
  // Batas atas bitrate: cukup untuk detail 360 yang rapat, tanpa file yang membengkak.
  const cap = `${Math.max(4, Math.round((width * height * fps * { high: 0.32, medium: 0.16, small: 0.07 }[quality] * (hevc ? 0.5 : 1)) / 1e6))}M`, limit = ['-maxrate', cap, '-bufsize', cap];
  const q = { high: 18, medium: 23, small: 28 }[quality] + (hevc ? 2 : 0);
  if (nvenc) return ['-c:v', hevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', String(q), '-b:v', '0', ...limit, '-spatial-aq', '1', '-g', g, '-bf', '0', ...(hevc ? ['-tag:v', 'hvc1'] : []), ...color];
  return ['-c:v', hevc ? 'libx265' : 'libx264', '-preset', 'veryfast', '-crf', String(q), ...limit, '-g', g, '-bf', '0', ...(hevc ? ['-tag:v', 'hvc1'] : []), ...color];
}

/** Encoder proxy preview: keyframe rapat supaya geser timeline terasa instan, bitrate dibatasi agar hemat disk. */
export async function proxyArgs(width: number, shortest = width): Promise<string[]> {
  const nvenc = (await gpu()).nvenc && shortest >= TINY, rate = width > 1920 ? '16M' : '6M';
  return [...(nvenc ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '29', '-b:v', '0', '-spatial-aq', '1'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27']),
    '-maxrate', rate, '-bufsize', rate, '-g', '15', '-bf', '0', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709'];
}
