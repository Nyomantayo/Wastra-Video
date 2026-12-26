/** Menampilkan panorama seperti pemutar YouTube 360. */
import { clamp, DEG, wrapDeg } from '../../../shared/math.ts';
import { createTexture, Program } from '../engine/gl.ts';

const VS = `#version 300 es
out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; gl_Position = vec4(uv, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 color; uniform sampler2D pano; uniform vec2 span; uniform vec2 look;
void main() {
  vec3 d = normalize(vec3(uv.x * span.x, uv.y * span.y, 1.0));
  float cp = cos(look.y), sp = sin(look.y), cy = cos(look.x), sy = sin(look.x);
  d = vec3(d.x, d.y * cp + d.z * sp, d.z * cp - d.y * sp);
  d = vec3(d.x * cy + d.z * sy, d.y, d.z * cy - d.x * sy);
  color = vec4(textureLod(pano, vec2(atan(d.x, d.z) / 6.28318530718 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265359), 0.0).rgb, 1.0);
}`;

export interface Look { yaw: number; pitch: number; fov: number }
export const FRONT: Look = { yaw: 0, pitch: 0, fov: 90 };
/** Menyeret gambar ke kanan = menoleh ke kiri, sama seperti di YouTube. fov = lebar pandangan mendatar. */
export const turn = (l: Look, dx: number, dy: number, width: number): Look => ({ ...l, yaw: wrapDeg(l.yaw - (dx * l.fov) / width), pitch: clamp(l.pitch + (dy * l.fov) / width, -90, 90) });
export const zoom = (l: Look, delta: number): Look => ({ ...l, fov: clamp(l.fov * Math.exp(clamp(delta, -120, 120) * 0.0012), 35, 110) });
/** Di layar tegak lebar pandangan dihitung dari sisi panjangnya, supaya langit dan tanah tidak melar. */
export const across = (l: Look, w: number, h: number): Look => (w >= h ? l : { ...l, fov: (2 * Math.atan((Math.tan((l.fov / 2) * DEG) * w) / h)) / DEG });
/** Letak sebuah arah di layar, piksel; null = di belakang. Kebalikan dari `aim`. */
export function onScreen(l: Look, yaw: number, pitch: number, w: number, h: number): { x: number; y: number } | null {
  const a = (yaw - l.yaw) * DEG, x = Math.sin(a) * Math.cos(pitch * DEG), y1 = Math.sin(pitch * DEG), z1 = Math.cos(a) * Math.cos(pitch * DEG), cp = Math.cos(l.pitch * DEG), sp = Math.sin(l.pitch * DEG), y = y1 * cp - z1 * sp, z = z1 * cp + y1 * sp, f = w / 2 / Math.tan((l.fov / 2) * DEG);
  return z > 0.02 ? { x: w / 2 + (x / z) * f, y: h / 2 - (y / z) * f } : null;
}
/** Arah yang berada di bawah satu titik layar. */
export function aim(l: Look, x: number, y: number, w: number, h: number): { yaw: number; pitch: number } {
  const f = w / 2 / Math.tan((l.fov / 2) * DEG), dx = (x - w / 2) / f, dy = (h / 2 - y) / f, cp = Math.cos(l.pitch * DEG), sp = Math.sin(l.pitch * DEG), up = dy * cp + sp, ahead = cp - dy * sp;
  return { yaw: wrapDeg(l.yaw + Math.atan2(dx, ahead) / DEG), pitch: Math.atan2(up, Math.hypot(dx, ahead)) / DEG };
}
/** Arah pandangan dalam kata-kata. */
export function describe({ yaw, pitch }: Look): string {
  if (pitch < -60) return 'Melihat ke bawah';
  if (pitch > 60) return 'Melihat ke atas';
  const a = Math.round(Math.abs(yaw)), side = yaw > 0 ? 'kanan' : 'kiri';
  return a < 8 ? 'Melihat ke depan' : a > 150 ? 'Melihat ke belakang' : `Menoleh ke ${side} ${a}°`;
}

export class Sphere {
  private gl: WebGL2RenderingContext;
  private program: Program;
  private texture: WebGLTexture;
  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('Browser ini tidak mendukung WebGL2.');
    this.gl = gl;
    this.program = new Program(gl, VS, FS);
    this.texture = createTexture(gl, true);
  }
  /** Lebar gambar terbesar yang diterima kartu grafis ini. */
  get max(): number { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number; }
  set(image: TexImageSource) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }
  draw(l: Look) {
    const { gl } = this, { width, height } = gl.canvas, x = Math.tan((l.fov / 2) * DEG);
    gl.viewport(0, 0, width, height);
    this.program.draw({ pano: { tex: this.texture }, span: [x, (x * height) / width], look: [l.yaw * DEG, l.pitch * DEG] });
  }
  free() { this.gl.deleteTexture(this.texture); this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
