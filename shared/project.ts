/**
 * Skema dokumen proyek. Satu dokumen JSON ini dipakai oleh UI, mesin ekspor, REST, dan AI agent (MCP).
 * Semua waktu dalam detik. Semua sudut dalam derajat.
 */
import { z } from 'zod';
import type { Anim } from './anim.ts';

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
const Gain = num(0.25, 4);
export const ColorPlus = z.object({
  white: z.tuple([Gain, Gain, Gain]).nullable().default(null).describe('putih yang dibetulkan: pengali merah, hijau, biru; dihitung dari pipet putih'),
  lut: z.object({ name: z.string().min(1).max(200), amount: num(0, 1).default(1) }).nullable().default(null).describe('file .cube milik pengguna; daftarnya di GET /api/luts'),
  curves: Curves.prefault({}),
  wheels: Wheels.prefault({}).describe('roda warna: bayangan, nada tengah, sorotan'),
  hues: z.partialRecord(z.enum(Object.keys(HUES) as [Hue, ...Hue[]]), HueShift).default({}).describe('ubah satu warna saja, mis. langit (biru) atau daun (hijau)'),
});
export type ColorPlus = z.infer<typeof ColorPlus>;

// ---------- warna sebagian (lihat shared/mask.ts) ----------
export const MASK_SHAPES = ['ellipse', 'box', 'line', 'all'] as const;
/** Bagian grade yang masuk akal untuk sebagian gambar. */
export const MaskGrade = Grade.pick({ exposure: true, contrast: true, saturation: true, temperature: true, tint: true, highlights: true, shadows: true });
export const ColorPick = z.object({
  hue: num(0, 360).describe('0 = merah, 120 = hijau, 240 = biru'),
  range: num(1, 180).default(25).describe('lebar rentang warna ke tiap sisi, derajat; 180 = semua warna'),
  satLo: num(0, 1).default(0.1), satHi: num(0, 1).default(1).describe('batas kepekatan'),
  lightLo: num(0, 1).default(0), lightHi: num(0, 1).default(1).describe('batas terang'),
  soft: num(0, 1).default(0.4).describe('kelembutan peralihan'),
});
export type ColorPick = z.infer<typeof ColorPick>;
/** Koreksi warna yang hanya berlaku pada sebagian gambar. Satuannya sama dengan sensor. */
export const Mask = z.object({
  id: Id,
  name: z.string().max(100).default(''),
  on: z.boolean().default(true),
  shape: z.enum(MASK_SHAPES).default('ellipse').describe('line = semua di atas garis, untuk langit; all = seluruh gambar, dipakai bersama pick'),
  width: num(0.5, 360).default(40).describe('klip 360: derajat. Video biasa: persen lebar gambar'),
  height: num(0.5, 360).default(40).describe('satuan sama dengan width; untuk line = panjang peralihan'),
  turn: num(-180, 180).default(0).describe('kemiringan, derajat, + = searah jarum jam'),
  soft: num(0, 1).default(0.5).describe('tepi memudar ke dalam: 0 = tegas, 1 = sejak titik tengah'),
  invert: z.boolean().default(false).describe('berlaku di luar areanya'),
  from: z.number().min(0).nullable().default(null).describe('waktu media sumber mulai berlaku; null = sejak awal'),
  to: z.number().min(0).nullable().default(null),
  keys: z.array(z.object({ t: z.number().min(0), yaw: num(-3600, 3600), pitch: num(-90, 90) })).min(1).max(5000).default([{ t: 0, yaw: 0, pitch: 0 }]).describe('pusat area, sama dengan keys pada censors; satu titik = diam, banyak titik = mengikuti objek'),
  pick: ColorPick.nullable().default(null).describe('hanya warna tertentu di dalam area, mis. langit biru atau kulit'),
  grade: MaskGrade.prefault({}),
  hue: num(-180, 180).default(0).describe('putar warna, derajat'),
  amount: num(0, 1).default(1),
});
export type Mask = z.infer<typeof Mask>;
export const MAX_MASK = 6;

/** Satu tampilan utuh yang dipasang di atas warna tiap klip. */
export const LookLayer = z.object({
  name: z.string().max(100).default('').describe('nama gaya yang dipakai'),
  amount: num(0, 1).default(1).describe('kekuatan'),
  grade: Grade.prefault({}),
  color: ColorPlus.prefault({}),
});
export type LookLayer = z.infer<typeof LookLayer>;
export const Master = LookLayer.extend({ small: z.boolean().default(true).describe('ikut mewarnai video kecil') });
export type Master = z.infer<typeof Master>;
/** Klip yang direkam di tempat atau cahaya yang sama, diwarnai bersama. */
export const ClipGroup = LookLayer.extend({ id: Id, name: z.string().min(1).max(100) });
export type ClipGroup = z.infer<typeof ClipGroup>;

/** Rekaman log yang rumusnya diterbitkan pembuatnya (lihat shared/log.ts). */
export const LOGS = { slog3: 'Sony S-Log3', clog3: 'Canon Log 3', vlog: 'Panasonic V-Log', applelog: 'Apple Log', dlog: 'DJI D-Log' } as const;
export type LogKind = keyof typeof LOGS;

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

