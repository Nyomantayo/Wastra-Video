/**
 * Penyusun filtergraph FFmpeg untuk satu potongan output.
 * Setiap lapisan klip menghasilkan aliran yuv420p seukuran kanvas, fps tetap, mulai dari waktu 0.
 */
import { existsSync } from 'node:fs';
import { loadImage } from '@napi-rs/canvas';
import { toningOf, type Toning } from '../../shared/color.ts';
import { BLENDS, Clip, Grade, TRANSITIONS, type ChromaKey, type Fx, type ImageOverlay, type Matte, type Media, type Project } from '../../shared/project.ts';
import { matteRamp } from '../../shared/matte.ts';
import { cameraAt, projectionRadius, steadyAt, viewRotation } from '../../shared/camera.ts';
import { anchorAt, anchorPoint, censorBlock, censorsFor, clipBox, flatLook } from '../../shared/layers.ts';
import { maskBlock } from '../../shared/mask.ts';
import { liveOf } from '../../shared/route.ts';
import { clipDuration, frontAt, fronts, layoutClips, overlayState, projectDuration, sourceAt } from '../../shared/timeline.ts';
import { DEG, IDENTITY } from '../../shared/math.ts';
import { onFrames } from '../../shared/sound.ts';
import { seamAt } from './calibrate.ts';
import { imageTable, tonePlain, toneRow, toneTables, type ToneSetup } from './grading.ts';
import { findMedia } from './store.ts';
import { matteFile, mediaFile, motionOf, techOf } from './mediadata.ts';
import { NEUTRAL_SEAM, PARAM_FRAME_FLOATS, PARAM_W, writeParams, writeRow, type FrameParams, type StaticParams } from './params.ts';
import { animSheet, openSheet, pictureOf, tintedSheet } from './anim.ts';
import { animSprite, captionStrip, coverImage, gradientImage, imageSprite, maskImage, maskSprite, scriptFile, shadowImage, shapeSprite, textSprite, type Span, type Sprite, type Stream } from './raster.ts';
import { UserError } from './errors.ts';
import { gpu, openclArgs } from './gpu.ts';
import { PREMULTIPLY, rawPictures } from './ffmpeg.ts';

/** 29.97 -> 30000/1001, dst. */
export function rational(fps: number): [number, number] {
  for (const n of [24, 30, 60, 120]) if (Math.abs(fps - (n * 1000) / 1001) < 0.005) return [n * 1000, 1001];
  return Number.isInteger(fps) ? [fps, 1] : [Math.round(fps * 1000), 1000];
}
export const exactFps = (fps: number) => { const [n, d] = rational(fps); return n / d; };

export type OutputMode = 'flat' | '360';
export interface LayerOptions {
  mode: OutputMode;
  /** pakai proxy sebagai sumber (cepat, untuk cuplikan kecil) */
  draft?: boolean;
  /** arah depan klip 360 pada hasil 360 (lihat `fronts`); bawaan: arah pembuka kameranya */
  front?: number;
}

/** Lebar layar melayang untuk teks & gambar pada hasil 360, derajat. */
const PANO_SCREEN = 100;
/** Kerapatan proxy panorama 2880 piksel, piksel per radian. */
const PROXY_DENSITY = 2880 / (2 * Math.PI);
/** Sebagian filter bisa menghilangkan tanda warna; tanpa tanda ini gambar bisa jadi pudar saat diubah ke JPG. */
const TAGS = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
type TransitionType = Clip['transition']['type'];
const anyFx = (f: Fx, pano: boolean) => f.blur + f.glow + f.split + f.grain + f.glitch + (pano ? 0 : f.shake) > 0;
/** Transisi yang dihitung kernel sendiri; sisanya memakai xfade FFmpeg. Di permukaan bola, lingkaran dan zoom juga perlu kernel supaya tidak gepeng. */
const ownTransition = (type: TransitionType, pano: boolean) => TRANSITIONS.indexOf(type) >= TRANSITIONS.indexOf('blur') || (pano && (type === 'circleopen' || type === 'zoomin'));
const XFADE: Partial<Record<TransitionType, string>> = { dissolve: 'fade' };
/** Warna hex -> YUV BT.709 rentang terbatas, 0..1. */
function yuv(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number], y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [(16 + 219 * y) / 255, (128 + (224 * (b - y)) / 1.8556) / 255, (128 + (224 * (r - y)) / 1.5748) / 255];
}
/**
 * Waktu output (mikrodetik, belum dibulatkan) untuk frame sumber ke-n setelah f0. Kurva kecepatan didekati garis patah;
 * filter setpts dan perhitungan rotasi memakai angka yang sama persis, jadi gambar dan stabilisasi tidak pernah selisih.
 */
export function retime(clip: Clip, srcFps: number, f0: number, seconds: number): { expr: string; at: (n: number) => number } {
  const keys = clip.speedCurve;
  if (!keys.length) { const c = Number((1e6 / (srcFps * clip.speed)).toFixed(6)); return { expr: `N*${c}`, at: (n) => n * c }; }
  const last = Math.ceil(sourceAt({ ...clip, in: f0 / srcFps }, seconds) * srcFps) - f0 + 2;
  const marks = new Set([0, last]), inner = keys.map((k) => k.t * srcFps - f0).filter((n) => n > 0 && n < last), edges = [0, ...inner, last];
  const steps = Math.max(2, Math.min(24, Math.floor(240 / edges.length)));
  for (let i = 1; i < edges.length; i++) for (let k = 1; k <= steps; k++) marks.add(Math.min(last, Math.round(edges[i - 1]! + ((edges[i]! - edges[i - 1]!) * k) / steps)));
  const n = [...marks].sort((a, b) => a - b), at = n.map((x) => clipDuration({ ...clip, in: f0 / srcFps, out: (f0 + x) / srcFps }) * 1e6);
  const bends: { n: number; d: number }[] = [];
  let slope = 0;
  for (let i = 0; i < n.length - 1; i++) {
    const next = (at[i + 1]! - at[i]!) / (n[i + 1]! - n[i]!), d = Number((next - slope).toFixed(4));
    if (Math.abs(d) > 1e-3) { bends.push({ n: n[i]!, d }); slope += d; }
  }
  return {
    expr: bends.map((b) => (b.n ? `max(0,N-${b.n})*${b.d}` : `N*${b.d}`)).join('+').replace(/\+-/g, '+-'),
    at: (x) => bends.reduce((s, b) => s + (b.n ? Math.max(0, x - b.n) : x) * b.d, 0),
  };
}
/** Frame sumber yang mulai paling lambat sekian mikrodetik setelah frame hasil dianggap sudah tampil; menutup selisih pembulatan angka. */
const EDGE = 200;
/** Frame hasil pertama yang memperlihatkan gambar berwaktu `us`, seperti filter `fps=...:round=up`: gambar tampil sejak waktunya tiba, tidak lebih awal. */
export const shownFrom = (us: number, fps: number) => Math.ceil((Math.trunc(us) * fps) / 1e6 - 1e-8);

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
interface LayerState { alpha: number; x: number; y: number; width: number; height: number; radius: number; border: number; color: [number, number, number]; soft?: number; turn?: number; yaw?: number; pitch?: number; blur?: number; from?: number; to?: number; flip?: [boolean, boolean]; blend?: number; out?: number }
/** Satu lapisan kernel dari sebuah overlay; sorotan dan video berbentuk memakai dua lapisan. */
interface Part { kernel: string; inputs: string[]; x: number; y: number; width: number; height: number; radius?: number; border?: number; soft?: number; color?: [number, number, number]; flip?: [boolean, boolean]; out?: number }
type Row = (out: Float32Array, frame: number, row: number, rows: number, j: number) => void;
/** Warna sesudah grade (tabel, area, warna seluruh video), dikerjakan kernel tone_* dalam angka pecahan. */
interface Tone { toning: Toning; setup: ToneSetup; /** grade klip yang dikerjakan di langkah ini */ late: Grade | null }
export type Colored = Pick<Project, 'canvas'> & Partial<Pick<Project, 'master' | 'groups'>>;
const NEUTRAL = Grade.parse({}), GRADED = Object.keys(NEUTRAL).filter((k) => k !== 'sharpness') as (keyof Grade)[];
const touched = (g: Grade) => GRADED.some((k) => g[k] !== NEUTRAL[k]);

