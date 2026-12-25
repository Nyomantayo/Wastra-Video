/**
 * Skema dokumen proyek. Satu dokumen JSON ini dipakai oleh UI, mesin ekspor, REST, dan AI agent (MCP).
 * Semua waktu dalam detik. Semua sudut dalam derajat.
 */
import { z } from 'zod';

const num = (lo: number, hi: number) => z.number().min(lo).max(hi);
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'warna harus berformat #rrggbb');
const Id = z.string().min(1).max(64);

export const EASES = ['smooth', 'ease', 'linear', 'hold'] as const;
/** Untuk video dan foto biasa: yaw/pitch = pusat gambar yang ditampilkan, persen dari tengah (-50..50, + = kanan/atas); fov = persen gambar yang terlihat (100 = penuh, 50 = zoom 2x). */
export const CameraKeyframe = z.object({
  t: z.number().min(0).describe('waktu pada MEDIA SUMBER (detik), bukan waktu timeline'),
  yaw: num(-3600, 3600).describe('derajat; + = menoleh ke kanan. Tidak dibungkus: 0 -> 360 berarti satu putaran penuh'),
  pitch: num(-90, 90).describe('derajat; + = mendongak ke atas'),
  roll: num(-360, 360).default(0).describe('derajat; + = kamera miring searah jarum jam'),
  fov: num(10, 340).default(100).describe('sudut pandang pada sisi terpanjang layar, derajat; kecil = zoom in'),
  lens: num(0, 1).default(0).describe('0 = lurus/normal, 0.5 = ultra-wide, 1 = stereografik (tiny planet)'),
  ease: z.enum(EASES).default('smooth').describe('gerakan dari keyframe ini ke berikutnya: smooth = spline halus, ease = mulai & berhenti pelan, linear, hold = diam lalu lompat'),
});
export type CameraKeyframe = z.infer<typeof CameraKeyframe>;

export const Grade = z.object({
  exposure: num(0.2, 3).default(1),
  contrast: num(0.5, 2).default(1),
  saturation: num(0, 2).default(1),
  temperature: num(-1, 1).default(0).describe('- = dingin/biru, + = hangat/oranye'),
  tint: num(-1, 1).default(0).describe('- = hijau, + = magenta'),
  highlights: num(-1, 1).default(0).describe('- = selamatkan langit yang terlalu terang, + = lebih terang'),
  shadows: num(-1, 1).default(0).describe('+ = angkat bagian gelap, - = lebih pekat'),
  fade: num(0, 1).default(0).describe('hitam memudar ala film'),
  vignette: num(0, 1).default(0).describe('tepi menggelap'),
  sharpness: num(0, 1).default(0).describe('ketajaman'),
});
export type Grade = z.infer<typeof Grade>;

// ---------- warna lanjutan (lihat shared/color.ts) ----------
/** Bagian warna yang bisa diatur sendiri; at = hue pusatnya. */
export const HUES = { merah: { label: 'Merah', at: 0 }, jingga: { label: 'Jingga', at: 30 }, kuning: { label: 'Kuning', at: 60 }, hijau: { label: 'Hijau', at: 120 }, toska: { label: 'Toska', at: 175 }, biru: { label: 'Biru', at: 215 }, ungu: { label: 'Ungu', at: 270 }, merahmuda: { label: 'Merah muda', at: 320 } } as const;
export type Hue = keyof typeof HUES;
const Curve = z.array(z.tuple([num(0, 1), num(0, 1)])).max(16).default([]).describe('titik [masuk, keluar] 0..1; kosong = lurus');
export const Curves = z.object({ all: Curve.describe('terang-gelap semua warna; titik [masuk, keluar] 0..1, kosong = lurus'), r: Curve, g: Curve, b: Curve });
export type Curves = z.infer<typeof Curves>;
const Wheel = z.object({ hue: num(0, 360).default(0).describe('0 = merah, 120 = hijau, 240 = biru'), amount: num(0, 1).default(0), level: num(-1, 1).default(0).describe('+ = lebih terang') });
export const Wheels = z.object({ shadows: Wheel.prefault({}), mids: Wheel.prefault({}), highlights: Wheel.prefault({}) });
export type Wheels = z.infer<typeof Wheels>;
const HueShift = z.object({ hue: num(-1, 1).default(0).describe('geser ke warna tetangga'), saturation: num(-1, 1).default(0), light: num(-1, 1).default(0) });
export type HueShift = z.infer<typeof HueShift>;
export const ColorPlus = z.object({
  lut: z.object({ name: z.string().min(1).max(200), amount: num(0, 1).default(1) }).nullable().default(null).describe('file .cube milik pengguna; daftarnya di GET /api/luts'),
  curves: Curves.prefault({}),
  wheels: Wheels.prefault({}).describe('roda warna: bayangan, nada tengah, sorotan'),
  hues: z.partialRecord(z.enum(Object.keys(HUES) as [Hue, ...Hue[]]), HueShift).default({}).describe('ubah satu warna saja, mis. langit (biru) atau daun (hijau)'),
});
export type ColorPlus = z.infer<typeof ColorPlus>;

