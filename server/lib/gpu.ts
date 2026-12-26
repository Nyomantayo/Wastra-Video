/** Deteksi kemampuan mesin sekali saat server menyala: kartu grafis yang mengolah gambar (OpenCL) dan pembuat video (encoder). */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capture, ffmpeg } from './ffmpeg.ts';
import { PROGRAMS, ROOT, STATE_DIR } from './paths.ts';

export type Encoder = 'nvenc' | 'amf' | 'qsv' | 'cpu';
export const ENCODERS: Record<Encoder, string> = { nvenc: 'NVIDIA NVENC', amf: 'AMD AMF', qsv: 'Intel Quick Sync', cpu: 'CPU (x264)' };
export interface Gpu {
  opencl: boolean; nvenc: boolean; cuda: boolean; name: string; encoder: Encoder;
  /** perangkat OpenCL yang dipakai: nomornya menurut FFmpeg ("1.0") dan namanya */
  device: string; deviceName: string;
  /** gambar diolah prosesor karena tidak ada kartu grafis yang bisa */
  onCpu: boolean;
}
export interface OpenclDevice { id: string; platform: string; name: string }
const works = async (args: string[]) => { try { await ffmpeg({ args, cwd: ROOT }); return true; } catch { return false; } };

// ---------- OpenCL ----------
/**
 * Pengolah gambar untuk komputer tanpa kartu grafis yang mendukung OpenCL (scripts/setup-opencl.ts). FFmpeg menemukannya lewat variabel
 * lingkungan, jadi tidak ada yang didaftarkan ke Windows. Kartu grafis tetap didahulukan bila ada.
 * Buatan Intel ini gagal memuat bagiannya sendiri dari folder berhuruf di luar abjad Windows (misalnya 测试), jadi folder lain dipakai.
 */
export function plainFolder(list: string[]): string { return list.find((d) => /^[\x20-\x7e]*$/.test(d)) ?? list[0]!; }
export const CPU_OPENCL_DIR = plainFolder([join(PROGRAMS, 'opencl-cpu'), join(STATE_DIR, 'opencl-cpu'), join(process.env.ProgramData ?? 'C:\\ProgramData', 'Wastra Video', 'opencl-cpu')]);
const CPU_OPENCL = join(CPU_OPENCL_DIR, 'intelocl64.dll');
/** Daftar perangkat dari catatan FFmpeg, baris seperti "[OpenCL @ 0x1] 1.0: NVIDIA CUDA / NVIDIA GeForce RTX 5060 Ti". */
export const parseDevices = (log: string): OpenclDevice[] => [...log.matchAll(/\] (\d+\.\d+): (.*?) \/ (.*)/g)].map((m) => ({ id: m[1]!, platform: m[2]!.trim(), name: m[3]!.trim() }));
export const isCpuDevice = (d: OpenclDevice) => /portable computing/i.test(d.platform) || /processor|\bcpu\b|basic render|core\(tm\)|xeon|celeron|pentium|ryzen|athlon|epyc/i.test(d.name);
/** Yang paling mungkin kencang didahulukan. Laptop sering punya dua: kartu grafis terpisah dan yang menyatu dengan prosesor. */
export const rankDevice = (d: OpenclDevice): number => {
  const s = `${d.platform} ${d.name}`;
  return isCpuDevice(d) ? 0 : /openclon12/i.test(s) ? 1 : /nvidia/i.test(s) ? 5 : /\barc\b|radeon.*\b(rx|pro)\b|gfx(101[0-2]|103[0-4]|110[0-2]|120\d)/i.test(d.name) ? 4 : /intel/i.test(s) ? 2 : 3;
};
/**
 * Perangkat wajib disebut nomornya: tanpa itu FFmpeg menolak komputer yang punya lebih dari satu ("More than one matching device found"),
 * padahal laptop dengan dua kartu grafis sangat umum. Dicoba dengan kernel aplikasi yang sebenarnya, bukan hanya didaftar.
 */