export const TRANSITIONS = ['none', 'dissolve', 'fadeblack', 'fadewhite', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'circleopen', 'zoomin', 'blur', 'whipleft', 'whipright', 'spin', 'zoomblur', 'glitch', 'lightleak',
  'pushleft', 'pushright', 'pushup', 'pushdown', 'swirl', 'flash', 'page', 'blocks', 'diagonal', 'ink', 'ripple', 'burn', 'blinds', 'pixelate', 'weave', 'star'] as const;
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
/** Titik volume. Waktunya waktu media sumber, jadi tetap menempel pada bunyinya saat item digeser, dipotong, atau dibelah. */
export const VolumeKey = z.object({ t: z.number().min(0).describe('waktu MEDIA SUMBER (detik)'), v: num(0, 4).describe('pengali volume pada titik ini; di antara dua titik berubah lurus') });
export type VolumeKey = z.infer<typeof VolumeKey>;
/** Alat suara; semua 0 = suara asli. Dihitung shared/dsp.ts, sama di preview dan ekspor. */
export const AudioFx = z.object({
  lowCut: num(0, 1000).default(0).describe('Hz; bunyi di bawahnya dibuang, 0 = mati. 80 = gemuruh, 300 = telepon'),
  highCut: num(0, 20000).default(0).describe('Hz; bunyi di atasnya dibuang, 0 = mati'),
  bass: num(-15, 15).default(0).describe('dB'),
  mid: num(-15, 15).default(0).describe('dB'),
  treble: num(-15, 15).default(0).describe('dB'),
  gate: num(0, 1).default(0).describe('gerbang derau: senyapkan jeda di antara ucapan'),
  compress: num(0, 1).default(0).describe('ratakan keras-pelan'),
  deess: num(0, 1).default(0).describe('lembutkan desis huruf S'),
  drive: num(0, 1).default(0).describe('sedikit serak, seperti radio lama'),
  echo: num(0, 1).default(0).describe('gema berulang'),
  room: num(0, 1).default(0).describe('pantulan ruangan'),
  roomSize: num(0, 1).default(0.5).describe('0 = kamar kecil, 1 = aula besar'),
  pan: num(-1, 1).default(0).describe('- = kiri, + = kanan'),
  pitch: num(-12, 12).default(0).describe('setengah nada; + = lebih tinggi. Kecepatannya tidak berubah'),
});
export type AudioFx = z.infer<typeof AudioFx>;
/** Volume tiap jalur suara di dalam rekaman (OBS: mikrofon, game, ...). Kosong = hanya jalur pertama. */
const AudioMix = z.array(num(0, 3)).max(16).default([]);
/** Dipakai bersama oleh klip, video kecil, dan item audio. */
const soundFields = {
  volumeKeys: z.array(VolumeKey).max(500).default([]).describe('titik volume; dikalikan dengan volume'),
  audioFx: AudioFx.prefault({}).describe('alat suara: EQ, kompresor, gema, dan lainnya'),
  audioMix: AudioMix.describe('volume tiap jalur suara di dalam rekaman; kosong = hanya jalur pertama'),
};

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

export const Background = z.discriminatedUnion('type', [
  z.object({ type: z.literal('color'), color: Color }),
  z.object({ type: z.literal('gradient'), from: Color, to: Color, angle: num(0, 360).default(180) }),
  z.object({ type: z.literal('blur'), amount: num(0, 1).default(0.6) }).describe('klip itu sendiri, diperbesar dan diburamkan'),
  z.object({ type: z.literal('image'), mediaId: Id }),
]);
export type Background = z.infer<typeof Background>;

/** Orang atau benda di depan latarnya. Topengnya dihitung sekali (server/lib/matte.ts) dan disimpan sebagai video hitam-putih di folder media. */
export const MATTE_MODELS = ['orang', 'teliti'] as const;
export const Matte = z.object({
  file: z.string().regex(/^[a-z0-9]{8,40}$/).describe('nama topeng, dari hasil POST /api/media/:id/matte'),
  model: z.enum(MATTE_MODELS).default('orang'),
  from: z.number().min(0).describe('bagian rekaman yang sudah dipisahkan, detik pada media sumber; di luar ini gambarnya tampil utuh'),
  to: z.number().positive(),
  edge: num(-1, 1).default(0.15).describe('geser tepinya: + ke dalam (membuang sisa warna latar), - ke luar'),
});
export type Matte = z.infer<typeof Matte>;
export const ClipMatte = Matte.extend({ background: Background.nullable().default(null).describe('latar baru di belakang orangnya; null = latar aslinya tetap tampil (dipakai untuk teks di belakang orang)') });
export type ClipMatte = z.infer<typeof ClipMatte>;
/** Tempat rekaman pada proyek dari template. Selama `mediaId`-nya masih gambar pengganti (SLOT_MEDIA di shared/slot.ts), bagian ini kosong dan dilewati saat ekspor. */
export const Slot = z.object({
  hint: z.string().max(300).default('').describe('rekaman apa yang cocok di sini'),
  seconds: num(0.5, 600).default(5).describe('panjang yang disarankan'),
});
export type Slot = z.infer<typeof Slot>;