/** Efek gambar. Pada hasil 360 semuanya dihitung di permukaan bola, jadi tidak ada garis sambungan. */
export const Fx = z.object({
  blur: num(0, 1).default(0).describe('buram seluruh gambar'),
  glow: num(0, 1).default(0).describe('bagian terang berpendar lembut'),
  split: num(0, 1).default(0).describe('warna terbelah di tepi, seperti lensa lama'),
  grain: num(0, 1).default(0).describe('butiran film'),
  glitch: num(0, 1).default(0).describe('gangguan sinyal sesekali'),
  shake: num(0, 1).default(0).describe('getaran kamera; hanya untuk hasil video biasa'),
});
export type Fx = z.infer<typeof Fx>;

export const TRANSITIONS = ['none', 'dissolve', 'fadeblack', 'fadewhite', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'circleopen', 'zoomin', 'blur', 'whipleft', 'whipright', 'spin', 'zoomblur', 'glitch', 'lightleak'] as const;
export const Transition = z.object({ type: z.enum(TRANSITIONS).default('none'), duration: num(0, 5).default(0.6) });

/** Kurva kecepatan (TimeShift). Di antara dua titik, kecepatan berubah linear terhadap waktu sumber. */
export const SpeedKey = z.object({ t: z.number().min(0).describe('waktu media sumber'), speed: num(0.1, 16) });
export type SpeedKey = z.infer<typeof SpeedKey>;

/** Area yang dikotak-kotakkan (wajah, plat nomor). Posisi mengikuti keyframe, mis. hasil pelacakan objek. */
export const Censor = z.object({
  id: Id,
  name: z.string().max(100).default(''),
  shape: z.enum(['circle', 'box']).default('circle'),
  size: num(0.5, 120).default(8).describe('klip 360: lebar area dalam derajat. Video biasa: lebar dalam persen lebar gambar'),
  from: z.number().min(0).nullable().default(null).describe('waktu media sumber mulai berlaku; null = sejak awal'),
  to: z.number().min(0).nullable().default(null),
  keys: z.array(z.object({ t: z.number().min(0), yaw: num(-3600, 3600), pitch: num(-90, 90) })).min(1).max(5000)
    .describe('klip 360: arah pusat area (dunia yang distabilkan, sama dengan keyframe kamera). Video biasa: yaw/pitch = x/y pusat dalam persen dari tengah gambar (-50..50), + = kanan/atas'),
});
export type Censor = z.infer<typeof Censor>;
export const MAX_CENSOR = 8;

export const AUDIO_ENHANCE = ['none', 'voice', 'wind'] as const;

/** Penghalus goyangan rekaman biasa (tanpa gyro); dibaca dari gambarnya. Rekaman 360 memakai `stabilization`. */
export const Steady = z.object({
  mode: z.enum(['off', 'smooth', 'still']).default('off').describe('smooth = gerakan kamera menjadi halus seperti memakai gimbal, still = kamera diam seperti di atas tripod'),
  amount: num(0, 1).default(0.5).describe('untuk smooth: 0 = hanya getaran kecil, 1 = jalur selurus mungkin'),
  crop: num(0, 0.4).nullable().default(null).describe('bagian tepi yang boleh dipotong (0.1 = gambar diperbesar sekitar 11%). null = secukupnya untuk rekaman ini'),
});
export type Steady = z.infer<typeof Steady>;
/** Pembetulan bentuk gambar biasa. Perbesarannya mengikuti otomatis supaya tidak ada tepi kosong. */
export const Optics = z.object({
  barrel: num(-1, 1).default(0).describe('lengkung lensa: + meluruskan garis yang melengkung ke luar (kamera aksi, lensa lebar), - sebaliknya'),
  tiltX: num(-1, 1).default(0).describe('perspektif mendatar: + memperbesar sisi kanan'),
  tiltY: num(-1, 1).default(0).describe('perspektif tegak: + memperbesar sisi atas, menegakkan gedung yang direkam dari bawah'),
});
export type Optics = z.infer<typeof Optics>;