export class Graph {
  readonly inputs: string[][] = [];
  readonly filters: string[] = [];
  /** gambar yang berubah tiap bingkai, dibaca FFmpeg dari pipe:3 dan seterusnya */
  readonly pipes: Iterable<Uint8Array>[] = [];
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly count: number;
  private rows: Row[] = [];
  private labels = 0;
  private hw: boolean;
  /** hasil 10-bit: semua gambar perantara ikut 10-bit */
  readonly deep: boolean;

  private constructor(width: number, height: number, fps: number, count: number, hw: boolean, deep = false) {
    this.width = width; this.height = height; this.fps = exactFps(fps); this.count = count; this.hw = hw; this.deep = deep;
  }
  static async create(width: number, height: number, fps: number, count: number, deep = false): Promise<Graph> {
    const g = await gpu();
    if (!g.opencl) throw new UserError('Kartu grafis di komputer ini belum bisa dipakai untuk mengolah gambar (OpenCL tidak ditemukan). Buka halaman depan lalu klik “Komputer & fitur” untuk melihat cara mengatasinya.', 503);
    return new Graph(width, height, fps, count, g.cuda, deep);
  }
  label(p = 'v') { return `${p}${this.labels++}`; }
  input(...args: string[]) { this.inputs.push(args); return this.inputs.length - 1; }
  add(f: string) { this.filters.push(f); }
  /** format gambar di CPU dan di GPU */
  private get flat() { return this.deep ? 'yuv420p10le' : 'yuv420p'; }
  private get semi() { return this.deep ? 'p010le' : 'nv12'; }
  private get rgba() { return this.deep ? 'rgba64le' : 'rgba'; }
  private get bits() { return this.deep ? 10 : 8; }
  private get rate() { const [n, d] = rational(this.fps); return `${n}/${d}`; }

  /** Gambar diam sepanjang `count` frame. */
  private still(file: string, filter = 'null', count = this.count): string {
    const i = this.input('-i', file), o = this.label('img');
    this.add(`[${i}:v]${filter},loop=loop=-1:size=1,setpts=N/(${this.rate})/TB,fps=${this.rate},trim=end_frame=${count}[${o}]`);
    return o;
  }

