/** Menggambar satu frame proyek: latar + klip per adegan, lalu transisi di antara dua adegan. */
import { DEFAULT_CAMERA, projectionRadius, type CameraState } from '../../../shared/camera.ts';
import { bakeColor, plainColor, type Lut } from '../../../shared/color.ts';
import { DEG, type Mat3 } from '../../../shared/math.ts';
import { clipBox, flatView } from '../../../shared/layers.ts';
import type { Warp } from '../../../shared/warp.ts';
import { Grade, TRANSITIONS, type Background, type ChromaKey, type Clip, type ColorPlus, type Fx, type Media } from '../../../shared/project.ts';
import { createTable, createTexture, Program, Target, type Uniform } from './gl.ts';
import { BLUR_FS, BOARD_FS, COPY_FS, FILL_FS, FLAT_FS, FX_FS, KEY_FS, MIX_FS, QUAD_VS, SHARP_FS, VIEW_FS } from './shaders.ts';

export interface Picture { tex: WebGLTexture; width: number; height: number }
/** Satu gambar bergerak: klip utama atau video kecil. */
export interface Content {
  picture: Picture | null;
  /** terisi untuk media 360 */
  view: { rotation: Mat3; steady: readonly number[]; fov: number; lens: number } | null;
  /** zoom dan geser untuk media biasa */
  pan?: CameraState;
  /** goyangan, lensa, dan perspektif yang dibetulkan pada frame ini */
  warp?: Warp;
  /** warna di balik bagian gambar yang tembus pandang */
  under?: string;
  grade: Grade;
  /** tabel warna gabungan dari table(); null = warna tidak diubah */
  table?: Table | null;
  /** hasil censorBlock(): 8 angka per area */
  censors: readonly number[];
}
export interface Table { tex: WebGLTexture; size: number }
/** Layar datar di dunia 360: rot = arah pandang -> arah layar. */
export interface Board { tex: WebGLTexture; rot: Mat3 }
export interface Scene extends Content {
  /** mode penonton: video biasa berdiri di layar ini, bukan memenuhi pandangan */
  wall: { rot: Mat3; fov: number } | null;
  /** detik sejak klip mulai, dan nomor framenya */
  since: number;
  frame: number;
  clip: Clip;
  size: Pick<Media, 'is360' | 'width' | 'height'>;
  background: Background;
  backgroundPicture: Picture | null;
  /** lebar kanvas proyek yang sebenarnya, piksel */
  canvasWidth: number;
  /** blur minimum latar, pecahan sisi terpendek kanvas */
  blurBase: number;
}
type Rect = [x: number, y: number, w: number, h: number];