export const Clip = z.object({
  id: Id,
  mediaId: Id,
  name: z.string().max(200).default('').describe('nama scene'),
  note: z.string().max(2000).default('').describe('catatan skenario/scene, tidak ikut dirender'),
  slot: Slot.nullable().default(null).describe('terisi pada bagian yang berasal dari template; isi rekamannya dengan clip.replace'),
  in: z.number().min(0).describe('awal potongan pada media sumber'),
  out: z.number().positive().describe('akhir potongan pada media sumber'),
  speed: num(0.1, 16).default(1).describe('kecepatan tetap; diabaikan bila speedCurve terisi'),
  speedCurve: z.array(SpeedKey).max(50).default([]).describe('kosong = kecepatan tetap. Minimal 2 titik untuk ramp, mis. pelan di tengah aksi'),
  motionBlur: num(0, 1).default(0).describe('buram gerak alami untuk bagian yang dipercepat'),
  denoise: num(0, 1).default(0).describe('kurangi bintik pada rekaman gelap; hanya terlihat di hasil ekspor dan cek kualitas'),
  volume: num(0, 3).default(1).describe('volume suara asli klip'),
  audioEnhance: z.enum(AUDIO_ENHANCE).default('none').describe('voice = jernihkan suara orang, wind = kurangi angin & gemuruh'),
  ...soundFields,
  audioCut: num(-10, 10).default(0).describe('letak pergantian suara dari klip sebelumnya, detik terhadap pergantian gambarnya: - = suara klip ini terdengar lebih dulu (J-cut), + = suara klip sebelumnya diteruskan (L-cut)'),
  audioFrom: z.object({ mediaId: Id, offset: num(-36000, 36000).describe('detik di rekaman pengganti saat rekaman gambar berada di detik 0'), rate: num(0.99, 1.01).default(1).describe('beda laju jam kedua alat perekam'), keep: num(0, 3).default(0).describe('volume suara kamera yang tetap terdengar') }).nullable().default(null).describe('ambil suara dari rekaman lain yang sudah dicocokkan, mis. mikrofon jepit'),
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
  masks: z.array(Mask).max(MAX_MASK).default([]).describe('koreksi untuk sebagian gambar saja; bekerja sesudah color'),
  group: Id.nullable().default(null).describe('grup warna (project.groups); bekerja sesudah warna klip ini'),
  fx: Fx.prefault({}),
  matte: ClipMatte.nullable().default(null).describe('pisahkan orang dari latarnya (video biasa)'),
  transition: Transition.prefault({}).describe('transisi MASUK dari klip sebelumnya; kedua klip tumpang tindih selama durasi ini'),
  fit: z.enum(['cover', 'contain']).default('cover').describe('untuk media biasa: cover = penuhi layar, contain = tampil utuh dengan background'),
  scale: num(0.1, 1).default(1).describe('ukuran bingkai klip di layar; < 1 memperlihatkan background'),
  x: num(-1, 1).default(0).describe('geser bingkai, pecahan lebar layar'),
  y: num(-1, 1).default(0),
  radius: num(0, 0.5).default(0).describe('sudut membulat bingkai, pecahan sisi terpendek'),
  shadow: num(0, 1).default(0).describe('bayangan lembut di belakang bingkai; terlihat bila scale < 1'),
});
export type Clip = z.infer<typeof Clip>;

/** Nama font. Selain bawaan, bisa juga font milik pengguna atau yang terpasang di komputer; daftarnya di shared/fonts.ts dan GET /api/fonts. */
const Font = z.string().trim().min(1).max(100);
export const OVERLAY_ANIMS = ['none', 'fade', 'slide-up', 'slide-left', 'pop', 'zoom', 'slide-down', 'slide-right', 'fly-up', 'fly-down', 'fly-left', 'fly-right', 'drop', 'spin', 'flip', 'swing', 'blur', 'wipe', 'grow', 'draw'] as const;
export const OVERLAY_LOOPS = ['none', 'pulse', 'heartbeat', 'float', 'sway', 'shake', 'spin', 'blink'] as const;
export const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'add', 'soft'] as const;
export type Blend = (typeof BLENDS)[number];
/** Bentuk potongan untuk gambar dan video kecil. */
export const CUTOUTS = ['none', 'circle', 'heart', 'star', 'hexagon', 'diamond', 'blob', 'arch'] as const;
export type Cutout = (typeof CUTOUTS)[number];
/** Menempelkan overlay ke arah tertentu di dunia 360, jadi seolah berada di lokasi itu. */
export const Anchor = z.object({
  clipId: Id.describe('klip 360 tempat overlay menempel'),
  keys: z.array(z.object({ t: z.number().min(0).describe('waktu media sumber'), yaw: num(-3600, 3600), pitch: num(-90, 90) })).min(1).max(5000).describe('satu titik = diam di tempat; banyak titik = mengikuti objek'),
});
export type Anchor = z.infer<typeof Anchor>;