export const Clip = z.object({
  id: Id,
  mediaId: Id,
  name: z.string().max(200).default('').describe('nama scene'),
  note: z.string().max(2000).default('').describe('catatan skenario/scene, tidak ikut dirender'),
  in: z.number().min(0).describe('awal potongan pada media sumber'),
  out: z.number().positive().describe('akhir potongan pada media sumber'),
  speed: num(0.1, 16).default(1).describe('kecepatan tetap; diabaikan bila speedCurve terisi'),
  speedCurve: z.array(SpeedKey).max(50).default([]).describe('kosong = kecepatan tetap. Minimal 2 titik untuk ramp, mis. pelan di tengah aksi'),
  motionBlur: num(0, 1).default(0).describe('buram gerak alami untuk bagian yang dipercepat'),
  denoise: num(0, 1).default(0).describe('kurangi bintik pada rekaman gelap; hanya terlihat di hasil ekspor dan cek kualitas'),
  volume: num(0, 3).default(1).describe('volume suara asli klip'),
  audioEnhance: z.enum(AUDIO_ENHANCE).default('none').describe('voice = jernihkan suara orang, wind = kurangi angin & gemuruh'),
  censors: z.array(Censor).max(MAX_CENSOR).default([]),
  stabilization: z.enum(['lock', 'follow', 'off']).default('lock').describe('lock = horizon & arah terkunci ke dunia, follow = horizon rata tapi arah mengikuti kamera secara halus, off = mentah'),
  stepDamping: num(0, 1).default(1).describe('media 360: seberapa kuat ayunan langkah kaki diredam. Kecilkan bila pemandangannya sangat jauh atau direkam dari kendaraan'),
  steady: Steady.prefault({}).describe('video biasa: haluskan goyangan kamera'),
  optics: Optics.prefault({}).describe('video dan foto biasa: luruskan lensa dan perspektif'),
  camera: z.array(CameraKeyframe).default([]).describe('media 360: arah pandang, kosong = lurus ke depan. Video/foto biasa: zoom dan geser, yaw/pitch = pusat gambar dalam persen dari tengah, fov = persen gambar yang terlihat (100 = penuh)'),
  turnFront: z.boolean().default(false).describe('hasil 360: arah depan penonton ikut berputar mengikuti kiri/kanan keyframe kamera, mis. menyusuri jalan yang berbelok. false = arah depan tetap'),
  take: Id.nullable().default(null).describe('diisi saat klip yang kameranya bergerak dibelah: potongan dengan take yang sama punya satu arah depan di hasil 360'),
  grade: Grade.prefault({}),
  color: ColorPlus.prefault({}).describe('LUT, kurva, roda warna, dan warna per bagian; bekerja sesudah grade'),
  fx: Fx.prefault({}),
  transition: Transition.prefault({}).describe('transisi MASUK dari klip sebelumnya; kedua klip tumpang tindih selama durasi ini'),
  fit: z.enum(['cover', 'contain']).default('cover').describe('untuk media biasa: cover = penuhi layar, contain = tampil utuh dengan background'),
  scale: num(0.1, 1).default(1).describe('ukuran bingkai klip di layar; < 1 memperlihatkan background'),
  x: num(-1, 1).default(0).describe('geser bingkai, pecahan lebar layar'),
  y: num(-1, 1).default(0),
  radius: num(0, 0.5).default(0).describe('sudut membulat bingkai, pecahan sisi terpendek'),
});
export type Clip = z.infer<typeof Clip>;

/** Nama font. Selain bawaan, bisa juga font milik pengguna atau yang terpasang di komputer; daftarnya di shared/fonts.ts dan GET /api/fonts. */
const Font = z.string().trim().min(1).max(100);
export const OVERLAY_ANIMS = ['none', 'fade', 'slide-up', 'slide-left', 'pop', 'zoom'] as const;
/** Menempelkan overlay ke arah tertentu di dunia 360, jadi seolah berada di lokasi itu. */
export const Anchor = z.object({
  clipId: Id.describe('klip 360 tempat overlay menempel'),
  keys: z.array(z.object({ t: z.number().min(0).describe('waktu media sumber'), yaw: num(-3600, 3600), pitch: num(-90, 90) })).min(1).max(5000).describe('satu titik = diam di tempat; banyak titik = mengikuti objek'),
});
export type Anchor = z.infer<typeof Anchor>;