export async function openclDevices(): Promise<(OpenclDevice & { onCpu: boolean })[]> {
  if (existsSync(CPU_OPENCL)) {
    process.env.OCL_ICD_FILENAMES = CPU_OPENCL;
    // Versi 2026.3 salah menghitung area warna bila piksel diolah berkelompok (selisihnya sampai 39 dari 255), dan menyiapkan kernelnya jauh lebih lama.
    process.env.CL_CONFIG_CPU_VECTORIZER_MODE = '1';
  }
  const { err } = await capture('ffmpeg', ['-v', 'verbose', '-init_hw_device', 'opencl=ocl', '-f', 'lavfi', '-i', 'nullsrc=s=64x64', '-frames:v', '1', '-f', 'null', '-']).catch(() => ({ err: '' }));
  return parseDevices(err).map((d) => ({ ...d, onCpu: isCpuDevice(d) }));
}
async function pickDevice(): Promise<OpenclDevice | null> {
  const wanted = process.env.WASTRA_OPENCL, list = (await openclDevices()).filter((d) => !wanted || (wanted === 'cpu' ? d.onCpu : d.id === wanted)).sort((a, b) => rankDevice(b) - rankDevice(a));
  for (const d of list) if (await works([
    '-init_hw_device', `opencl=ocl:${d.id}`, '-filter_hw_device', 'ocl', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1',
    '-vf', 'format=nv12,hwupload,split=3[a][b][c];[a][b][c]program_opencl=source=server/kernel/compose.cl:kernel=mean3:inputs=3:size=256x256,hwdownload,format=nv12', '-f', 'null', '-',
  ])) return d;
  return null;
}
let device = '';
/** Pilihan FFmpeg untuk menyalakan perangkat OpenCL yang terpilih; panggil setelah `gpu()` selesai. */
export const openclArgs = () => ['-init_hw_device', device ? `opencl=ocl:${device}` : 'opencl=ocl', '-filter_hw_device', 'ocl'];

// ---------- encoder ----------
/** NVENC menolak gambar yang sangat kecil. */
const TINY = 160;
interface Rate { q: number; limit: string[]; proxy?: boolean; /** 10-bit */ deep?: boolean }
/** Beberapa susunan per encoder, dari yang terbaik. Kartu lama tidak mengenal semuanya, jadi yang pertama berhasil yang dipakai. */
export const HARDWARE: Record<Exclude<Encoder, 'cpu'>, (codec: 'h264' | 'hevc', r: Rate) => string[][]> = {
  nvenc: (c, { q, limit, proxy }) => [['-c:v', `${c}_nvenc`, '-preset', 'p5', ...(proxy ? [] : ['-tune', 'hq']), '-rc', 'vbr', '-cq', String(q), '-b:v', '0', ...limit, '-spatial-aq', '1']],
  // Mutu tetap (CQP) dikenal semua generasi kartu AMD; batas bitrate tidak berlaku pada mode ini.
  amf: (c, { q, proxy }) => [['-c:v', `${c}_amf`, '-usage', 'transcoding', '-quality', proxy ? 'speed' : 'quality', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q + 2)]],
  // global_quality = mutu tetap yang menyesuaikan isi (ICQ); q:v = mutu tetap biasa untuk prosesor Intel yang lebih tua.
  qsv: (c, { q, proxy }) => { const head = ['-c:v', `${c}_qsv`, '-preset', proxy ? 'veryfast' : 'medium']; return [[...head, '-global_quality', String(q)], [...head, '-q:v', String(q)]]; },
};
const COLOR = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709'];
const tail = (encoder: Encoder, gop: number, hevc: boolean, deep = false) => ['-g', String(gop), '-bf', '0', ...(hevc ? ['-tag:v', 'hvc1'] : []), ...COLOR,
  ...(deep ? ['-profile:v', 'main10', '-pix_fmt', encoder === 'cpu' ? 'yuv420p10le' : 'p010le'] : ['-pix_fmt', encoder === 'qsv' || encoder === 'amf' ? 'nv12' : 'yuv420p'])];