/** Titik gerak teks, gambar, atau video kecil. t = detik sejak overlay mulai tampil. */
export const OverlayKey = z.object({
  t: z.number().describe('detik sejak lapisan mulai; - = titik dari bagian yang sudah dipotong, masih membentuk lengkung geraknya'), x: num(-0.5, 1.5), y: num(-0.5, 1.5),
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
  animInTime: num(0.05, 10).default(0.45).describe('lama animasi masuk, detik'),
  animOutTime: num(0.05, 10).default(0.45).describe('lama animasi keluar, detik'),
  loop: z.enum(OVERLAY_LOOPS).default('none').describe('gerakan berulang selama tampil'),
  loopTime: num(0.1, 30).default(1.2).describe('detik untuk satu putaran gerakan berulang'),
  blend: z.enum(BLENDS).default('normal').describe('cara warnanya bercampur dengan gambar di bawahnya'),
  group: Id.nullable().default(null).describe('overlay dengan group yang sama dipindahkan, diperbesar, dan dihapus bersama (mis. satu template judul)'),
  groupName: z.string().max(80).default(''),
  keys: z.array(OverlayKey).max(200).default([]).describe('kosong = diam. Bila terisi, x, y, rotation, dan opacity diambil dari titik-titik ini'),
  anchor: Anchor.nullable().default(null).describe('null = posisi tetap di layar (x,y). Bila terisi, x,y menjadi geseran dari titik jangkar: 0.5 = tepat di titik'),
  lane: z.number().int().min(0).max(200).default(0).describe('lajur yang diinginkan di timeline, 0 = paling bawah. Urutan tumpukannya ditentukan urutan daftar; ubah dengan overlay.order'),
};
/** Animasi isi teks: tiap huruf, kata, atau baris bergerak bergiliran. Rumusnya di shared/letters.ts. */
export const TEXT_ANIMS = ['none', 'type', 'fade', 'rise', 'drop', 'pop', 'blur', 'slide', 'flip', 'spin', 'reveal'] as const;
export const TEXT_LOOPS = ['none', 'wave', 'shake', 'pulse', 'blink', 'sweep', 'karaoke'] as const;
export const Letters = z.object({
  in: z.enum(TEXT_ANIMS).default('none'),
  out: z.enum(TEXT_ANIMS).default('none'),
  loop: z.enum(TEXT_LOOPS).default('none').describe('sweep = kilau warna lewat berulang, karaoke = warna menyapu kata demi kata sepanjang tampil'),
  by: z.enum(['letter', 'word', 'line']).default('letter'),
  inTime: num(0.1, 20).default(0.8).describe('sampai seluruh teks muncul, detik'),
  outTime: num(0.1, 20).default(0.5),
  loopTime: num(0.2, 30).default(1.6),
  color: Color.default('#ffd60a').describe('warna sapuan (sweep, karaoke)'),
});
export type Letters = z.infer<typeof Letters>;
/** Overlay yang mengikuti jejak perjalanan: peta rute, profil ketinggian, dan teks berisi {kecepatan}, {tinggi}, {jarak}, ... (shared/route.ts). */
const RouteLink = z.object({
  id: Id.describe('id rute di project.routes'),
  by: z.enum(['clock', 'even']).default('clock').describe('clock = mengikuti jam rekaman klip di bawahnya; even = seluruh rute dilewati selama overlay ini tampil'),
}).nullable().default(null).describe('jejak perjalanan yang diikuti overlay ini');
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
  origin: z.enum(['center', 'left', 'right']).default('center').describe('x menunjuk tengah, tepi kiri, atau tepi kanan teks. left dan right membuat tepi itu tetap di tempatnya saat isi teks diganti'),
  maxWidth: num(0.1, 1).default(0.85).describe('lebar maksimum sebelum pindah baris, pecahan lebar layar'),
  boxColor: Color.nullable().default(null).describe('warna kotak latar teks, null = tanpa kotak'),
  boxOpacity: num(0, 1).default(0.6),
  outline: Color.nullable().default(null),
  shadow: z.boolean().default(true),
  gradient: z.object({ to: Color, angle: num(0, 360).default(180) }).nullable().default(null).describe('isi huruf bergradasi dari color ke to; 180 = atas ke bawah'),
  outlineWidth: num(0, 0.6).default(0.14).describe('tebal garis tepi, pecahan tinggi huruf'),
  shadowStyle: z.object({ color: Color.default('#000000'), opacity: num(0, 1).default(0.6), blur: num(0, 1).default(0.15), distance: num(0, 1).default(0.08), angle: num(0, 360).default(135).describe('arah jatuhnya: 0 = atas, 90 = kanan, 180 = bawah') }).nullable().default(null).describe('null = bayangan lembut bawaan; hanya berlaku bila shadow true. Jarak dan buram dalam pecahan tinggi huruf'),
  glow: z.object({ color: Color, size: num(0.02, 1.5).default(0.35), strength: num(0, 1).default(0.8) }).nullable().default(null).describe('cahaya di sekeliling huruf'),
  spacing: num(-0.2, 2).default(0).describe('jarak tambahan antarhuruf, pecahan tinggi huruf'),
  lineHeight: num(0.6, 3).default(1.22),
  uppercase: z.boolean().default(false),
  underline: z.boolean().default(false),
  boxRadius: num(0, 1).default(0.22).describe('sudut kotak, pecahan tinggi huruf'),
  boxPadX: num(0, 3).default(0.45),
  boxPadY: num(0, 3).default(0.25),
  boxLines: z.boolean().default(false).describe('kotak mengikuti tiap baris'),
  curve: num(-340, 340).default(0).describe('teks melengkung, derajat busur; + = tengahnya naik'),
  accent: z.object({ color: Color.nullable().default(null), box: Color.nullable().default(null), bold: z.boolean().default(true), font: Font.nullable().default(null) }).nullable().default(null).describe('gaya *kata yang diapit bintang*; null = tanda bintang ditampilkan apa adanya'),
  count: z.object({ from: z.number().min(-1e9).max(1e9).default(0), to: z.number().min(-1e9).max(1e9).default(100), time: num(0.1, 36000).default(2), decimals: z.number().int().min(0).max(4).default(0), ease: z.boolean().default(true).describe('false = laju tetap, mis. hitung mundur'), clock: z.boolean().default(false).describe('tampil sebagai menit:detik') }).nullable().default(null).describe('angka berjalan; {n} di dalam text diganti angkanya'),
  letters: Letters.prefault({}),
  route: RouteLink,
});
export const ImageOverlay = z.object({
  ...overlayBase,
  type: z.literal('image'),
  mediaId: Id,
  width: num(0.02, 2).default(0.3).describe('pecahan lebar layar'),
  radius: num(0, 0.5).default(0),
  grade: Grade.prefault({}),
  tone: ColorPlus.prefault({}).describe('warna lanjutan, isinya sama dengan color pada klip'),
  mask: z.enum(CUTOUTS).default('none'),
  flipX: z.boolean().default(false).describe('cermin kiri-kanan'),
  flipY: z.boolean().default(false).describe('cermin atas-bawah'),
  speed: num(0.1, 8).default(1).describe('gambar bergerak saja (GIF, WebP, APNG): kecepatan geraknya'),
  repeat: z.boolean().default(true).describe('gambar bergerak saja: ulangi terus; false = sekali lalu berhenti di gambar terakhir'),
});
/** Motif hias yang digambar dari rumus (shared/motif.ts). */
export const MOTIFS = ['kawung', 'parang', 'tumpal', 'tenun', 'songket', 'truntum', 'megamendung', 'poleng'] as const;
export type Motif = (typeof MOTIFS)[number];
export const SHAPES = ['rect', 'ellipse', 'line', 'arrow', 'spotlight', 'scribble', 'underline', 'bubble', 'star', 'triangle', 'polygon', 'heart', 'burst', 'ribbon', 'frame', 'progress', 'ring', 'thumb', 'bell', 'pin', 'check', 'cross', 'play', 'cursor',
  'doodle', 'alert', 'clock', 'tag', 'ticket', 'parking', 'toilet', 'wifi', 'camera', 'food', 'bed', 'phone', 'info', 'mosque', 'bag', 'mountain', 'wave', 'sun', 'leaf', 'qr', 'route', 'profile'] as const;