/** Titik gerak teks, gambar, atau video kecil. t = detik sejak overlay mulai tampil. */
export const OverlayKey = z.object({
  t: z.number().min(0), x: num(-0.5, 1.5), y: num(-0.5, 1.5),
  scale: num(0.05, 8).default(1).describe('pengali ukuran'), rotation: num(-3600, 3600).default(0), opacity: num(0, 1).default(1),
  ease: z.enum(EASES).default('smooth'),
});
export type OverlayKey = z.infer<typeof OverlayKey>;
const overlayBase = {
  id: Id,
  start: z.number().min(0).describe('waktu timeline'),
  duration: num(0.1, 36000),
  x: num(-0.5, 1.5).default(0.5).describe('titik tengah, pecahan lebar layar'),
  y: num(-0.5, 1.5).default(0.5).describe('titik tengah, pecahan tinggi layar'),
  opacity: num(0, 1).default(1),
  rotation: num(-360, 360).default(0).describe('derajat, + = searah jarum jam'),
  animIn: z.enum(OVERLAY_ANIMS).default('fade'),
  animOut: z.enum(OVERLAY_ANIMS).default('fade'),
  keys: z.array(OverlayKey).max(200).default([]).describe('kosong = diam. Bila terisi, x, y, rotation, dan opacity diambil dari titik-titik ini'),
  anchor: Anchor.nullable().default(null).describe('null = posisi tetap di layar (x,y). Bila terisi, x,y menjadi geseran dari titik jangkar: 0.5 = tepat di titik'),
  lane: z.number().int().min(0).max(200).default(0).describe('lajur yang diinginkan di timeline, 0 = paling bawah. Urutan tumpukannya ditentukan urutan daftar; ubah dengan overlay.order'),
};
export const TextOverlay = z.object({
  ...overlayBase,
  type: z.literal('text'),
  text: z.string().min(1).max(2000),
  font: Font.default('Poppins'),
  size: num(0.01, 0.5).default(0.07).describe('tinggi huruf, pecahan sisi terpendek layar'),
  bold: z.boolean().default(true),
  italic: z.boolean().default(false),
  color: Color.default('#ffffff'),
  align: z.enum(['left', 'center', 'right']).default('center'),
  maxWidth: num(0.1, 1).default(0.85).describe('lebar maksimum sebelum pindah baris, pecahan lebar layar'),
  boxColor: Color.nullable().default(null).describe('warna kotak latar teks, null = tanpa kotak'),
  boxOpacity: num(0, 1).default(0.6),
  outline: Color.nullable().default(null),
  shadow: z.boolean().default(true),
});
export const ImageOverlay = z.object({
  ...overlayBase,
  type: z.literal('image'),
  mediaId: Id,
  width: num(0.02, 2).default(0.3).describe('pecahan lebar layar'),
  radius: num(0, 0.5).default(0),
});
/** Layar hijau: warna latar menjadi tembus pandang. */
export const ChromaKey = z.object({ color: Color.default('#00d000'), similarity: num(0.01, 0.6).default(0.16).describe('makin besar makin banyak warna mirip yang hilang'), blend: num(0, 0.5).default(0.06).describe('kelembutan tepi'), spill: num(0, 1).default(0.8).describe('hapus pantulan warna latar di tepi objek') });
export type ChromaKey = z.infer<typeof ChromaKey>;
/** Gambar-dalam-gambar: video kedua, atau sudut lain dari rekaman 360 yang sama. */
export const VideoOverlay = z.object({
  ...overlayBase,
  type: z.literal('video'),
  mediaId: Id,
  in: z.number().min(0).default(0).describe('mulai dari detik ke berapa di media sumber'),
  speed: num(0.1, 16).default(1),
  width: num(0.05, 1).default(0.32).describe('pecahan lebar layar'),
  aspect: num(0.2, 5).default(16 / 9).describe('perbandingan lebar : tinggi bingkai'),
  radius: num(0, 0.5).default(0.08).describe('0.5 = lingkaran bila aspect 1'),
  border: z.object({ color: Color, width: num(0, 0.1) }).nullable().default(null),
  softness: num(0, 1).default(0).describe('tepi memudar ke dalam: 0 = tegas, 1 = memudar sejak titik tengah. Tidak berlaku bersama layar hijau'),
  volume: num(0, 3).default(0),
  stabilization: z.enum(['lock', 'follow', 'off']).default('lock'),
  steady: Steady.prefault({}).describe('video biasa: haluskan goyangan kamera'),
  optics: Optics.prefault({}).describe('video biasa: luruskan lensa dan perspektif'),
  camera: z.array(CameraKeyframe).default([]).describe('media 360: arah pandang; video biasa: zoom dan geser'),
  grade: Grade.prefault({}),
  chroma: ChromaKey.nullable().default(null).describe('hilangkan latar satu warna (layar hijau)'),
});
export type VideoOverlay = z.infer<typeof VideoOverlay>;
export const Overlay = z.discriminatedUnion('type', [TextOverlay, ImageOverlay, VideoOverlay]);
export type TextOverlay = z.infer<typeof TextOverlay>;
export type ImageOverlay = z.infer<typeof ImageOverlay>;
export type Overlay = z.infer<typeof Overlay>;

