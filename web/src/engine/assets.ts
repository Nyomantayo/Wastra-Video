/** Cache gambar dan data gyro untuk preview. */
import { MOTION_STRIDE } from '../../../shared/camera.ts';
import { parseCube, type Lut } from '../../../shared/color.ts';
import { steadyValid } from '../../../shared/steady.ts';
import { provideShake } from '../../../shared/warp.ts';
import { getMedia } from '../state/app.ts';
import { mediaUrl } from '../lib/api.ts';
import { createTexture } from './gl.ts';
import type { Picture } from './renderer.ts';

export interface ImageAsset extends Picture { image: HTMLImageElement; loaded: boolean }

export class Assets {
  private gl: WebGL2RenderingContext;
  private images = new Map<string, ImageAsset>();
  private motions = new Map<string, Float32Array | null>();
  private shakes = new Map<string, Float32Array | null>();
  private luts = new Map<string, Lut | null>();
  private onLoad: () => void;

  constructor(gl: WebGL2RenderingContext, onLoad: () => void) {
    this.gl = gl;
    this.onLoad = onLoad;
    provideShake((id) => this.shake(id));
  }

  /** Goyangan rekaman biasa; null selama belum dimuat atau belum dibaca server. */
  private shake(mediaId: string): Float32Array | null {
    const d = this.shakes.get(mediaId);
    if (d !== undefined) return d;
    // Belum dibaca: jangan dicatat, supaya langsung dimuat begitu medianya memberi tahu datanya sudah ada.
    if (!getMedia(mediaId)?.hasShake) return null;
    this.shakes.set(mediaId, null);
    void fetch(mediaUrl.steady(mediaId))
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => { const x = b && new Float32Array(b); if (steadyValid(x)) { this.shakes.set(mediaId, x); this.onLoad(); } })
      .catch(() => { this.shakes.delete(mediaId); });
    return null;
  }

  /** wrap = foto 360: tepi kiri dan kanannya menyambung */
  image(mediaId: string, wrap = false): ImageAsset | null {
    let a = this.images.get(mediaId);
    if (!a) {
      const image = new Image(), { gl } = this;
      a = { image, tex: createTexture(gl, wrap), width: 1, height: 1, loaded: false };
      const asset = a;
      image.onload = () => {
        asset.width = image.naturalWidth;
        asset.height = image.naturalHeight;
        gl.bindTexture(gl.TEXTURE_2D, asset.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        asset.loaded = true;
        this.onLoad();
      };
      image.src = mediaUrl.proxy(mediaId);
      this.images.set(mediaId, a);
      if (this.images.size > 12) {
        const [oldest, old] = this.images.entries().next().value!;
        this.images.delete(oldest);
        gl.deleteTexture(old.tex);
      }
    }
    return a.loaded ? a : null;
  }

  /** Data gyro per frame; null selama belum dimuat atau tidak tersedia. */
  motion(mediaId: string): Float32Array | null {
    const m = this.motions.get(mediaId);
    if (m !== undefined) return m;
    this.motions.set(mediaId, null);
    void fetch(mediaUrl.motion(mediaId))
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => { if (b && b.byteLength % (MOTION_STRIDE * 4) === 0) { this.motions.set(mediaId, new Float32Array(b)); this.onLoad(); } })
      .catch(() => { this.motions.delete(mediaId); });
    return null;
  }

  /** Isi file LUT; null selama belum dimuat atau tidak ada. */
  lut(name: string): Lut | null {
    const l = this.luts.get(name);
    if (l !== undefined) return l;
    this.luts.set(name, null);
    void fetch(`/api/luts/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.text() : null))
      .then((s) => { if (s) { this.luts.set(name, parseCube(s)); this.onLoad(); } })
      .catch(() => { this.luts.delete(name); });
    return null;
  }

  dispose() {
    for (const a of this.images.values()) this.gl.deleteTexture(a.tex);
    this.images.clear();
    this.motions.clear();
  }
}