/** Bentuk: kotak, panah, sorotan, coretan, bingkai, ikon. Ukurannya pecahan SISI TERPENDEK layar, jadi bentuknya sama di video mendatar maupun tegak. */
export const ShapeOverlay = z.object({
  ...overlayBase,
  type: z.literal('shape'),
  shape: z.enum(SHAPES),
  width: num(0.005, 8).default(0.3).describe('pecahan sisi terpendek layar; untuk garis dan panah = panjangnya'),
  height: num(0.002, 8).default(0.3).describe('pecahan sisi terpendek layar; untuk panah = tinggi lengkungannya'),
  fill: Color.nullable().default('#f2b632'),
  fillTo: Color.nullable().default(null).describe('terisi = gradasi dari fill ke warna ini'),
  fillAngle: num(0, 360).default(180),
  fillOpacity: num(0, 1).default(1).describe('kepekatan isi; untuk spotlight = kegelapan sekelilingnya'),
  stroke: Color.nullable().default(null),
  strokeWidth: num(0, 0.3).default(0.01).describe('tebal garis, pecahan sisi terpendek layar'),
  dash: num(0, 10).default(0).describe('panjang putus-putus dalam kelipatan tebal garis; 0 = garis utuh'),
  brush: z.boolean().default(false).describe('tebal garis menipis di ujung seperti goresan tangan'),
  radius: num(0, 0.5).default(0).describe('sudut membulat, pecahan sisi terpendek bentuknya'),
  points: z.number().int().min(3).max(60).default(5).describe('jumlah sudut bintang, ledakan, atau segi banyak'),
  bend: num(-2, 2).default(0).describe('lengkungan garis dan panah, pecahan panjangnya'),
  heads: z.enum(['none', 'end', 'both']).default('end').describe('kepala panah'),
  tail: z.object({ x: num(-3, 3).default(-0.25), y: num(-3, 3).default(0.8) }).prefault({}).describe('ujung balon ucapan dari titik tengahnya, dalam pecahan lebar dan tinggi bentuk'),
  soft: num(0, 1).default(0).describe('tepi memudar (sorotan)'),
  shadow: z.boolean().default(false),
  motif: z.enum(MOTIFS).nullable().default(null).describe('motif Nusantara di dalam bentuk'),
  motifColor: Color.default('#ffffff'),
  motifOpacity: num(0, 1).default(1),
  code: z.string().max(1000).default('').describe('hanya untuk shape qr: isi kodenya, mis. https://... (shared/qr.ts). fill = warna kode, motifColor = warna dasarnya'),
  motifSize: num(0.01, 1).default(0.08).describe('besar satu motif, pecahan sisi terpendek layar'),
  route: RouteLink,
  of: z.enum(['project', 'overlay']).default('project').describe('bilah kemajuan mengikuti seluruh video, atau lama tampilnya sendiri'),
});
export type ShapeOverlay = z.infer<typeof ShapeOverlay>;
/** Layar hijau: warna latar menjadi tembus pandang. */
export const ChromaKey = z.object({ color: Color.default('#00d000'), similarity: num(0.01, 0.6).default(0.16).describe('makin besar makin banyak warna mirip yang hilang'), blend: num(0, 0.5).default(0.06).describe('kelembutan tepi'), spill: num(0, 1).default(0.8).describe('hapus pantulan warna latar di tepi objek') });
export type ChromaKey = z.infer<typeof ChromaKey>;
/** Terisi pada bagian rekaman yang direkam bersamaan (mis. webcam dan layar): memotong klipnya ikut memotong bagian ini. */
const Sync = Id.nullable().default(null).describe('media klip utama yang direkam bersamaan dengan ini dan mulai pada detik sumber yang sama; bila klip itu dipotong, ini ikut terpotong di tempat yang sama');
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
  audioEnhance: z.enum(AUDIO_ENHANCE).default('none'),
  ...soundFields,
  stabilization: z.enum(['lock', 'follow', 'off']).default('lock'),
  steady: Steady.prefault({}).describe('video biasa: haluskan goyangan kamera'),
  optics: Optics.prefault({}).describe('video biasa: luruskan lensa dan perspektif'),
  camera: z.array(CameraKeyframe).default([]).describe('media 360: arah pandang; video biasa: zoom dan geser'),
  grade: Grade.prefault({}),
  tone: ColorPlus.prefault({}).describe('warna lanjutan, isinya sama dengan color pada klip'),
  matte: Matte.nullable().default(null).describe('hilangkan latar tanpa layar hijau (video biasa); mengalahkan chroma'),
  chroma: ChromaKey.nullable().default(null).describe('hilangkan latar satu warna (layar hijau)'),
  sync: Sync,
  mask: z.enum(CUTOUTS).default('none').describe('bentuk potongan; tidak berlaku bersama layar hijau'),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
});
export type VideoOverlay = z.infer<typeof VideoOverlay>;
export const Overlay = z.discriminatedUnion('type', [TextOverlay, ImageOverlay, VideoOverlay, ShapeOverlay]);
export type TextOverlay = z.infer<typeof TextOverlay>;
export type ImageOverlay = z.infer<typeof ImageOverlay>;
export type Overlay = z.infer<typeof Overlay>;
/** Media yang dipakai overlay; teks dan bentuk tidak memakai media. */
export const mediaOf = (o: { type: string }): string | null => ('mediaId' in o ? (o.mediaId as string) : null);

export const AudioItem = z.object({
  id: Id,
  kind: z.enum(['music', 'voice', 'sfx', 'clip']).default('music').describe('clip = suara yang dipisahkan dari sebuah klip video'),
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
  sync: Sync,
  ...soundFields,
  speed: num(0.1, 16).default(1).describe('kecepatan putar tanpa mengubah nada; diabaikan bila speedCurve terisi'),
  speedCurve: z.array(SpeedKey).max(50).default([]).describe('waktu media sumber, sama dengan klip'),
  crossfade: z.boolean().default(false).describe('musik: bila bertumpuk dengan musik sebelumnya, keduanya bersilang halus selama bagian yang bertumpuk'),
  clipId: Id.nullable().default(null).describe('kind clip: klip asalnya. Selama terisi, suara ini ikut bergeser bersama klipnya'),
});
export type AudioItem = z.infer<typeof AudioItem>;