  /**
   * Gambar satu klip seukuran bw x bh tanpa latar, sebagai aliran nv12 di GPU.
   * `first` = nomor frame output pertama sejak awal klip, boleh pecahan (-1 ke bawah = klip belum mulai, frame pertamanya ditahan).
   */
  private picture(clip: Clip, media: Media, bw: number, bh: number, first: number, crop: [number, number], o: { pano: boolean; draft: boolean; shifts: number[]; under?: string; front?: number; /** langsung sampai warna akhir; hasilnya untuk unpack() */ tone?: Tone; /** masih akan diolah lagi: simpan 16-bit */ more?: boolean; /** diisi pandangan tiap gambar */ views?: ((j: number) => FrameParams)[]; /** baca topengnya, bukan gambarnya */ matte?: Matte }): string[] {
    const tech = o.matte ? { ...techOf(media), deinterlace: undefined, shape: undefined, colorFix: undefined, fullRange: false, depth: 8 } : techOf(media), motion = motionOf(media), { pano, draft } = o, still = media.kind === 'image';
    const srcFps = still ? this.fps : exactFps(media.fps), dual = media.kind === 'insv' && !draft, n = o.shifts.length, format = still || ((tech.depth ?? 8) > 8 && !draft) ? 'p010le' : 'nv12';
    const lead = first <= -1 ? -first : 0, begin = lead ? 0 : first;

    // ---- pemetaan frame output -> frame sumber ----
    const src0 = sourceAt(clip, begin / this.fps), f0 = still ? 0 : Math.min(media.frames - 1, Math.max(0, Math.floor(src0 * srcFps + 1e-6))), s0 = f0 / srcFps;
    const time = retime(clip, srcFps, f0, (this.count - lead) / this.fps + 1);

    /** detik timeline sejak frame f0 mulai tampil; tanpa ini klip yang mulai di tengah sebuah frame sumber terlambat sampai satu frame */
    const past = still ? 0 : src0 >= s0 ? clipDuration({ ...clip, in: s0, out: src0 }) : -clipDuration({ ...clip, in: src0, out: s0 });
    /** mikrodetik yang ditambahkan ke waktu output: jeda sebelum mulai dikurangi bagian frame pertama yang sudah lewat dan geseran buram gerak */
    const offset = (k: number) => Math.round((lead / this.fps - past - o.shifts[k]!) * 1e6) - EDGE;

    // ---- input ----
    // Batasi pembacaan: tanpa ini FFmpeg bisa mendekode sisa rekaman 8K yang tidak dipakai.
    const need = still ? 0 : sourceAt(clip, (begin + this.count - lead) / this.fps + Math.max(...o.shifts)) - f0 / srcFps + 0.5;
    // Jarak antarframe rekaman HP dan layar tidak tetap, jadi filter fps menatanya dulu ke laju media: frame ke-n selalu detik n/srcFps.
    // Pembacaan dimulai dari keyframe sebelumnya (noaccurate_seek) supaya frame yang sedang tampil pada titik mulai ikut terbaca.
    // Dua lensa .insv berlaju tetap dan harus cocok dengan data gerakan, jadi framenya dihitung langsung.
    // Topeng hanya mencakup bagian yang sudah diproses; di luarnya gambar tampil utuh.
    const whole = o.matte ? `tpad=start=${Math.max(0, Math.round(o.matte.from * srcFps) - f0)}:stop=-1:start_mode=add:stop_mode=add:color=white,` : '';
    const count = media.kind === 'insv', steady = count ? '' : `${tech.deinterlace ? `${tech.deinterlace},` : ''}fps=${rational(srcFps).join('/')}:round=near:start_time=0,${whole}trim=end_frame=${Math.ceil(Math.max(0.5, need) * srcFps)},${tech.shape ? `${tech.shape},` : ''}`;
    const skip = o.matte ? f0 - Math.round(o.matte.from * srcFps) : f0, seek = skip <= 0 ? [] : count ? ['-ss', ((f0 - 0.5) / srcFps).toFixed(6)] : ['-noaccurate_seek', '-ss', (skip / srcFps).toFixed(6)];
    const source = o.matte ? matteFile(media.id, o.matte.file) : draft ? mediaFile(media.id, 'proxy.mp4') : pictureOf(media);
    const streams: string[][] = o.shifts.map(() => []);
    if (still) {
      const big = Math.max(media.width, media.height), near = Math.min(1, ...clip.camera.map((c) => c.fov / 100)), k = Math.min(1, pano || media.is360 ? 1 : (2 * Math.max(bw / crop[0], bh / crop[1])) / near / big, 8192 / big);
      // Bagian tembus pandang (logo PNG) diisi warna latar; tanpa ini tepinya bergerigi karena nv12 tidak punya alpha.
      const [a, b, c] = [this.label('alf'), this.label('alf'), this.label('alf')], solid = `format=rgba,split[${a}][${b}];[${a}]drawbox=c=${(o.under ?? '#000000').replace('#', '0x')}@1:t=fill:replace=1[${c}];[${c}][${b}]overlay=format=rgb,`;
      const l = this.still(source, `${media.is360 ? '' : solid}scale=${even(media.width * k)}:${even(media.height * k)}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=${format}`);
      this.fan(l, n).forEach((x, i) => streams[i]!.push(x));
    } else {
      // `-t` dihitung dari frame pertama yang terbaca, jadi setelah noaccurate_seek batasnya dipasang di filter.
      const i = this.input(...(this.hw ? ['-hwaccel', 'cuda'] : []), ...seek, ...(count ? ['-t', Math.max(0.5, need).toFixed(3)] : []), '-an', '-i', source);
      for (const v of dual ? [0, 1] : [0]) {
        const l = this.label('src');
        this.add(`[${i}:v:${v}]${steady}${tech.colorFix && !draft ? `${tech.colorFix},` : ''}format=${format},settb=1/1000000[${l}]`);
        this.fan(l, n).forEach((x, k) => {
          const t = this.label('tim');
          // start_time=0 menahan frame pertama bila videonya baru mulai di tengah potongan.
          this.add(`[${x}]setpts='${time.expr}+${offset(k)}',fps=${this.rate}:round=up:start_time=0[${t}]`);
          streams[k]!.push(t);
        });
      }
    }

    // ---- parameter per frame ----
    const st: StaticParams = {
      fullRange: draft ? false : tech.fullRange, seamWidth: 2.5, seam: tech.seam ?? NEUTRAL_SEAM,
      lensA: tech.lensA, lensB: tech.lensB, grade: clip.grade, dither: o.more || (!this.deep && !touched(clip.grade)) ? 0 : this.bits,
    };
    const density = draft ? PROXY_DENSITY : media.kind === 'insv' ? tech.density : media.width / (2 * Math.PI), long = Math.max(bw, bh);
    const front = o.front ?? cameraAt(clip.camera, clip.in).yaw;
    return streams.map((sources, k) => {
      const shift = o.shifts[k]!;
      let cursor = 0;
      const sourceFrame = (j: number) => {
        while (shownFrom(time.at(cursor + 1) + offset(k), this.fps) <= j) cursor++;
        return Math.min(media.frames - 1, f0 + cursor);
      };
      const view = (jj: number): FrameParams => {
        const j = Math.max(0, jj - lead), idx = still ? 0 : sourceFrame(jj), tSrc = idx / srcFps, tCam = sourceAt(clip, (begin + j) / this.fps + shift);
        let f: FrameParams;
        const flat = media.is360 ? undefined : flatLook(clip, crop, media, tCam, tSrc), near = flat ? flat.w * (flat.warp?.zoom ?? 1) : 1;
        if (flat) f = { mode: 'flat', supersample: Math.max(1, Math.min(4, Math.ceil(((media.width * near) / bw) * 0.8))), flat, rHalf: 1, lens: 0, rot: IDENTITY, censors: censorBlock(clip.censors, tCam, null, media.height / media.width), masks: maskBlock(clip.masks, tCam, null, media.height / media.width) };
        else {
          const cam = pano ? { ...cameraAt([], 0), yaw: frontAt(clip, front, tCam) } : cameraAt(clip.camera, tCam), rHalf = projectionRadius(cam.fov, cam.lens);
          const ratio = pano ? density / (bw / (2 * Math.PI)) : (density * rHalf) / (long / 2);
          f = {
            mode: pano ? 'equirect' : 'view', supersample: Math.max(1, Math.min(4, Math.round(ratio))), rHalf, lens: cam.lens,
            rot: viewRotation(cam, clip.stabilization, motion, tSrc, srcFps), steady: steadyAt(clip.stabilization, clip.stepDamping, motion, tSrc, srcFps),
            seamTable: dual && tech.seam ? seamAt(tech.seam, tSrc) : undefined,
            censors: clip.censors.length ? censorBlock(clip.censors, tCam, viewRotation(cam, 'off', null, 0, 1)) : undefined,
            masks: clip.masks.length ? maskBlock(clip.masks, tCam, viewRotation(cam, 'off', null, 0, 1)) : undefined,
          };
        }
        return f;
      };
      o.views?.push(view);
      this.rows.push((out, frame, row, rows, jj) => writeParams(out, frame, row, rows, st, view(jj)));
      const par = `par${this.rows.length - 1}`;
      if (o.tone) return this.tone(sources.flatMap((x) => this.planes(x, format !== 'nv12')), dual ? 'tone_dual' : 'tone_single', par, o.tone, view, bw, bh);
      const kind = this.kind(o.more ? 'p016le' : this.semi), ups = sources.map((x) => this.up(x)), out = this.label('pic');
      this.add(`${[kind, ...ups, par].map((l) => `[${l}]`).join('')}program_opencl=source=server/kernel/reframe.cl:kernel=${dual ? 'reframe_dual' : 'reframe_single'}:inputs=${ups.length + 2}:size=${bw}x${bh}[${out}]`);
      return out;
    });
  }

