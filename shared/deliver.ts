/** Hasil akhir: jenis file, ukuran, tujuan siap pakai, dan hitungan bitrate. Dipakai jendela Ekspor, server, dan AI agent. */
import { z } from 'zod';
import { layoutClips } from './timeline.ts';
import { Range, type Project } from './project.ts';

/** kind: video = dari potongan yang digabung; loop = gambar bergerak pendek tanpa suara; still = satu frame. */
export const OUTPUTS = {
  mp4: { label: 'MP4 (H.264)', ext: 'mp4', kind: 'video', hint: 'Bisa diputar di mana saja' },
  hevc: { label: 'MP4 (H.265)', ext: 'mp4', kind: 'video', hint: 'Sekitar seperempat lebih kecil pada mutu yang mirip. HP dan TV lama mungkin tidak bisa memutarnya' },
  av1: { label: 'MP4 (AV1)', ext: 'mp4', kind: 'video', hint: 'Sekitar sepertiga lebih kecil. Hanya untuk perangkat baru dan YouTube' },
  master: { label: 'H.264 mutu tinggi', ext: 'mp4', kind: 'video', hint: 'Hampir tanpa penurunan mutu, untuk diedit lagi di aplikasi lain' },
  prores: { label: 'ProRes 422 HQ', ext: 'mov', kind: 'video', hint: 'Standar aplikasi editing profesional. Filenya sangat besar' },
  gif: { label: 'GIF', ext: 'gif', kind: 'loop', hint: 'Bergerak otomatis di mana saja, warnanya terbatas' },
  webp: { label: 'WebP', ext: 'webp', kind: 'loop', hint: 'Lebih tajam dan lebih kecil dari GIF, untuk situs web' },
  mp3: { label: 'MP3', ext: 'mp3', kind: 'audio', hint: 'Bisa diputar di mana saja' },
  m4a: { label: 'M4A (AAC)', ext: 'm4a', kind: 'audio', hint: 'Lebih kecil dengan mutu setara' },
  wav: { label: 'WAV', ext: 'wav', kind: 'audio', hint: 'Tanpa kompresi, untuk diolah lagi' },
  png: { label: 'PNG', ext: 'png', kind: 'still', hint: 'Tanpa kompresi yang merusak' },
  jpg: { label: 'JPG', ext: 'jpg', kind: 'still', hint: 'Lebih kecil, cukup untuk dibagikan' },
} as const;
export type OutputFormat = keyof typeof OUTPUTS;
export const kindOf = (f: OutputFormat) => OUTPUTS[f].kind;

/** Sisi terpendek hasil, piksel. */
export const SIZES = [2160, 1440, 1080, 720, 540, 480, 360] as const;
export const SPLITS = { chapters: 'Per bab', markers: 'Per penanda', clips: 'Per klip' } as const;
export type Split = keyof typeof SPLITS;

export const ExportOptions = z.object({
  format: z.enum(Object.keys(OUTPUTS) as [OutputFormat, ...OutputFormat[]]).default('mp4'),
  quality: z.enum(['high', 'medium', 'small']).default('high'),
  mode: z.enum(['flat', '360']).optional().describe('bawaan: pengaturan output proyek'),
  size: z.number().int().min(120).max(4320).optional().describe('sisi terpendek hasil dalam piksel (1080 = Full HD); tanpa ini ukuran proyek'),
  scale: z.union([z.literal(0.5), z.literal(1), z.literal(2)]).optional().describe('kelipatan ukuran proyek; diabaikan bila size diisi'),
  width: z.union([z.literal(3840), z.literal(5760), z.literal(7680)]).optional().describe('lebar panorama untuk mode 360'),
  fps: z.number().min(1).max(60).optional().describe('tanpa ini mengikuti proyek'),
  depth: z.union([z.literal(8), z.literal(10)]).optional().describe('10 = warna 10-bit; H.264 otomatis menjadi H.265'),
  range: z.union([Range, z.literal('marked')]).nullable().optional().describe('bagian timeline, detik; "marked" = titik masuk dan keluar proyek'),
  targetBytes: z.number().min(200_000).max(1e12).optional().describe('ukuran file paling besar; mutunya disesuaikan'),
  split: z.enum(['chapters', 'markers', 'clips']).optional().describe('satu file untuk tiap bagian'),
  t: z.number().min(0).optional().describe('waktu timeline untuk satu frame (png, jpg)'),
});
export type ExportOptions = z.infer<typeof ExportOptions>;