export const CAPTION_STYLES = ['klasik', 'kotak', 'tebal', 'sorot', 'minimal', 'membesar', 'warna', 'karaoke', 'muncul', 'neon', 'garis'] as const;
export const CAPTION_SHOW = ['main', 'second', 'both'] as const;
export const CaptionItem = z.object({
  id: Id, start: z.number().min(0), end: z.number().positive(), text: z.string().min(1).max(500),
  wordStarts: z.array(z.number().min(0)).max(200).optional().describe('waktu timeline mulai tiap kata (gaya "sorot"); diabaikan bila jumlahnya tidak sama dengan jumlah kata'),
  translation: z.string().max(500).optional().describe('kalimat yang sama dalam bahasa kedua (captions.second); waktunya ikut teks ini'),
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
  second: z.enum(['id', 'en']).nullable().default(null).describe('bahasa terjemahannya; null = belum diterjemahkan'),
  show: z.enum(CAPTION_SHOW).default('main').describe('yang tampil di video: main = tulisan aslinya, second = terjemahannya, both = keduanya, terjemahan lebih kecil di bawahnya'),
  items: z.array(CaptionItem).default([]).describe('waktu timeline, berurutan'),
});
export type Captions = z.infer<typeof Captions>;

export const Marker = z.object({ id: Id, t: z.number().min(0).describe('waktu timeline'), name: z.string().max(200).default(''), kind: z.enum(['chapter', 'note', 'beat']).default('note') });
export type Marker = z.infer<typeof Marker>;