  // ---------- warna (kernel tone_* di reframe.cl, lihat grading.ts) ----------
  /**
   * Gambar kosong yang hanya menentukan format hasil kernel: FFmpeg menyamakannya dengan masukan pertama.
   * Jumlah framenya harus sama dengan hasilnya, karena keluaran berhenti saat masukan pertama habis.
   */
  private kind(format: string): string {
    const o = this.label('jns');
    this.add(`color=c=black:s=2x2:r=${this.rate},trim=end_frame=${this.count},format=${format},${TAGS},hwupload[${o}]`);
    return o;
  }
  /** Y, U, dan V sebagai tiga gambar abu-abu di GPU, supaya satu kernel bisa membaca ketiganya sekaligus. */
  private planes(l: string, deep: boolean): string[] {
    const out = ['y', 'u', 'v'].map((p) => this.label(p));
    this.add(`[${l}]format=${deep ? 'yuv420p16le' : 'yuv420p'},extractplanes=y+u+v${out.map((x) => `[${x}]`).join('')}`);
    return out.map((x) => this.up(x));
  }
  /** Langkah warna; hasilnya masih berupa satu gambar abu-abu setinggi 1,5 kali (lihat unpack). */
  private tone(inputs: string[], kernel: string, par: string | null, t: Tone, view: (j: number) => FrameParams, w: number, h: number): string {
    const { setup } = t, lut = this.label('tab'), out = this.label('wrn'), i = this.input('-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-video_size', `${setup.width}x${setup.height}`, '-framerate', this.rate, '-i', setup.file);
    this.add(`[${i}:v]hwupload[${lut}]`);
    this.rows.push((buf, frame, row, rows, j) => writeRow(buf, frame, row, rows, toneRow(view(j), setup, t.toning, t.late, this.bits)));
    const all = [this.kind(this.deep ? 'gray16le' : 'gray'), ...inputs, ...(par ? [par] : []), `par${this.rows.length - 1}`, lut];
    this.add(`${all.map((l) => `[${l}]`).join('')}program_opencl=source=server/kernel/reframe.cl:kernel=${kernel}:inputs=${all.length}:size=${w}x${h * 1.5}[${out}]`);
    return out;
  }
  /** Hasil langkah warna ke gambar yuv biasa di CPU: Y di atas, U kiri bawah, V kanan bawah. */
  private unpack(l: string, w: number, h: number): string {
    const [a, b, c, y, u, v] = ['a', 'b', 'c', 'y', 'u', 'v'].map((p) => this.label(p)), o = this.label('cpu');
    this.add(`[${l}]hwdownload,format=${this.deep ? 'gray16le' : 'gray'},split=3[${a}][${b}][${c}];[${a}]crop=${w}:${h}:0:0[${y}];[${b}]crop=${w / 2}:${h / 2}:0:${h}[${u}];[${c}]crop=${w / 2}:${h / 2}:${w / 2}:${h}[${v}]`);
    this.add(`[${y}][${u}][${v}]mergeplanes=map0s=0:map0p=0:map1s=1:map1p=0:map2s=2:map2p=0:format=${this.deep ? 'yuv420p16le,format=yuv420p10le' : 'yuv420p'},${TAGS},setsar=1[${o}]`);
    return o;
  }
  /**
   * Gambar klip sampai warna akhirnya, di CPU. Tanpa efek dan buram gerak semuanya selesai dalam satu kernel;
   * selain itu gambar perantaranya 16-bit, jadi tidak ada pembulatan 8-bit di tengah jalan.
   */
  private colored(clip: Clip, media: Media, bw: number, bh: number, first: number, crop: [number, number], toning: Toning, o: { pano: boolean; draft: boolean; shifts: number[]; under?: string; front?: number }): string {
    const plain = tonePlain(toning), fx = anyFx(clip.fx, o.pano), n = o.shifts.length, one = n === 1 && !fx, views: ((j: number) => FrameParams)[] = [];
    const tone: Tone | undefined = plain ? undefined : { toning, setup: toneTables(toning), late: one || toning.log ? clip.grade : null };
    if (tone && one) return this.unpack(this.picture(clip, media, bw, bh, first, crop, { ...o, tone })[0]!, bw, bh);
    const layers = this.picture(tone?.late ? { ...clip, grade: NEUTRAL } : clip, media, bw, bh, first, crop, { ...o, more: !!tone || (this.deep && (n > 1 || fx)), views });
    let frame = layers[0]!;
    if (n > 1) {
      frame = this.label('avg');
      this.add(`${layers.map((l) => `[${l}]`).join('')}program_opencl=source=server/kernel/compose.cl:kernel=mean${n}:inputs=${n}:size=${bw}x${bh}[${frame}]`);
    }
    if (fx) frame = this.effects(frame, clip.fx, bw, bh, first, o.pano);
    if (!tone) return this.down(frame);
    const cpu = this.label('dlm');
    this.add(`[${frame}]hwdownload,format=p016le[${cpu}]`);
    return this.unpack(this.tone(this.planes(cpu, true), 'tone_frame', null, tone, views[0]!, bw, bh), bw, bh);
  }
  /**
   * Kepekatan orang di gambar yang sama (abu-abu rentang penuh, di CPU), lewat zoom, geser, dan penghalus goyangan yang persis sama.
   * null bila potongan ini seluruhnya di luar bagian yang sudah dipisahkan.
   */
  private cutout(clip: Clip, media: Media, matte: Matte, bw: number, bh: number, first: number, crop: [number, number], shifts: number[]): string | null {
    const from = sourceAt(clip, Math.max(0, first) / this.fps), to = sourceAt(clip, (first + this.count) / this.fps), step = 1 / exactFps(media.fps);
    if (media.is360 || from > matte.to - step || to < matte.from) return null;
    if (!existsSync(matteFile(media.id, matte.file))) throw new UserError(`Topeng penghapus latar untuk "${media.name}" tidak ada lagi. Pilih klipnya, lalu tekan "Proses ulang" di bagian Hapus latar.`, 409);
    const { lo, hi } = matteRamp(matte.edge), parts = this.picture({ ...clip, grade: NEUTRAL, censors: [] }, media, bw, bh, first, crop, { pano: false, draft: false, shifts, matte }), o = this.label('alfa');
    let frame = parts[0]!;
    if (parts.length > 1) { frame = this.label('avg'); this.add(`${parts.map((l) => `[${l}]`).join('')}program_opencl=source=server/kernel/compose.cl:kernel=mean${parts.length}:inputs=${parts.length}:size=${bw}x${bh}[${frame}]`); }
    const [zero, span, top] = this.deep ? [64, 876, 1023] : [16, 219, 255];
    this.add(`[${frame}]hwdownload,format=${this.semi},format=${this.flat},extractplanes=y,lut=c0='clip(((val-${zero})/${span}-${lo.toFixed(4)})/${(hi - lo).toFixed(4)},0,1)*${top}'[${o}]`);
    return o;
  }
  /** Pasang kepekatan pada gambar. alphamerge hanya mengenal 8-bit; menyusun planenya sendiri memberi hasil yang sama untuk 10-bit. */
  private masked(l: string, mask: string): string {
    const o = this.label('rnd');
    this.add(`[${l}][${mask}]${this.deep ? 'mergeplanes=map0s=0:map0p=0:map1s=0:map1p=1:map2s=0:map2p=2:map3s=1:map3p=0:format=yuva420p10le' : 'alphamerge'}[${o}]`);
    return o;
  }
  private fan(l: string, n: number): string[] {
    if (n === 1) return [l];
    const out = Array.from({ length: n }, () => this.label('fan'));
    this.add(`[${l}]split=${n}${out.map((x) => `[${x}]`).join('')}`);
    return out;
  }
  /**
   * Naikkan gambar ke GPU. Semua gambar yuv wajib bertanda rentang yang sama: FFmpeg menyamakan tanda semua masukan satu kernel
   * dengan mengubah pikselnya diam-diam, jadi rekaman rentang penuh (kamera 360) akan memudar begitu ada teks di atasnya.
   * Rentang asli rekaman tetap diurus kernel reframe lewat parameter `fullRange`.
   */
  private up(l: string, rgb = false) { const u = this.label('up'); this.add(`[${l}]${rgb ? '' : `${TAGS},`}hwupload[${u}]`); return u; }
  private down(l: string) {
    const o = this.label('cpu');
    this.add(`[${l}]hwdownload,format=${this.semi},format=${this.flat},${TAGS},setsar=1[${o}]`);
    return o;
  }