export const AudioItem = z.object({
  id: Id,
  kind: z.enum(['music', 'voice', 'sfx']).default('music'),
  mediaId: Id,
  name: z.string().max(200).default(''),
  start: z.number().min(0).describe('waktu timeline'),
  in: z.number().min(0).default(0).describe('mulai dari detik ke berapa di file audio'),
  duration: num(0.05, 36000),
  volume: num(0, 3).default(1),
  fadeIn: num(0, 30).default(0),
  fadeOut: num(0, 30).default(0),
  loop: z.boolean().default(false).describe('ulangi file bila duration lebih panjang dari audionya'),
  enhance: z.enum(AUDIO_ENHANCE).default('none'),
});
export type AudioItem = z.infer<typeof AudioItem>;

export const CAPTION_STYLES = ['klasik', 'kotak', 'tebal', 'sorot', 'minimal'] as const;
export const CaptionItem = z.object({
  id: Id, start: z.number().min(0), end: z.number().positive(), text: z.string().min(1).max(500),
  wordStarts: z.array(z.number().min(0)).max(200).optional().describe('waktu timeline mulai tiap kata (gaya "sorot"); diabaikan bila jumlahnya tidak sama dengan jumlah kata'),
});
export type CaptionItem = z.infer<typeof CaptionItem>;
export const Captions = z.object({
  visible: z.boolean().default(true),
  style: z.enum(CAPTION_STYLES).default('klasik'),
  font: Font.nullable().default(null).describe('null = huruf bawaan gayanya'),
  size: num(0.02, 0.15).default(0.05).describe('tinggi huruf, pecahan sisi terpendek layar'),
  y: num(0.05, 0.95).default(0.86).describe('titik tengah vertikal'),
  color: Color.default('#ffffff'),
  accent: Color.default('#ffd60a').describe('warna kotak/sorotan'),
  items: z.array(CaptionItem).default([]).describe('waktu timeline, berurutan'),
});
export type Captions = z.infer<typeof Captions>;

export const Marker = z.object({ id: Id, t: z.number().min(0).describe('waktu timeline'), name: z.string().max(200).default(''), kind: z.enum(['chapter', 'note', 'beat']).default('note') });
export type Marker = z.infer<typeof Marker>;

/** Trek di timeline. overlay = teks, gambar, dan video kecil; video = klip utama; sisanya sama dengan jenis audio. */
export const TRACKS = ['overlay', 'caption', 'video', 'voice', 'sfx', 'music'] as const;
export type TrackId = (typeof TRACKS)[number];
export const Track = z.object({
  muted: z.boolean().default(false).describe('tidak terdengar'),
  solo: z.boolean().default(false).describe('hanya trek solo yang terdengar'),
  hidden: z.boolean().default(false).describe('gambarnya tidak tampil (trek overlay dan video; teks otomatis memakai captions.visible)'),
  locked: z.boolean().default(false).describe('isinya tidak bisa diubah sampai kuncinya dibuka'),
});
export type Track = z.infer<typeof Track>;
/** Rentang kerja di timeline (titik masuk dan keluar). */
export const Range = z.object({ from: z.number().min(0), to: z.number().positive() });
export type Range = z.infer<typeof Range>;

