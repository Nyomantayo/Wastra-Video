/** Memilih penyandi video: yang dikerjakan kartu grafis lebih dulu, dengan format yang paling mudah dibuka di mana saja. */
export type Quality = 'hemat' | 'bagus' | 'terbaik' | 'sendiri';
export type Codec = 'auto' | 'h264' | 'av1' | 'vp9';
const LEVEL: Record<Exclude<Quality, 'sendiri'>, number> = { hemat: 0.5, bagus: 1, terbaik: 2.2 };

/** Bit per detik: 8 Mbps untuk 1080p 30 fps, naik lebih lambat daripada jumlah pikselnya. */
export const bitrateFor = (width: number, height: number, fps: number, q: Exclude<Quality, 'sendiri'>) =>
  Math.round((8e6 * LEVEL[q] * ((width * height) / (1920 * 1080)) ** 0.9 * (fps / 30) ** 0.6) / 1e5) * 1e5;

const NAME: Record<Exclude<Codec, 'auto'>, (big: boolean) => string> = {
  h264: (big) => (big ? 'avc1.640034' : 'avc1.640033'),
  av1: () => 'av01.0.13M.08',
  vp9: () => 'vp09.00.51.08',
};
/** Urutan yang dicoba. H.264 paling mudah dibuka, tetapi penyandi di kartu grafis berhenti di lebar 4096. */
export function candidates(width: number, height: number, want: Codec): { codec: string; hardwareAcceleration: HardwareAcceleration }[] {
  const big = width * height > 2560 * 1440, hw = (codec: string) => ({ codec, hardwareAcceleration: 'prefer-hardware' as const }), any = (codec: string) => ({ codec, hardwareAcceleration: 'no-preference' as const });
  const h264 = NAME.h264(big), av1 = NAME.av1(big), vp9 = NAME.vp9(big), hevc = 'hvc1.1.6.L153.B0';
  const first = want === 'auto' ? [] : [hw(NAME[want](big)), any(NAME[want](big))];
  return [...first, hw(h264), hw(av1), hw(hevc), any(h264), any(vp9)];
}
export async function pickEncoder(o: { width: number; height: number; fps: number; bitrate: number; codec: Codec }): Promise<VideoEncoderConfig | null> {
  // Chrome menolak penyandi kartu grafis di atas 1080p bila diminta 60 fps, padahal kartunya sanggup. Diminta sebagai 30 fps
  // lalu diberi 60, hasilnya sama; jatah bitnya dihitung per frame, jadi angkanya dibagi dua.
  const half = o.fps > 30 && o.width * o.height > 1920 * 1088;
  for (const c of candidates(o.width, o.height, o.codec)) {
    const config: VideoEncoderConfig = {
      ...c, width: o.width, height: o.height, framerate: half ? o.fps / 2 : o.fps, bitrate: half ? o.bitrate / 2 : o.bitrate, bitrateMode: 'variable', latencyMode: 'quality',
      ...(c.codec.startsWith('avc') ? { avc: { format: 'avc' as const } } : {}), ...(c.codec.startsWith('hvc') ? { hevc: { format: 'hevc' } } : {}),
    };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return config; } catch { /* nama codec tidak dikenal browser ini */ }
  }
  return null;
}
/** Nama yang ditampilkan di halaman rekaman. */
export const codecName = (codec: string) => (codec.startsWith('avc') ? 'H.264' : codec.startsWith('av01') ? 'AV1' : codec.startsWith('hvc') ? 'HEVC' : 'VP9');