const tried = new Map<string, Promise<boolean>>();
/** Mencoba membuat beberapa frame dengan ukuran dan pilihan yang persis sama: kartu yang bisa H.264 1080p belum tentu bisa H.265 8K. */
const canEncode = (args: string[], width: number, height: number, fps: number): Promise<boolean> => {
  const key = `${width}x${height} ${args.join(' ')}`, known = tried.get(key) ?? works(['-f', 'lavfi', '-i', `color=black:s=${width}x${height}:r=${fps.toFixed(3)}`, '-frames:v', '3', ...args, '-f', 'null', '-']);
  tried.set(key, known);
  return known;
};
export async function hardware(codec: 'h264' | 'hevc', width: number, height: number, fps: number, gop: number, r: Rate): Promise<string[] | null> {
  const { encoder } = await gpu();
  if (encoder === 'cpu' || Math.min(width, height) < TINY) return null;
  for (const set of HARDWARE[encoder](codec, r)) { const args = [...set, ...tail(encoder, gop, codec === 'hevc', r.deep)]; if (await canEncode(args, width, height, fps)) return args; }
  return null;
}
async function pickEncoder(): Promise<Encoder> {
  const wanted = process.env.WASTRA_ENCODER as Encoder | undefined;
  for (const e of ['nvenc', 'amf', 'qsv'] as const) {
    if (wanted && wanted !== e) continue;
    for (const set of HARDWARE[e]('h264', { q: 23, limit: [] })) if (await canEncode([...set, ...tail(e, 60, false)], 640, 360, 30)) return e;
  }
  return 'cpu';
}

// ---------- hasil ----------
let cached: Promise<Gpu> | null = null;
export const gpu = (): Promise<Gpu> => (cached ??= (async () => {
  const [found, encoder, cuda] = await Promise.all([pickDevice(), pickEncoder(), works(['-init_hw_device', 'cuda', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1', '-f', 'null', '-'])]);
  device = found?.id ?? '';
  return { opencl: !!found, nvenc: encoder === 'nvenc', cuda, name: ENCODERS[encoder], encoder, device, deviceName: found?.name ?? '', onCpu: !!found && isCpuDevice(found) };
})());
/** Periksa ulang, misalnya setelah FFmpeg dipasang dari dalam aplikasi. */
export function recheckGpu(): Promise<Gpu> { cached = null; tried.clear(); return gpu(); }

export type Quality = 'high' | 'medium' | 'small';
/** Argumen encoder untuk segmen; tanpa B-frame supaya segmen bisa disambung tanpa encode ulang. `deep` = 10-bit, selalu HEVC. */
export async function encoderArgs(width: number, height: number, quality: Quality, fps: number, deep = false): Promise<string[]> {
  const hevc = deep || width > 4096, gop = Math.round(fps * 2);
  // Batas atas bitrate: cukup untuk detail 360 yang rapat, tanpa file yang membengkak.
  const cap = `${Math.max(4, Math.round((width * height * fps * { high: 0.32, medium: 0.16, small: 0.07 }[quality] * (hevc ? 0.5 : 1)) / 1e6))}M`, limit = ['-maxrate', cap, '-bufsize', cap];
  const q = { high: 18, medium: 23, small: 28 }[quality] + (hevc ? 2 : 0);
  return await hardware(hevc ? 'hevc' : 'h264', width, height, fps, gop, { q, limit, deep })
    ?? ['-c:v', hevc ? 'libx265' : 'libx264', '-preset', 'veryfast', '-crf', String(q), ...limit, ...tail('cpu', gop, hevc, deep)];
}

/** Encoder proxy preview: keyframe rapat supaya geser timeline terasa instan, bitrate dibatasi agar hemat disk. */
export async function proxyArgs(width: number, shortest = width): Promise<string[]> {
  const rate = width > 1920 ? '16M' : '6M', limit = ['-maxrate', rate, '-bufsize', rate], even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return await hardware('h264', even(width), even(shortest), 30, 15, { q: 29, limit, proxy: true })
    ?? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', ...limit, ...tail('cpu', 15, false)];
}