export const Background = z.discriminatedUnion('type', [
  z.object({ type: z.literal('color'), color: Color }),
  z.object({ type: z.literal('gradient'), from: Color, to: Color, angle: num(0, 360).default(180) }),
  z.object({ type: z.literal('blur'), amount: num(0, 1).default(0.6) }).describe('klip itu sendiri, diperbesar dan diburamkan'),
  z.object({ type: z.literal('image'), mediaId: Id }),
]);
export type Background = z.infer<typeof Background>;

export const Canvas = z.object({
  width: z.number().int().min(128).max(8192).multipleOf(2),
  height: z.number().int().min(128).max(8192).multipleOf(2),
  fps: z.union([z.literal(24), z.literal(25), z.literal(29.97), z.literal(30), z.literal(50), z.literal(59.94), z.literal(60)]),
  background: Background,
});
export type Canvas = z.infer<typeof Canvas>;

export const Project = z.object({
  id: Id,
  name: z.string().min(1).max(200),
  rev: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string(),
  canvas: Canvas,
  /** trek utama: klip berurutan tanpa celah */
  clips: z.array(Clip),
  overlays: z.array(Overlay),
  audio: z.array(AudioItem),
  /** kecilkan musik & suara klip otomatis saat ada voice over */
  ducking: z.object({ enabled: z.boolean(), amount: num(0, 1).describe('0 = tidak dikecilkan, 1 = hampir senyap') }),
  captions: Captions.prefault({}),
  markers: z.array(Marker).max(5000).default([]),
  /** bisukan, solo, sembunyikan, kunci per trek; yang tidak disebut = biasa saja */
  tracks: z.partialRecord(z.enum(TRACKS), Track).default({}),
  /** titik masuk dan keluar: diputar berulang, dan bisa diekspor sendiri */
  range: Range.nullable().default(null),
  /** tujuan video: '360' = penonton bisa memutar pandangan sendiri (YouTube 360), 'flat' = video biasa */
  output: z.enum(['flat', '360']).default('flat'),
  /** samakan kenyaringan akhir ke standar YouTube (-14 LUFS) */
  loudness: z.enum(['youtube', 'off']).default('youtube'),
});
export type Project = z.infer<typeof Project>;

export const CANVAS_PRESETS = {
  'landscape-1080': { label: 'YouTube 16:9', width: 1920, height: 1080 },
  'landscape-4k': { label: 'YouTube 4K', width: 3840, height: 2160 },
  'portrait-1080': { label: 'Reels / TikTok 9:16', width: 1080, height: 1920 },
  'square-1080': { label: 'Kotak 1:1', width: 1080, height: 1080 },
  'portrait-45': { label: 'Feed Instagram 4:5', width: 1080, height: 1350 },
} as const;
export type CanvasPreset = keyof typeof CANVAS_PRESETS;

