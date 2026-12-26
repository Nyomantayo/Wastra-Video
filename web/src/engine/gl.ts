/** Pembungkus tipis WebGL2: program, tekstur, dan target gambar. */
export type Uniform = number | readonly number[] | { int: number } | { mat3: readonly number[] } | { vec4s: readonly number[] } | { tex: WebGLTexture } | { tex3: WebGLTexture };

export class Program {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private locations = new Map<string, WebGLUniformLocation | null>();

  constructor(gl: WebGL2RenderingContext, vs: string, fs: string) {
    this.gl = gl;
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader gagal: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Program gagal: ${gl.getProgramInfoLog(p)}`);
    this.program = p;
  }

  /** Gambar satu kotak dengan uniform yang diberikan. */
  draw(uniforms: Record<string, Uniform>) {
    const { gl } = this;
    gl.useProgram(this.program);
    let unit = 0;
    for (const [name, v] of Object.entries(uniforms)) {
      let loc = this.locations.get(name);
      if (loc === undefined) this.locations.set(name, (loc = gl.getUniformLocation(this.program, name)));
      if (!loc) continue;
      if (typeof v === 'number') gl.uniform1f(loc, v);
      else if ('tex' in v) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, v.tex);
        gl.uniform1i(loc, unit++);
      } else if ('tex3' in v) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_3D, v.tex3);
        gl.uniform1i(loc, unit++);
      } else if ('int' in v) gl.uniform1i(loc, v.int);
      else if ('vec4s' in v) { if (v.vec4s.length) gl.uniform4fv(loc, v.vec4s as number[]); }
      else if ('mat3' in v) gl.uniformMatrix3fv(loc, true, v.mat3 as number[]);
      else if (v.length === 2) gl.uniform2fv(loc, v as number[]);
      else if (v.length === 3) gl.uniform3fv(loc, v as number[]);
      else if (v.length === 12) gl.uniform3fv(loc, v as number[]);
      else gl.uniform4fv(loc, v as number[]);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/** Tekstur untuk video/gambar; sumbu x berulang supaya panorama menyambung. */
export function createTexture(gl: WebGL2RenderingContext, repeatX = false): WebGLTexture {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeatX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

/** Tabel warna n x n x n (r, g, b per sel) dengan interpolasi linear di GPU. */
export function createTable(gl: WebGL2RenderingContext, n: number, rgb: Float32Array): WebGLTexture {
  const t = gl.createTexture(), rgba = new Float32Array(n ** 3 * 4);
  for (let i = 0; i < n ** 3; i++) { rgba[i * 4] = rgb[i * 3]!; rgba[i * 4 + 1] = rgb[i * 3 + 1]!; rgba[i * 4 + 2] = rgb[i * 3 + 2]!; rgba[i * 4 + 3] = 1; }
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_3D, t);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, rgba);
  return t;
}

export class Target {
  tex: WebGLTexture;
  width = 0;
  height = 0;
  private gl: WebGL2RenderingContext;
  private fbo: WebGLFramebuffer;
  /** 10 bit per warna untuk gambar perantara, dengan memori yang sama; hanya untuk gambar tanpa bagian tembus pandang */
  private deep: boolean;

  constructor(gl: WebGL2RenderingContext, deep = false) {
    this.gl = gl;
    this.deep = deep;
    this.tex = createTexture(gl);
    this.fbo = gl.createFramebuffer();
  }
  bind(width: number, height: number) {
    const { gl } = this;
    if (width !== this.width || height !== this.height) {
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      if (this.deep) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, width, height, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
      this.width = width;
      this.height = height;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, width, height);
  }
}