const FULL: Rect = [0, 0, 1, 1];
/** Setengah lebar dan tinggi layar 16:9 di depan penonton, sama dengan PANO_SCREEN di server/lib/graph.ts. */
const SPAN = [Math.tan(50 * DEG), (Math.tan(50 * DEG) * 9) / 16];
/** Ukuran gambar untuk layar itu bila pandangannya selebar W piksel. */
export const boardSize = (W: number): [number, number] => { const w = Math.round(Math.min(1920, Math.max(640, W * 1.2)) / 16) * 16; return [w, (w * 9) / 16]; };
const PLAIN = { ...Grade.parse({}), censorN: { int: 0 }, tableN: 0 };
const active = (f: Fx) => f.blur + f.glow + f.split + f.grain + f.glitch + f.shake > 0;
export const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** Bagian tekstur yang dipakai supaya memenuhi bingkai tanpa gepeng. */
function coverCrop(pw: number, ph: number, fw: number, fh: number): [number, number] {
  const pr = pw / ph, fr = fw / fh;
  return pr > fr ? [fr / pr, 1] : [1, pr / fr];
}
/** Uniform untuk FLAT_FS: gambar p memenuhi bingkai fw x fh, dilihat dari `pan`. */
function flatUniforms(p: Picture, fw: number, fh: number, pan: CameraState = DEFAULT_CAMERA, under = '#000000', warp?: Warp): Record<string, Uniform> {
  const v = flatView(pan, coverCrop(p.width, p.height, fw, fh), p);
  return { img: { tex: p.tex }, under: [...hexToRgb(under)], view: [v.w, v.h, v.x, v.y], turn: [v.cos, v.sin], ...(warp ? { warp: [1, warp.size, warp.gx, warp.gy], bulge: warp.bulge, hold: { mat3: warp.turn }, sweep: [...warp.roll, warp.f] } : { warp: [0, 1, 0, 0] }) };
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  private view: Program;
  private flat: Program;
  private fill: Program;
  private copy: Program;
  private board: Program;
  private boardTex: WebGLTexture[] = [];
  private wall: Target;
  private blur: Program;
  private sharp: Program;
  private fx: Program;
  private key: Program;
  private soft: Target;
  private soft2: Target;
  private cut: Target;
  private tables = new Map<string, Table | null>();
  private none: WebGLTexture;
  private mix: Program;
  private sceneA: Target;
  private sceneB: Target;
  private small: [Target, Target];
  private blank: WebGLTexture;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Browser ini tidak mendukung WebGL2. Buka lewat Chrome atau Edge terbaru dan pastikan akselerasi hardware aktif.');
    this.gl = gl;
    this.canvas = canvas;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const make = (fs: string) => new Program(gl, QUAD_VS, fs);
    this.view = make(VIEW_FS);
    this.flat = make(FLAT_FS);
    this.fill = make(FILL_FS);
    this.copy = make(COPY_FS);
    this.board = make(BOARD_FS);
    this.wall = new Target(gl);
    this.blur = make(BLUR_FS);
    this.sharp = make(SHARP_FS);
    this.fx = make(FX_FS);
    this.key = make(KEY_FS);
    this.soft = new Target(gl);
    this.soft2 = new Target(gl);
    this.cut = new Target(gl);
    this.none = createTable(gl, 2, new Float32Array(24));
    this.mix = make(MIX_FS);
    this.sceneA = new Target(gl);
    this.sceneB = new Target(gl);
    this.small = [new Target(gl), new Target(gl)];
    this.blank = createTexture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  /** Tabel warna gabungan sebuah klip; dihitung sekali per susunan pengaturan. */
  table(c: ColorPlus, file: Lut | null): Table | null {
    if (plainColor(c)) return null;
    const key = JSON.stringify([c, file ? 1 : 0]), known = this.tables.get(key);
    if (known !== undefined) { this.tables.delete(key); this.tables.set(key, known); return known; }
    const l = bakeColor(c, file), t = l && { tex: createTable(this.gl, l.size, l.data), size: l.size };
    this.tables.set(key, t);
    if (this.tables.size > 40) {
      const [oldest, old] = this.tables.entries().next().value!;
      this.tables.delete(oldest);
      if (old) this.gl.deleteTexture(old.tex);
    }
    return t;
  }
  private toneOf(t: Table | null | undefined): Record<string, Uniform> { return { table: { tex3: t?.tex ?? this.none }, tableN: t?.size ?? 0 }; }

  private look({ grade, censors: c }: Content): Record<string, Uniform> {
    const centres: number[] = [], rights: number[] = [];
    for (let i = 0; i < c.length; i += 8) {
      centres.push(c[i]!, c[i + 1]!, c[i + 2]!, c[i + 6]!);
      rights.push(c[i + 3]!, c[i + 4]!, c[i + 5]!, c[i + 7]!);
    }
    return { ...grade, censorN: { int: c.length / 8 }, censorC: { vec4s: centres }, censorR: { vec4s: rights } };
  }

  /** Gambar di dalam kotak rect; W/H = ukuran target piksel. */
  private content(s: Content, rect: Rect, W: number, H: number, corner: number, toned = true) {
    const dim = [rect[2] * W, rect[3] * H] as const;
    if (!s.picture) return;
    const common = { rect, dim, corner, img: { tex: s.picture.tex }, ...this.look(s), ...this.toneOf(toned ? s.table : null) };
    if (s.view) {
      const rhalf = projectionRadius(s.view.fov, s.view.lens);
      const texelsPerPixel = ((s.picture.width / (2 * Math.PI)) * rhalf) / (0.5 * Math.max(...dim));
      const ss = Math.max(1, Math.min(4, Math.round(texelsPerPixel)));
      this.view.draw({ ...common, proj: 0, rhalf, lens: s.view.lens, rot: { mat3: s.view.rotation }, still: s.view.steady, ss: { int: ss } });
    } else {
      this.flat.draw({ ...common, ...flatUniforms(s.picture, dim[0], dim[1], s.pan, s.under, s.warp) });
    }
  }

  private background(s: Scene, target: Target, W: number, H: number) {
    const bg = s.background;
    if (bg.type === 'blur' && s.picture) {
      const [a, b] = this.small, w = Math.max(16, Math.round(W / 4)), h = Math.max(16, Math.round(H / 4));
      a.bind(w, h);
      this.content(s, FULL, w, h, 0);
      // Sigma & penggelapan sama dengan server/lib/graph.ts, dinyatakan relatif terhadap sisi terpendek.
      const spread = (s.blurBase + 0.09 * bg.amount) * Math.min(w, h), stride = Math.max(1, spread * 0.22), sigma = spread / stride;
      b.bind(w, h);
      this.blur.draw({ rect: FULL, img: { tex: a.tex }, step1: [stride / w, 0], sigma });
      a.bind(w, h);
      this.blur.draw({ rect: FULL, img: { tex: b.tex }, step1: [0, stride / h], sigma });
      target.bind(W, H);
      this.copy.draw({ rect: FULL, img: { tex: a.tex }, dim: 0.2 });
      return;
    }
    target.bind(W, H);
    if (bg.type === 'image' && s.backgroundPicture) {
      const p = s.backgroundPicture;
      this.flat.draw({ rect: FULL, dim: [W, H], corner: 0, ...flatUniforms(p, W, H), ...PLAIN, ...this.toneOf(null) });
      return;
    }
    const from = bg.type === 'gradient' ? hexToRgb(bg.from) : bg.type === 'color' ? hexToRgb(bg.color) : [0, 0, 0];
    const to = bg.type === 'gradient' ? hexToRgb(bg.to) : from;
    this.fill.draw({ rect: FULL, from, to, dim: [W, H], angle: (bg.type === 'gradient' ? bg.angle : 180) * DEG });
  }

  /** Menyimpan gambar untuk layar nomor i; dipasang saat draw(). */
  upload(i: number, source: HTMLCanvasElement): WebGLTexture {
    const { gl } = this, tex = (this.boardTex[i] ??= createTexture(gl));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    return tex;
  }
  private stand({ tex, rot }: Board, fov: number, W: number, H: number, flip: number) {
    const { gl } = this;
    gl.enable(gl.BLEND);
    this.board.draw({ rect: FULL, dim: [W, H], img: { tex }, span: SPAN, rhalf: projectionRadius(fov, 0), rot: { mat3: rot }, flip });
    gl.disable(gl.BLEND);
  }

  private scene(s: Scene, target: Target, W: number, H: number) {
    const { gl } = this;
    if (s.wall) {
      this.scene({ ...s, wall: null }, this.wall, ...boardSize(W));
      target.bind(W, H);
      gl.disable(gl.BLEND);
      const around = hexToRgb(s.background.type === 'color' ? s.background.color : '#101314');
      this.fill.draw({ rect: FULL, from: around, to: around, dim: [W, H], angle: 0 });
      this.stand({ tex: this.wall.tex, rot: s.wall.rot }, s.wall.fov, W, H, 1);
      return;
    }
    const { width, height } = clipBox(s.clip, s.size, W, H), corner = s.clip.radius * Math.min(width, height), sharp = s.grade.sharpness > 0 && !!s.picture;
    const rect: Rect = [0.5 + s.clip.x - width / W / 2, 0.5 + s.clip.y - height / H / 2, width / W, height / H];
    const fx = !!s.picture && active(s.clip.fx), effect = (r: Rect, round: number) => this.fx.draw({ rect: r, dim: [width, height], corner: round, img: { tex: this.soft.tex }, ...s.clip.fx, time: s.since, frame: { int: s.frame }, ...this.toneOf(s.table) });
    gl.disable(gl.BLEND);
    if (sharp || fx) {
      this.soft.bind(Math.round(width), Math.round(height));
      // Urutannya sama dengan ekspor: grade, efek, tabel warna, ketajaman.
      this.content(s, FULL, width, height, 0, !fx);
      if (sharp && fx) { this.soft2.bind(Math.round(width), Math.round(height)); effect(FULL, 0); }
    }
    this.background(s, target, W, H);
    gl.enable(gl.BLEND);
    // Kanvas preview lebih kecil dari hasil ekspor, jadi kekuatannya dikurangi supaya kesannya setara.
    if (sharp) this.sharp.draw({ rect, dim: [width, height], corner, img: { tex: (fx ? this.soft2 : this.soft).tex }, amount: 1.4 * s.grade.sharpness * Math.min(1, W / s.canvasWidth) });
    else if (fx) effect(rect, corner);
    else this.content(s, rect, W, H, corner);
    gl.disable(gl.BLEND);
  }

  /** boards = teks dan gambar di dunia 360 untuk mode penonton, dengan sudut pandang fov. */
  draw(from: Scene | null, to: Scene | null, progress: number, boards: readonly Board[] = [], fov = 90) {
    const { gl } = this, W = this.canvas.width, H = this.canvas.height;
    if (to) this.scene(to, this.sceneB, W, H);
    if (from) this.scene(from, this.sceneA, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    if (from && to) {
      const type = TRANSITIONS.indexOf(to.clip.transition.type);
      this.mix.draw({ rect: FULL, a: { tex: this.sceneA.tex }, b: { tex: this.sceneB.tex }, type: { int: type }, progress: 1 - progress, dim: [W, H] });
    } else this.copy.draw({ rect: FULL, img: { tex: to ? this.sceneB.tex : this.blank }, dim: 0 });
    for (const b of boards) this.stand(b, fov, W, H, 0);
  }

  /** Video kecil ke pojok kiri bawah kanvas; disalin ke kanvas overlay sebelum frame utama digambar. */
  inset(c: Content, w: number, h: number, chroma: ChromaKey | null = null) {
    const { gl } = this;
    if (chroma) { this.cut.bind(w, h); this.content(c, FULL, w, h, 0); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    if (chroma) this.key.draw({ rect: FULL, dim: [w, h], img: { tex: this.cut.tex }, key: hexToRgb(chroma.color), similarity: chroma.similarity, soft: chroma.blend, spill: chroma.spill });
    else this.content(c, FULL, w, h, 0);
  }
  /** Panorama utuh ke pojok kiri bawah kanvas; dibaca peta mini sebelum frame utama digambar. */
  panorama(picture: Picture, rotation: Mat3, steady: readonly number[], w: number, h: number) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    this.view.draw({ rect: FULL, dim: [w, h], corner: 0, img: { tex: picture.tex }, ...PLAIN, ...this.toneOf(null), proj: 1, rhalf: 1, lens: 0, rot: { mat3: rotation }, still: steady, ss: { int: 2 } });
  }
}