/** Trek di timeline. overlay = teks, gambar, dan video kecil; video = klip utama, clip = suara video yang dipisahkan; sisanya sama dengan jenis audio. */
export const TRACKS = ['overlay', 'caption', 'video', 'clip', 'voice', 'sfx', 'music'] as const;
export type TrackId = (typeof TRACKS)[number];
export const Track = z.object({
  muted: z.boolean().default(false).describe('tidak terdengar'),
  solo: z.boolean().default(false).describe('hanya trek solo yang terdengar'),
  hidden: z.boolean().default(false).describe('gambarnya tidak tampil (trek overlay dan video; teks otomatis memakai captions.visible)'),
  locked: z.boolean().default(false).describe('isinya tidak bisa diubah sampai kuncinya dibuka'),
});
export type Track = z.infer<typeof Track>;
/** Satu titik jejak: [detik sejak awal, lintang, bujur, tinggi (m) atau null, km/jam, km sejak awal, meter menanjak sejak awal]. */
export const RoutePoint = z.tuple([z.number().min(0), num(-90, 90), num(-180, 180), z.number().nullable(), z.number().min(0), z.number().min(0), z.number().min(0)]);
export type RoutePoint = z.infer<typeof RoutePoint>;
/** Jejak perjalanan dari GPX, KML, atau GPS kamera, sudah dihitung dan dijarangkan (shared/gpx.ts). */
export const Route = z.object({
  id: Id,
  name: z.string().min(1).max(120),
  start: z.number().nullable().describe('detik unix titik pertama; null = jejaknya tidak mencatat waktu'),
  zone: num(-840, 840).default(0).describe('zona waktu tampilan jam, menit dari UTC'),
  offset: num(-1e8, 1e8).default(0).describe('detik yang ditambahkan ke jam rekaman supaya cocok dengan jam GPS'),
  points: z.array(RoutePoint).min(2).max(1200),
  places: z.array(z.object({ name: z.string().min(1).max(60), km: z.number().min(0).describe('letaknya di sepanjang rute') })).max(60).default([]),
});
export type Route = z.infer<typeof Route>;
/** Rentang kerja di timeline (titik masuk dan keluar). */
export const Range = z.object({ from: z.number().min(0), to: z.number().positive() });
export type Range = z.infer<typeof Range>;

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
  ducking: z.object({
    enabled: z.boolean(), amount: num(0, 1).describe('0 = tidak dikecilkan, 1 = hampir senyap'),
    mode: z.enum(['block', 'speech']).default('block').describe('block = sepanjang balok voice over, speech = hanya selama ada ucapan'),
    clips: z.boolean().default(false).describe('mode speech: ucapan di dalam klip video juga mengecilkan musik dan efek suara'),
    attack: num(0.02, 3).default(0.35).describe('detik untuk mengecil; selesai tepat saat ucapan mulai'),
    release: num(0.02, 5).default(0.35).describe('detik untuk kembali sesudah ucapan selesai'),
  }),
  captions: Captions.prefault({}),
  markers: z.array(Marker).max(5000).default([]),
  /** warna seluruh video, sesudah warna tiap klip */
  master: Master.prefault({}),
  groups: z.array(ClipGroup).max(20).default([]),
  routes: z.array(Route).max(10).default([]),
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
/** Kelompok gaya, menurut urutan tampilnya. */
export const LOOK_GROUPS = { dasar: 'Dasar', jalan: 'Perjalanan', alam: 'Alam', malam: 'Malam', kuliner: 'Kuliner', orang: 'Orang', film: 'Film' } as const;
export type LookGroup = keyof typeof LOOK_GROUPS;
export interface LookPreset { label: string; group: LookGroup; grade: Partial<Grade>; color?: ColorInput }
export const LOOKS: Record<string, LookPreset> = {
  asli: { label: 'Asli', group: 'dasar', grade: {} },
  cerah: { label: 'Cerah', group: 'dasar', grade: { exposure: 1.1, contrast: 1.04, saturation: 1.12, shadows: 0.25, highlights: -0.15 } },
  sinematik: { label: 'Sinematik', group: 'film', grade: { contrast: 1.12, saturation: 0.88, temperature: 0.12, tint: -0.06, shadows: -0.12, highlights: -0.25, fade: 0.12, vignette: 0.3 } },
  hangat: { label: 'Hangat', group: 'dasar', grade: { exposure: 1.03, saturation: 1.05, temperature: 0.38, shadows: 0.12, highlights: -0.1 } },
  dingin: { label: 'Dingin', group: 'dasar', grade: { contrast: 1.06, saturation: 0.95, temperature: -0.35, highlights: -0.1 } },
  tropis: { label: 'Tropis', group: 'jalan', grade: { exposure: 1.05, contrast: 1.08, saturation: 1.3, temperature: 0.1, shadows: 0.2, highlights: -0.3, sharpness: 0.2 } },
  film: { label: 'Film lama', group: 'film', grade: { contrast: 0.94, saturation: 0.75, temperature: 0.22, tint: 0.05, fade: 0.4, vignette: 0.35 } },
  hitamputih: { label: 'Hitam putih', group: 'dasar', grade: { contrast: 1.18, saturation: 0, shadows: -0.05, vignette: 0.2 } },
  tealorange: { label: 'Teal & Orange', group: 'film', grade: { contrast: 1.08, saturation: 1.05, highlights: -0.15 }, color: { wheels: { shadows: { hue: 190, amount: 0.42 }, mids: { hue: 25, amount: 0.12 }, highlights: { hue: 35, amount: 0.3 } }, hues: { hijau: { hue: -0.35, saturation: -0.35, light: 0 }, biru: { hue: -0.3, saturation: 0.1, light: 0 } } } },
  senja: { label: 'Senja', group: 'jalan', grade: { exposure: 1.02, saturation: 1.08, temperature: 0.2, highlights: -0.2 }, color: { wheels: { shadows: { hue: 285, amount: 0.22 }, highlights: { hue: 32, amount: 0.45 } }, curves: { all: [[0, 0.02], [0.3, 0.27], [0.7, 0.75], [1, 0.98]] } } },
  pastel: { label: 'Pastel', group: 'orang', grade: { exposure: 1.06, saturation: 0.82, contrast: 0.92 }, color: { wheels: { shadows: { hue: 220, amount: 0.12, level: 0.12 }, highlights: { hue: 340, amount: 0.12 } }, curves: { all: [[0, 0.08], [0.5, 0.56], [1, 0.97]] } } },
  neon: { label: 'Neon malam', group: 'malam', grade: { contrast: 1.15, saturation: 1.25, shadows: 0.1 }, color: { wheels: { shadows: { hue: 250, amount: 0.38 }, highlights: { hue: 320, amount: 0.2 } }, hues: { hijau: { hue: 0.5, saturation: 0, light: 0 } } } },
  malam: { label: 'Selamatkan gelap', group: 'malam', grade: { exposure: 1.35, contrast: 1.03, saturation: 1.08, shadows: 0.6, highlights: -0.3 } },
  // Gaya di bawah ini hanya memakai kurva, roda, dan warna per bagian yang bisa disetel lagi satu per satu.
  jernih: { label: 'Jernih', group: 'dasar', grade: { contrast: 1.06, saturation: 1.06, highlights: -0.2, shadows: 0.15, sharpness: 0.15 } },
  pantai: { label: 'Pantai', group: 'jalan', grade: { exposure: 1.05, saturation: 1.06, highlights: -0.25, shadows: 0.15 }, color: { hues: { toska: { hue: -0.1, saturation: 0.3, light: 0.1 }, biru: { hue: -0.15, saturation: 0.2, light: 0.05 } }, wheels: { highlights: { hue: 38, amount: 0.12 } } } },
  kota: { label: 'Kota', group: 'jalan', grade: { contrast: 1.1, saturation: 0.86, highlights: -0.2 }, color: { wheels: { shadows: { hue: 205, amount: 0.22 }, mids: { hue: 200, amount: 0.05 } }, hues: { jingga: { hue: 0, saturation: 0.2, light: 0 } } } },
  gurun: { label: 'Gurun', group: 'jalan', grade: { contrast: 1.06, temperature: 0.18, saturation: 0.95 }, color: { wheels: { mids: { hue: 34, amount: 0.14 }, shadows: { hue: 20, amount: 0.1 } }, hues: { biru: { hue: -0.25, saturation: -0.15, light: 0 }, hijau: { hue: -0.35, saturation: -0.2, light: 0 } } } },
  hutan: { label: 'Hutan', group: 'alam', grade: { contrast: 1.06, saturation: 1, highlights: -0.25, shadows: 0.12 }, color: { hues: { hijau: { hue: 0.12, saturation: 0.15, light: -0.12 }, kuning: { hue: 0.25, saturation: 0, light: -0.05 } }, wheels: { shadows: { hue: 160, amount: 0.12 } } } },
  sawah: { label: 'Sawah segar', group: 'alam', grade: { exposure: 1.05, saturation: 1.08, shadows: 0.15, highlights: -0.15 }, color: { hues: { hijau: { hue: -0.12, saturation: 0.25, light: 0.08 }, kuning: { hue: 0.1, saturation: 0.15, light: 0.05 } } } },
  langit: { label: 'Langit biru', group: 'alam', grade: { contrast: 1.04, highlights: -0.35, shadows: 0.1 }, color: { hues: { biru: { hue: 0, saturation: 0.35, light: -0.18 }, toska: { hue: 0.2, saturation: 0.2, light: -0.1 } } } },
  musimgugur: { label: 'Musim gugur', group: 'alam', grade: { contrast: 1.05, temperature: 0.1 }, color: { hues: { hijau: { hue: -0.8, saturation: -0.1, light: -0.05 }, kuning: { hue: -0.4, saturation: 0.15, light: 0 }, jingga: { hue: -0.05, saturation: 0.2, light: 0 } } } },
  kabut: { label: 'Kabut pagi', group: 'alam', grade: { contrast: 0.92, saturation: 0.8, temperature: -0.12, fade: 0.2 }, color: { wheels: { shadows: { hue: 210, amount: 0.15, level: 0.06 } } } },
  lampukota: { label: 'Lampu kota', group: 'malam', grade: { contrast: 1.1, saturation: 1.05, shadows: 0.15, highlights: -0.35 }, color: { wheels: { shadows: { hue: 215, amount: 0.3 }, highlights: { hue: 40, amount: 0.22 } } } },
  bulan: { label: 'Cahaya bulan', group: 'malam', grade: { exposure: 0.92, contrast: 1.05, saturation: 0.7, temperature: -0.3 }, color: { wheels: { shadows: { hue: 225, amount: 0.25 }, mids: { hue: 215, amount: 0.12 } } } },
  lezat: { label: 'Lezat', group: 'kuliner', grade: { exposure: 1.05, contrast: 1.06, saturation: 1.05, temperature: 0.14, shadows: 0.12, sharpness: 0.2 }, color: { hues: { merah: { hue: 0, saturation: 0.18, light: 0.03 }, jingga: { hue: 0, saturation: 0.2, light: 0.05 }, hijau: { hue: -0.1, saturation: 0.1, light: 0 }, biru: { hue: 0, saturation: -0.3, light: 0 } } } },
  kopi: { label: 'Kedai kopi', group: 'kuliner', grade: { contrast: 1.04, saturation: 0.85, temperature: 0.2, fade: 0.15 }, color: { wheels: { shadows: { hue: 25, amount: 0.2 }, highlights: { hue: 42, amount: 0.12 } }, hues: { hijau: { hue: -0.2, saturation: -0.35, light: -0.05 } } } },
  kulit: { label: 'Kulit sehat', group: 'orang', grade: { exposure: 1.05, contrast: 1.02, highlights: -0.2, shadows: 0.15 }, color: { hues: { jingga: { hue: 0.03, saturation: -0.06, light: 0.12 }, merah: { hue: 0.1, saturation: -0.1, light: 0.05 } }, wheels: { mids: { hue: 22, amount: 0.05 } } } },
  nikah: { label: 'Hari bahagia', group: 'orang', grade: { exposure: 1.08, contrast: 0.97, saturation: 0.92, temperature: 0.1, highlights: -0.25, shadows: 0.2, fade: 0.12 }, color: { hues: { hijau: { hue: -0.15, saturation: -0.3, light: 0.1 } }, wheels: { highlights: { hue: 35, amount: 0.1 } } } },
  filmhangat: { label: 'Film hangat', group: 'film', grade: { contrast: 1.03, saturation: 0.95, fade: 0.1 }, color: { curves: { all: [[0, 0.03], [0.25, 0.23], [0.6, 0.64], [1, 0.97]], b: [[0, 0.04], [0.5, 0.47], [1, 0.93]] }, wheels: { shadows: { hue: 170, amount: 0.08 }, highlights: { hue: 45, amount: 0.15 } } } },
  filmpekat: { label: 'Film pekat', group: 'film', grade: { contrast: 1.2, saturation: 0.55, highlights: -0.15 }, color: { wheels: { shadows: { hue: 200, amount: 0.1 } } } },
  noir: { label: 'Hitam putih pekat', group: 'film', grade: { exposure: 0.98, contrast: 1.35, saturation: 0, vignette: 0.35 }, color: { curves: { all: [[0, 0], [0.3, 0.22], [0.7, 0.76], [1, 1]] } } },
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
  /** rekaman log: diubah ke warna biasa sebelum semua koreksi lain */
  log?: LogKind;
  /** direkam memakai seluruh rentang angka (bukan rentang TV); hanya menentukan cara membaca log */
  wide?: boolean;
  /** jalur suara di dalam file, berurutan. Kosong pada media yang diimpor sebelum jalur kedua didukung */
  audioTracks?: { name: string; channels: number }[];
  /** voice over hasil TTS menyimpan naskahnya di sini */
  transcript?: string;
  /** terisi bila media ini dibuat dari media lain */
  derived?: Derived;
  /** file aslinya sedang tidak ada di tempatnya; dihitung server saat berjalan, tidak disimpan */
  missing?: boolean;
  /** nama folder di panel Media */
  folder?: string;
  favorite?: boolean;
  /** bagian terbaik yang ditandai sebelum ditaruh ke timeline, detik */
  mark?: { from: number; to: number };
  /** detik unix saat rekaman dimulai menurut jam kamera; banyak kamera menulis jam setempat seolah UTC */
  recordedAt?: number;
  /** milik aplikasi sendiri (gambar pengganti bagian kosong), jadi tidak ditampilkan di daftar media */
  hidden?: boolean;
  /** gambar bergerak (GIF, WebP, APNG): susunan gambarnya di lembar-lembar /api/media/:id/anim/:n */
  anim?: Anim;
  createdAt: string;
  status: 'processing' | 'ready' | 'error';
  progress: number;
  error?: string;
}

export interface Job {
  id: string;
  type: 'import' | 'export' | 'convert' | 'analyze' | 'install';
  title: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  /** 0..1 */
  progress: number;
  message: string;
  projectId?: string;
  mediaId?: string;
  output?: { file: string; path: string; url: string; size: number };
  /** semua file, bila satu ekspor menghasilkan beberapa (per bab, per klip) */
  outputs?: { file: string; path: string; url: string; size: number }[];
  /** jenis hasil ekspor (lihat OUTPUTS di shared/deliver.ts) */
  format?: string;
  /** pilihan ekspor yang diminta, untuk mengulang atau melanjutkannya */
  request?: unknown;
  /** hasil pekerjaan 'analyze' (pelacakan, teks otomatis, dsb.); bentuknya dijelaskan di docs/API.md */
  result?: unknown;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}