/** Filter siap pakai: hanya kumpulan nilai grade, jadi tetap bisa disetel lagi. */
/** Pengaturan warna lanjutan sebagian; sisanya netral. */
export type ColorInput = z.input<typeof ColorPlus>;
export const LOOKS: Record<string, { label: string; grade: Partial<Grade>; color?: ColorInput }> = {
  asli: { label: 'Asli', grade: {} },
  cerah: { label: 'Cerah', grade: { exposure: 1.1, contrast: 1.04, saturation: 1.12, shadows: 0.25, highlights: -0.15 } },
  sinematik: { label: 'Sinematik', grade: { contrast: 1.12, saturation: 0.88, temperature: 0.12, tint: -0.06, shadows: -0.12, highlights: -0.25, fade: 0.12, vignette: 0.3 } },
  hangat: { label: 'Hangat', grade: { exposure: 1.03, saturation: 1.05, temperature: 0.38, shadows: 0.12, highlights: -0.1 } },
  dingin: { label: 'Dingin', grade: { contrast: 1.06, saturation: 0.95, temperature: -0.35, highlights: -0.1 } },
  tropis: { label: 'Tropis', grade: { exposure: 1.05, contrast: 1.08, saturation: 1.3, temperature: 0.1, shadows: 0.2, highlights: -0.3, sharpness: 0.2 } },
  film: { label: 'Film lama', grade: { contrast: 0.94, saturation: 0.75, temperature: 0.22, tint: 0.05, fade: 0.4, vignette: 0.35 } },
  hitamputih: { label: 'Hitam putih', grade: { contrast: 1.18, saturation: 0, shadows: -0.05, vignette: 0.2 } },
  tealorange: { label: 'Teal & Orange', grade: { contrast: 1.08, saturation: 1.05, highlights: -0.15 }, color: { wheels: { shadows: { hue: 190, amount: 0.42 }, mids: { hue: 25, amount: 0.12 }, highlights: { hue: 35, amount: 0.3 } }, hues: { hijau: { hue: -0.35, saturation: -0.35, light: 0 }, biru: { hue: -0.3, saturation: 0.1, light: 0 } } } },
  senja: { label: 'Senja', grade: { exposure: 1.02, saturation: 1.08, temperature: 0.2, highlights: -0.2 }, color: { wheels: { shadows: { hue: 285, amount: 0.22 }, highlights: { hue: 32, amount: 0.45 } }, curves: { all: [[0, 0.02], [0.3, 0.27], [0.7, 0.75], [1, 0.98]] } } },
  pastel: { label: 'Pastel', grade: { exposure: 1.06, saturation: 0.82, contrast: 0.92 }, color: { wheels: { shadows: { hue: 220, amount: 0.12, level: 0.12 }, highlights: { hue: 340, amount: 0.12 } }, curves: { all: [[0, 0.08], [0.5, 0.56], [1, 0.97]] } } },
  neon: { label: 'Neon malam', grade: { contrast: 1.15, saturation: 1.25, shadows: 0.1 }, color: { wheels: { shadows: { hue: 250, amount: 0.38 }, highlights: { hue: 320, amount: 0.2 } }, hues: { hijau: { hue: 0.5, saturation: 0, light: 0 } } } },
  malam: { label: 'Selamatkan gelap', grade: { exposure: 1.35, contrast: 1.03, saturation: 1.08, shadows: 0.6, highlights: -0.3 } },
};

/** Sudut pandang siap pakai. */
export const VIEW_PRESETS = {
  normal: { label: 'Normal', fov: 90, lens: 0 },
  wide: { label: 'Lebar', fov: 115, lens: 0.35 },
  ultrawide: { label: 'Ultra-wide', fov: 150, lens: 0.7 },
  closeup: { label: 'Close-up', fov: 50, lens: 0 },
  'tiny-planet': { label: 'Tiny Planet', fov: 290, lens: 1, pitch: -90 },
  'rabbit-hole': { label: 'Rabbit Hole', fov: 290, lens: 1, pitch: 90 },
} as const;
export type ViewPreset = keyof typeof VIEW_PRESETS;

export type MediaKind = 'insv' | 'equirect' | 'video' | 'image' | 'audio';
/** Asal media yang dibuat dari potongan media lain (lihat shared/derive.ts). */
export interface Derived {
  from: string;
  /** smooth = ditambah gambar antara untuk gerak lambat, reverse = diputar mundur */
  kind: 'smooth' | 'reverse';
  /** bagian media asal yang dipakai, detik */
  start: number;
  end: number;
  /** smooth: fps dikali berapa */
  factor: number;
}
export interface Media {
  id: string;
  name: string;
  kind: MediaKind;
  /** true untuk insv & equirect: kamera virtual bisa digerakkan */
  is360: boolean;
  /** lokasi file asli di komputer (tidak pernah diubah atau dihapus oleh aplikasi) */
  path: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  frames: number;
  hasAudio: boolean;
  /** tersedia data gyro: stabilisasi lock/follow berfungsi */
  hasMotion: boolean;
  /** video biasa: goyangan kameranya sudah dibaca dari gambar, jadi `steady` langsung berlaku di preview */
  hasShake?: boolean;
  /** model kamera bila diketahui */
  camera: string;
  /** voice over hasil TTS menyimpan naskahnya di sini */
  transcript?: string;
  /** terisi bila media ini dibuat dari media lain */
  derived?: Derived;
  createdAt: string;
  status: 'processing' | 'ready' | 'error';
  progress: number;
  error?: string;
}

export interface Job {
  id: string;
  type: 'import' | 'export' | 'convert' | 'analyze';
  title: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  /** 0..1 */
  progress: number;
  message: string;
  projectId?: string;
  mediaId?: string;
  output?: { file: string; path: string; url: string; size: number };
  /** hasil pekerjaan 'analyze' (pelacakan, teks otomatis, dsb.); bentuknya dijelaskan di docs/API.md */
  result?: unknown;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}