  /** Lapisan satu klip lengkap dengan latar, mulai dari frame ke-`first` sejak awal klip. */
  async clip(project: Colored, clip: Clip, media: Media, first: number, opt: LayerOptions): Promise<string> {
    const W = this.width, H = this.height, pano = opt.mode === '360' && media.is360, draft = !!opt.draft && media.kind === 'insv';
    // Video atau foto biasa di hasil 360 menjadi layar datar yang melayang di depan penonton, bukan ditarik mengelilingi bola.
    if (opt.mode === '360' && !media.is360) return this.screen(project, clip, media, first, opt);
    const box = clipBox(clip, media, W, H), bw = pano ? W : even(box.width), bh = pano ? H : even(box.height);
    const full = bw >= W && bh >= H && clip.radius === 0 && clip.x === 0 && clip.y === 0;

    // Buram gerak: rata-rata beberapa saat di dalam selang satu frame.
    const span = clip.motionBlur / this.fps, moving = Math.max(clip.speed, ...clip.speedCurve.map((k) => k.speed)) * clip.motionBlur;
    const subs = opt.draft || clip.motionBlur <= 0 || media.kind === 'image' ? 1 : Math.max(3, Math.min(bw > 4096 ? 4 : 8, Math.ceil(moving * 1.5))); // hasil 5.7K/8K dibatasi supaya memori GPU cukup
    const shifts = Array.from({ length: subs }, (_, k) => (span * k) / subs), toning = toningOf(project, clip, media), sharp = Math.min(1, clip.grade.sharpness + toning.sharp);
    let cur = this.colored(clip, media, bw, bh, first, box.crop, toning, { pano, draft, front: opt.front, shifts, under: project.canvas.background.type === 'color' ? project.canvas.background.color : undefined });
    const finish = [
      clip.denoise > 0 && `hqdn3d=${(5 * clip.denoise).toFixed(2)}:${(4 * clip.denoise).toFixed(2)}:${(7 * clip.denoise).toFixed(2)}:${(6 * clip.denoise).toFixed(2)}`,
      sharp > 0 && `unsharp=${bh > 1500 ? '7:7' : '5:5'}:${(1.4 * sharp).toFixed(3)}:3:3:0`,
    ].filter(Boolean);
    if (finish.length) {
      const o = this.label('fin');
      this.add(`[${cur}]${[...finish, TAGS].join(',')}[${o}]`);
      cur = o;
    }
    const fresh = pano ? null : clip.matte?.background, alpha = fresh ? this.cutout(clip, media, clip.matte!, bw, bh, first, box.crop, shifts) : null;
    if ((full && !alpha) || pano) return cur;

    // ---- background ----
    const bg = (alpha && fresh) || project.canvas.background;
    let back = this.label('bg');
    if (bg.type === 'blur') {
      const [a, b] = this.fan(cur, 2) as [string, string], sw = even(W / 8), sh = even(H / 8);
      cur = a;
      this.add(`[${b}]scale=${sw}:${sh}:force_original_aspect_ratio=increase:flags=area,crop=${sw}:${sh},gblur=sigma=${(1 + bg.amount * Math.min(sw, sh) * 0.09).toFixed(2)}:steps=2,scale=${W}:${H}:flags=bicubic,lutyuv=y='(val-${this.deep ? 64 : 16})*0.8+${this.deep ? 64 : 16}'[${back}]`);
    } else back = await this.backdrop(bg);
    const left = Math.round(W * (0.5 + clip.x) - bw / 2), top = Math.round(H * (0.5 + clip.y) - bh / 2);
    // Bayangan kotak hanya masuk akal selama kotaknya terlihat, bukan di sekeliling orang yang latarnya sudah hilang.
    if (clip.shadow > 0 && !alpha) {
      const dark = this.still(await shadowImage(W, H, { x: left, y: top, width: bw, height: bh, corner: clip.radius * Math.min(bw, bh) }, clip.shadow), `scale=${W}:${H}:flags=bilinear,format=yuva420p`), l = this.label('byg');
      this.add(`[${back}][${dark}]overlay=shortest=1:format=${this.deep ? 'yuv420p10' : 'yuv420'},format=${this.flat}[${l}]`);
      back = l;
    }
    let mask = alpha;
    if (clip.radius > 0) {
      const round = this.still(await maskImage(bw, bh, clip.radius), this.deep ? 'format=gray10le' : 'format=gray');
      if (mask) { const both = this.label('rnd'); this.add(`[${mask}][${round}]blend=all_mode=multiply:shortest=1[${both}]`); mask = both; } else mask = round;
    }
    if (mask) cur = this.masked(cur, mask);
    const o = this.label('cmp');
    this.add(`[${back}][${cur}]overlay=x=${left}:y=${top}:shortest=1:format=${this.deep ? 'yuv420p10' : 'yuv420'},format=${this.flat}[${o}]`);
    return o;
  }
  /** Klip biasa di hasil 360: latar menyelimuti bola, gambarnya melayang di depan selebar layar teks. */
  private async screen(project: Colored, clip: Clip, media: Media, first: number, opt: LayerOptions): Promise<string> {
    const vw = even(this.width * (PANO_SCREEN / 360) * 1.25), vh = even((vw * 9) / 16), bg = project.canvas.background;
    const back = await this.backdrop(bg.type === 'blur' ? { type: 'color', color: '#101314' } : bg);
    const box = clipBox({ ...clip, fit: 'contain' }, media, vw, vh), bw = even(box.width), bh = even(box.height), g = new Graph(bw, bh, this.fps, this.count, this.hw, this.deep);
    // Gambarnya disusun seperti video biasa, jadi warna, efek, dan gerakannya tetap sama.
    g.share(this);
    const flat = await g.clip(project, { ...clip, fit: 'cover', scale: 1, x: 0, y: 0, radius: 0 }, media, first, { ...opt, mode: 'flat' });
    this.labels = g.labels;
    const cx = (0.5 + clip.x) * vw, cy = (0.5 + clip.y) * vh;
    const out = this.layer(this.up(this.nv12(back)), 'compose_video', [this.up(this.nv12(flat))], () => ({ alpha: 1, x: cx - box.width / 2, y: cy - box.height / 2, width: box.width, height: box.height, radius: clip.radius * Math.min(box.width, box.height), border: 0, color: [0, 0, 0] }), { pano: true, vw, vh, t0: 0 });
    return this.down(out);
  }
  /** Menulis ke susunan filter graph lain dengan ukuran kanvas sendiri. */
  private share(other: Graph) {
    Object.assign(this, { inputs: other.inputs, filters: other.filters, pipes: other.pipes, rows: other.rows, labels: other.labels });
  }
  private effects(frame: string, fx: Fx, w: number, h: number, first: number, pano: boolean): string {
    this.rows.push((out, f, row, rows, j) => {
      const n = Math.max(0, first + j);
      writeRow(out, f, row, rows, [pano ? 1 : 0, w / h, fx.blur, fx.glow, fx.split, fx.grain, fx.glitch, fx.shake, n / this.fps, Math.floor(n + 0.001)]);
    });
    const o = this.label('efk');
    this.add(`[${frame}][par${this.rows.length - 1}]program_opencl=source=server/kernel/effects.cl:kernel=fx:inputs=2:size=${w}x${h}[${o}]`);
    return o;
  }
  /** Perpindahan dari a ke b sepanjang graph ini. */
  transition(a: string, b: string, type: TransitionType, pano: boolean): string {
    const o = this.label('xf');
    if (!ownTransition(type, pano)) {
      this.add(`[${a}]settb=1/1000000[${o}a];[${b}]settb=1/1000000[${o}b];[${o}a][${o}b]xfade=transition=${XFADE[type] ?? type}:duration=${(this.count / this.fps).toFixed(6)}:offset=0,format=${this.flat}[${o}]`);
      return o;
    }
    const kind = TRANSITIONS.indexOf(type);
    this.rows.push((out, f, row, rows, j) => writeRow(out, f, row, rows, [pano ? 1 : 0, this.width / this.height, kind, j / this.count]));
    this.add(`${[a, b].map((x) => `[${this.up(this.nv12(x))}]`).join('')}[par${this.rows.length - 1}]program_opencl=source=server/kernel/effects.cl:kernel=transition:inputs=3:size=${this.width}x${this.height}[${o}]`);
    return this.down(o);
  }
  private async backgroundImage(id: string): Promise<string> {
    const m = findMedia(id);
    if (!m || m.kind !== 'image') throw new UserError('Gambar background tidak ditemukan di media');
    return coverImage(pictureOf(m), this.width, this.height);
  }