/** Tujuan siap pakai. `size` hanya memperkecil, tidak pernah memperbesar proyek. */
export const TARGETS = {
  youtube: { label: 'YouTube', hint: 'Mutu terbaik, sesuai ukuran proyek', options: { format: 'mp4', quality: 'high' } },
  vertical: { label: 'Reels, TikTok, Shorts', hint: 'Mutu tinggi, ukuran 1080 piksel', options: { format: 'mp4', quality: 'high', size: 1080 } },
  whatsapp: { label: 'WhatsApp', hint: 'Dikecilkan sampai muat dikirim', options: { format: 'mp4', quality: 'high', size: 720, targetBytes: 16e6 } },
  archive: { label: 'Simpan atau edit lagi', hint: 'Mutu tertinggi, file besar', options: { format: 'master', quality: 'high' } },
} as const satisfies Record<string, { label: string; hint: string; options: Partial<ExportOptions> }>;
export type TargetId = keyof typeof TARGETS;

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
/** Ukuran gambar hasil untuk sisi terpendek tertentu; bentuknya mengikuti proyek. */
export const sized = (w: number, h: number, short: number) => { const k = short / Math.min(w, h); return { width: even(w * k), height: even(h * k) }; };

export interface Budget { /** kbps */ video: number; audio: number; short: number; ok: boolean; /** detik terpanjang yang masih layak pada ukuran terkecil */ longest: number }
/** Bit per piksel paling rendah yang masih layak dilihat dengan H.264 dua lintasan. */
const LOWEST = 0.028;
/** Di atas ini mutunya tidak lagi terlihat lebih baik, jadi video pendek tidak perlu memenuhi batas ukurannya. */
const ENOUGH = 0.18;
/** Pembagian ukuran file: suara dulu, sisanya gambar. Bila terlalu sedikit untuk ukuran gambarnya, gambarnya yang diperkecil. */
export function budget(bytes: number, seconds: number, canvas: { width: number; height: number }, fps: number, short: number): Budget {
  const total = (bytes * 8 * 0.975) / Math.max(0.1, seconds) / 1000, audio = total > 1500 ? 128 : total > 500 ? 96 : 64, video = total - audio, rate = Math.min(fps, 30);
  const need = (s: number, share = LOWEST) => { const { width, height } = sized(canvas.width, canvas.height, s); return (width * height * rate * share) / 1000; }, steps = [short, ...SIZES.filter((s) => s < short)], fit = steps.find((s) => video >= need(s));
  const use = fit ?? steps.at(-1)!;
  return { video: Math.floor(Math.max(0, Math.min(video, need(use, ENOUGH)))), audio, short: use, ok: fit !== undefined, longest: (bytes * 8 * 0.975) / 1000 / (need(steps.at(-1)!) + 64) };
}

export interface Part { name: string; from: number; to: number }
/** Bagian-bagian untuk ekspor terpisah. Klip diambil tanpa transisinya, supaya tiap file bersih. */
export function partsOf(p: Project, split: Split): Part[] {
  const layout = layoutClips(p.clips), end = layout.at(-1)?.end ?? 0;
  if (split === 'clips') return layout.map((c, i) => ({ name: c.clip.name || `Klip ${i + 1}`, from: c.start + c.transition, to: layout[i + 1]?.start ?? c.end })).filter((x) => x.to - x.from > 0.04);
  const marks = p.markers.filter((m) => (split === 'chapters' ? m.kind === 'chapter' : m.kind !== 'beat') && m.t < end - 0.05).sort((a, b) => a.t - b.t), word = split === 'chapters' ? 'Bab' : 'Bagian';
  if (!marks.length) return [];
  const list = marks.map((m, i) => ({ name: m.name || `${word} ${i + 1}`, from: m.t, to: marks[i + 1]?.t ?? end }));
  if (list[0]!.from > 0.5) list.unshift({ name: 'Pembuka', from: 0, to: list[0]!.from }); else list[0]!.from = 0;
  return list.filter((x) => x.to - x.from > 0.04);
}

/** Panjang terlama untuk GIF dan WebP; lebih dari ini filenya tidak masuk akal. */
export const LOOP_LIMIT = 30;
/** Hasil pemeriksaan sesudah ekspor. */
export interface Check { ok: boolean; text: string }
export interface Estimate { /** byte; null bila belum bisa diukur */ bytes: number | null; /** detik mengerjakan */ seconds: number; /** diukur dari contoh, atau semua bagiannya sudah pernah dibuat */ from: 'sample' | 'cache' }
/** Gambaran hasil sebelum mengekspor. */
export interface Preview { width: number; height: number; fps: number; duration: number; files: number; /** ada rekaman 10-bit atau log di proyek */ deep: boolean; /** null = belum bisa diukur */ estimate: Estimate | null }