  private async backdrop(bg: Project['canvas']['background']): Promise<string> {
    const W = this.width, H = this.height;
    const file = bg.type === 'image' ? await this.backgroundImage(bg.mediaId)
      : bg.type === 'gradient' ? await gradientImage(bg.from, bg.to, bg.angle, W, H)
        : await gradientImage(bg.type === 'color' ? bg.color : '#000000', bg.type === 'color' ? bg.color : '#000000', 180, W, H);
    return this.still(file, `scale=${W}:${H}:out_color_matrix=bt709:out_range=tv,format=${this.flat}`);
  }
  /** Layar kosong berisi background saja (proyek tanpa klip). */
  blank(project: Pick<Project, 'canvas'>): Promise<string> { return this.backdrop(project.canvas.background); }

  /** Teks, bentuk, gambar, video kecil, dan teks otomatis di atas video. `t0` = waktu timeline frame pertama potongan ini. */
  async overlays(base: string, project: Pick<Project, 'overlays' | 'captions' | 'clips'> & Partial<Pick<Project, 'audio' | 'master' | 'routes'>>, t0: number, opt: LayerOptions): Promise<string> {
    const t1 = t0 + this.count / this.fps, pano = opt.mode === '360', layout = onFrames(layoutClips(project.clips), this.fps), front = fronts(project.clips), total = projectDuration({ audio: [], ...project });
    // Pada hasil 360, lapisan berada di layar selebar 100 derajat tepat di depan penonton.
    const vw = pano ? even(this.width * (PANO_SCREEN / 360) * 1.25) : this.width, vh = pano ? even((vw * 9) / 16) : this.height, view = { pano, vw, vh, t0 };
    const shown = project.overlays.filter((o) => o.start < t1 - 0.5 / this.fps && o.start + o.duration > t0 + 0.5 / this.fps);
    const captions = project.captions.visible ? project.captions.items.filter((c) => c.start < t1 && c.end > t0) : [];
    if (!shown.length && !captions.length) return base;
    // Mode campuran harus dihitung pada warna RGB. Mengubah ke RGB ada ongkosnya, jadi hanya dilakukan bila mode itu dipakai.
    const mix = shown.some((o) => o.blend !== 'normal'), tint = mix ? rgb : yuv;
    let cur = mix ? this.toRgb(base) : this.up(this.nv12(base));

    for (const o of shown) {
      // Yang diperbesar lewat titik gerak digambar sebesar ukuran terbesarnya supaya tetap tajam.
      const top = Math.min(4, Math.max(1, ...o.keys.map((k) => k.scale))), parts: Part[] = [], local = t0 - o.start;
      if (o.type === 'video') {
        const m = findMedia(o.mediaId);
        if (!m || m.status !== 'ready') throw new UserError(`Video kecil "${m?.name ?? o.mediaId}" belum siap`);
        const width = o.width * vw, height = width / o.aspect, box = { x: o.x * vw - width / 2, y: o.y * vh - height / 2, width, height }, flip: [boolean, boolean] = [o.flipX, o.flipY], masked = o.mask !== 'none' && !o.chroma && !o.matte;
        const clip: Clip = {
          ...Clip.parse({ id: o.id, mediaId: o.mediaId, in: o.in, out: Math.min(m.duration, o.in + o.duration * o.speed), speed: o.speed, camera: o.camera, stabilization: o.stabilization, grade: o.grade }),
          censors: censorsFor(project.clips, o.mediaId),
        };
        // Bingkai kecil tidak butuh detail 8K: proxy panorama sudah lebih rapat dari layarnya, dan jauh lebih ringan.
        const wide = Math.min(...(o.camera.length ? o.camera : [cameraAt([], 0)]).map((k) => projectionRadius(k.fov, k.lens))), small = (Math.max(width, height) / 2 / wide) * 1.15 < PROXY_DENSITY;
        const fine = Math.min(top, 1920 / Math.max(width, height)), bw = even(width * Math.max(1, fine)), bh = even(height * Math.max(1, fine)), first = local * this.fps;
        const crop = clipBox({ scale: 1, fit: 'cover' }, m, bw, bh).crop, how = { pano: false, draft: m.kind === 'insv' && (!!opt.draft || small), shifts: [0] }, toning = toningOf(project, { color: o.tone }, m, true);
        let inputs = tonePlain(toning) ? this.picture(clip, m, bw, bh, first, crop, how) : [this.up(this.nv12(this.colored(clip, m, bw, bh, first, crop, toning, how)))];
        const alpha = o.matte && this.cutout(clip, m, o.matte, bw, bh, first, crop, [0]);
        if (alpha) parts.push({ kernel: 'compose_sprite', ...box, flip, inputs: this.lifted(inputs[0]!, alpha, mix) });
        else if (o.chroma && !o.matte) parts.push({ kernel: 'compose_sprite', ...box, flip, inputs: this.keyed(inputs[0]!, o.chroma, mix) });
        else {
          if (mix) inputs = [this.toRgb(this.down(inputs[0]!))];
          if (masked) parts.push({ kernel: 'compose_masked', ...box, flip, inputs: [...inputs, this.mask(await maskSprite(o.mask, bw, bh))] });
          else parts.push({ kernel: 'compose_video', ...box, flip, inputs, radius: o.radius * Math.min(width, height), soft: (o.softness * Math.min(width, height)) / 2, border: (o.border?.width ?? 0) * Math.min(width, height), color: tint(o.border?.color ?? '#ffffff') });
          if (masked && o.border && o.border.width > 0) parts.push({ kernel: 'compose_sprite', ...box, inputs: this.sprite(['-i', await maskSprite(o.mask, bw, bh, o.border)], mix) });
        }
      } else {
        const k = Math.min(top, 6000 / vw), span = { local, fps: this.fps, count: this.count }, put = (s: Sprite, kernel = 'compose_sprite', extra: Partial<Part> = {}) => parts.push({ kernel, x: s.x / k, y: s.y / k, width: s.width / k, height: s.height / k, inputs: kernel === 'compose_spot' ? [this.mask(s.file)] : this.sprite(['-i', s.file], mix, s, o.type === 'image' ? imageTable(o) : null), ...extra });
        if (o.type === 'text') put(await textSprite(o, vw * k, vh * k, span, liveOf(project, o, findMedia)));
        else if (o.type === 'image') put(await this.imageLayer(o, vw * k, vh * k, span));
        else if (o.shape === 'spotlight') {
          put(await shapeSprite(o, vw * k, vh * k, total, span, 'hole'), 'compose_spot', { out: o.fillOpacity, color: tint(o.fill ?? '#000000') });
          if (o.stroke && o.strokeWidth > 0) put(await shapeSprite(o, vw * k, vh * k, total, span, 'edge'));
        } else put(await shapeSprite(o, vw * k, vh * k, total, span, 'all', liveOf(project, o, findMedia)));
      }
      for (const p of parts) cur = this.layer(cur, p.kernel, p.inputs, (t) => {
        const s = overlayState(o, t), k = s.scale, kx = k * s.sx, ky = k * s.sy;
        const box = { x: p.x + (p.width * (1 - kx)) / 2 + s.dx * vh + (s.pose.x - o.x) * vw, y: p.y + (p.height * (1 - ky)) / 2 + s.dy * vh + (s.pose.y - o.y) * vh, width: p.width * kx, height: p.height * ky, radius: (p.radius ?? 0) * k, border: (p.border ?? 0) * k, color: p.color ?? [0, 0, 0] as Part['color'] & {}, soft: (p.soft ?? 0) * k, turn: s.pose.rotation + s.turn, blur: s.blur * vh, from: s.from, to: s.to, flip: p.flip, blend: BLENDS.indexOf(o.blend), out: p.out };
        if (!o.anchor || !s.visible) return { alpha: s.alpha, ...box };
        if (pano) {
          const at = anchorAt(o, layout, t);
          return at ? { alpha: s.alpha, ...box, yaw: at.yaw - frontAt(at.clip, front.get(at.clip.id)!, at.src), pitch: at.pitch } : { alpha: 0, ...box };
        }
        const at = anchorPoint(o, layout, t, findMedia, vw, vh)!;
        return at.visible ? { alpha: s.alpha, ...box, x: box.x + at.x - vw / 2, y: box.y + at.y - vh / 2 } : { alpha: 0, ...box };
      }, view);
    }

    if (captions.length) {
      const strip = await captionStrip(project.captions, captions, t0, t1, vw, vh, this);
      cur = this.layer(cur, 'compose_sprite', this.sprite(['-f', 'concat', '-safe', '0', '-i', strip.file], mix, { ...strip, width: vw }), () => ({ alpha: 1, x: 0, y: strip.y, width: vw, height: strip.height, radius: 0, border: 0, color: [0, 0, 0] }), view);
    }
    if (!mix) return this.down(cur);
    const out = this.label('yuv');
    this.add(`[${cur}]hwdownload,format=${this.rgba},scale=in_range=pc:out_color_matrix=bt709:out_range=tv,format=${this.flat},${TAGS}[${out}]`);
    return out;
  }
  /**
   * Gambar video -> RGBA di GPU, untuk mode campuran. Tanda "range=tv" di sini hanya label: semua masukan program_opencl harus
   * berlabel sama (parameternya berlabel tv karena satu sumber dengan reframe), kalau tidak FFmpeg menyisipkan scale dan gagal.
   */
  private toRgb(l: string): string { const o = this.label('rgba'); this.add(`[${l}]scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=${this.rgba},setparams=range=tv,hwupload[${o}]`); return o; }
  /** Alfa sebuah gambar diam sebagai topeng di GPU, digandakan dengan laju video dasar seperti `sprite`. */
  private mask(file: string): string { const i = this.input('-i', file), o = this.label('msk'); this.add(`[${i}:v]format=gbrap,shuffleplanes=3:3:3:3,format=gbrp,hwupload,fps=${this.rate}:round=near:start_time=0[${o}]`); return o; }
  private nv12(l: string) { const o = this.label('nv'); this.add(`[${l}]format=${this.semi}[${o}]`); return o; }
  /**
   * Gambar bertransparansi -> [warna (sudah dikali alfa), alfa] di GPU. Frame terakhirnya ditahan sampai video dasar selesai.
   * Satuan waktunya wajib sama dengan video dasar (1/fps): program_opencl mengeluarkan frame untuk setiap waktu dari SEMUA
   * masukannya, jadi waktu yang tidak sejajar akan menambah frame liar dan merusak tempo hasil.
   */
  private sprite(input: string[], mix = false, moving?: { stream?: Stream; width: number; height: number }, table: string | null = null): string[] {
    const a = this.label('rgb'), b = this.label('alf'), c = this.label('col'), d = this.label('msk'), to = mix ? 'format=rgba' : 'scale=out_color_matrix=bt709:out_range=tv,format=nv12';
    if (moving?.stream) {
      // Gambar mentah sudah dikali alfa. Waktunya jarang: yang tidak berubah tidak dikirim ulang, digandakan filter fps di bawah.
      const i = this.input(...rawPictures(moving.width, moving.height, this.rate, 3 + this.pipes.length));
      this.pipes.push({ [Symbol.iterator]: moving.stream.pictures });
      this.add(`[${i}:v]setpts='(${moving.stream.when})/(${this.rate})/TB',format=gbrap,split[${a}][${b}]`);
      this.add(`[${a}]${to}[${c}]`);
      this.add(`[${b}]shuffleplanes=3:3:3:3,format=gbrp[${d}]`);
    } else {
      const i = this.input(...input);
      this.add(`[${i}:v]${table ? `format=gbrapf32le,lut3d=file=${table}:interp=trilinear,` : ''}format=gbrap,split[${a}][${b}]`);
      this.add(`[${a}]${PREMULTIPLY()},${to}[${c}]`);
      this.add(`[${b}]colorchannelmixer=rr=0:ra=1:gg=0:ga=1:bb=0:ba=1,format=gbrp[${d}]`);
    }
    return [c, d].map((x) => { const l = this.label('spr'); this.add(`[${this.up(x, x === d || mix)}]fps=${this.rate}:round=near:start_time=0[${l}]`); return l; });
  }
  /** Layar hijau: video kecil di GPU -> [warna, alfa] seperti gambar bertransparansi. */
  private keyed(frame: string, c: ChromaKey, mix = false): string[] {
    const cpu = this.label('key'), out = this.label('key');
    const [y, u, v] = yuv(c.color).map((n) => Math.round(n * 255).toString(16).padStart(2, '0')), n = parseInt(c.color.slice(1), 16), blue = (n & 255) > ((n >> 8) & 255);
    this.add(`[${frame}]hwdownload,format=${this.semi},format=yuva420p,${TAGS},chromakey=color=0x${y}${u}${v}:yuv=1:similarity=${c.similarity}:blend=${c.blend}[${cpu}]`);
    this.add(`[${cpu}]scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gbrap,despill=type=${blue ? 'blue' : 'green'}:mix=0.5:expand=0:${blue ? 'green=0:blue' : 'green'}=${-c.spill}[${out}]`);
    return this.parted(out, mix);
  }
  /** Video kecil di GPU + kepekatannya -> [warna, alfa]. */
  private lifted(frame: string, mask: string, mix = false): string[] {
    const a = this.label('key'), b = this.label('key'), out = this.label('key');
    this.add(`[${frame}]hwdownload,format=${this.semi},format=yuva420p,${TAGS}[${a}];[${mask}]format=gray[${b}];[${a}][${b}]alphamerge,scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gbrap[${out}]`);
    return this.parted(out, mix);
  }
  /** Gambar gbrap di CPU -> [warna (sudah dikali alfa), alfa] di GPU. */
  private parted(l: string, mix: boolean): string[] {
    const a = this.label('rgb'), b = this.label('alf'), col = this.label('col'), msk = this.label('msk');
    this.add(`[${l}]split[${a}][${b}];[${a}]${PREMULTIPLY()},${mix ? 'format=rgba' : 'scale=out_color_matrix=bt709:out_range=tv,format=nv12'}[${col}]`);
    this.add(`[${b}]colorchannelmixer=rr=0:ra=1:gg=0:ga=1:bb=0:ba=1,format=gbrp[${msk}]`);
    return [col, msk].map((x) => this.up(x, x === msk || mix));
  }
  private layer(base: string, kernel: string, inputs: string[], at: (t: number) => LayerState, v: { pano: boolean; vw: number; vh: number; t0: number }): string {
    this.rows.push((out, frame, row, rows, j) => {
      const s = at(v.t0 + j / this.fps), yaw = (s.yaw ?? 0) * DEG, pitch = (s.pitch ?? 0) * DEG;
      writeRow(out, frame, row, rows, [
        v.pano ? 1 : 0, s.alpha, s.x, s.y, s.width, s.height, v.vw, v.vh, s.radius, s.border, ...s.color,
        Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch), Math.cos(yaw), 0, -Math.sin(yaw), Math.tan((PANO_SCREEN / 2) * DEG),
        Math.cos((s.turn ?? 0) * DEG), Math.sin((s.turn ?? 0) * DEG), s.soft ?? 0,
        s.blur ?? 0, s.from ?? 0, s.to ?? 1, s.flip?.[0] ? 1 : 0, s.flip?.[1] ? 1 : 0, s.blend ?? 0, s.out ?? 0,
      ]);
    });
    const o = this.label('lay');
    this.add(`[${base}]${inputs.map((l) => `[${l}]`).join('')}[par${this.rows.length - 1}]program_opencl=source=server/kernel/compose.cl:kernel=${kernel}:inputs=${inputs.length + 2}:size=${this.width}x${this.height}[${o}]`);
    return o;
  }
  private async imageLayer(o: ImageOverlay, w: number, h: number, span: Span): Promise<Sprite> {
    const m = findMedia(o.mediaId), a = m?.anim;
    if (!m) throw new UserError(`Gambar overlay "${o.mediaId}" tidak ditemukan`);
    if (!a) return imageSprite(o, pictureOf(m), w, h);
    const table = imageTable(o);
    return animSprite(o, a, async (n) => (table ? loadImage(await tintedSheet(animSheet(m.id, n), table)) : openSheet(m.id, n)), w, h, span);
  }

  /** Satu frame sebagai JPEG. Berkas JPEG selalu memakai matriks warna BT.601 penuh; tanpa konversi ini merahnya menggelap. */
  jpeg(out: string, quality: number, full = false): ReturnType<Graph['build']> {
    const l = this.label('jpg'), px = full ? 'yuvj444p' : 'yuvj420p';
    this.add(`[${out}]scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt601:out_range=pc:flags=accurate_rnd+full_chroma_int,format=${px}[${l}]`);
    return this.build(l, ['-pix_fmt', px, '-color_range', 'pc', '-c:v', 'mjpeg', '-q:v', String(quality), '-f', 'image2pipe', 'pipe:1']);
  }
  /** Satu frame sebagai PNG, tanpa kompresi yang merusak. */
  png(out: string): ReturnType<Graph['build']> {
    const l = this.label('png');
    this.add(`[${out}]scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24[${l}]`);
    return this.build(l, ['-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
  }
  /** Argumen FFmpeg lengkap + aliran parameter untuk stdin. */
  build(out: string, encode: string[]): { args: string[]; input: Iterable<Uint8Array> | undefined; pipes: Iterable<Uint8Array>[] } {
    const filters = [...this.filters], inputs = [...this.inputs], n = this.rows.length;
    if (n) {
      const i = inputs.length;
      inputs.push(['-f', 'rawvideo', '-pix_fmt', 'gbrpf32le', '-s', `${PARAM_W}x${n}`, '-r', this.rate, '-i', 'pipe:0']);
      if (n === 1) filters.unshift(`[${i}:v]hwupload[par0]`);
      else {
        filters.unshift(`[${i}:v]split=${n}${this.rows.map((_, r) => `[pp${r}]`).join('')}`,
          ...this.rows.map((_, r) => `[pp${r}]crop=${PARAM_W}:1:0:${r}:exact=1,hwupload[par${r}]`));
      }
    }
    // Windows membatasi panjang perintah (32 ribu huruf), jadi susunan filter yang panjang dibaca FFmpeg dari file.
    const script = filters.join(';'), long = script.length > 6000;
    return {
      args: [...openclArgs(), '-filter_complex_threads', '4', ...inputs.flat(), ...(long ? ['-/filter_complex', scriptFile(script)] : ['-filter_complex', script]), '-map', `[${out}]`, '-frames:v', String(this.count), ...encode],
      input: n ? this.params() : undefined, pipes: this.pipes,
    };
  }
  private *params(): Generator<Uint8Array> {
    const n = this.rows.length, BATCH = 32;
    for (let j = 0; j < this.count; j += BATCH) {
      const c = Math.min(BATCH, this.count - j), buf = new Float32Array(c * n * PARAM_FRAME_FLOATS);
      for (let k = 0; k < c; k++) this.rows.forEach((w, r) => w(buf, k, r, n, j + k));
      yield new Uint8Array(buf.buffer);
    }
  }
}
