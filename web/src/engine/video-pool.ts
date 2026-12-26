/** Elemen <video> sebagai sumber tekstur. Jumlahnya dibatasi supaya hemat memori; yang lama tidak dipakai dilepas. */
import { mediaUrl } from '../lib/api.ts';
import { MATTE_PAD } from '../../../shared/matte.ts';
import { createTexture } from './gl.ts';
import type { Picture } from './renderer.ts';

export const MAX_SLOTS = 4;
const IDLE_MS = 12_000;
/** Selisih waktu yang masih dianggap frame yang sama (setengah frame 30 fps). */
const SAME_FRAME = 0.017;
/** Jarak terjauh antara posisi elemen dan waktu frame yang tampil, untuk video 24 fps ke atas. */
const ONE_FRAME = 0.045;

/** Video yang gambarnya sudah ditumpuk dengan topeng orangnya; `from` = detik rekaman pada awal file itu. */
export interface Cut { file: string; from: number }

export class VideoSlot implements Picture {
  readonly el: HTMLVideoElement;
  readonly tex: WebGLTexture;
  mediaId = '';
  cut: Cut | null = null;
  /** topeng orang untuk frame yang sedang ada di tekstur */
  mask: Picture | null = null;
  clipId = '';
  width = 2;
  height = 1;
  /** waktu media dari frame yang sedang ada di tekstur; -1 = belum ada frame */
  frameTime = -1;
  lastUsed = 0;
  failed = false;
  private gl: WebGL2RenderingContext;
  private onFrame: () => void;
  private wanted: number | null = null;
  private seekedTo = -1;
  private late = 0;
  private stack: { tex: WebGLTexture; read: WebGLFramebuffer; draw: WebGLFramebuffer; width: number; height: number } | null = null;

  constructor(gl: WebGL2RenderingContext, host: HTMLElement, onFrame: () => void) {
    this.gl = gl;
    this.onFrame = onFrame;
    this.tex = createTexture(gl, true);
    const el = (this.el = document.createElement('video'));
    el.playsInline = true;
    // Suaranya diputar engine/mixer.ts dari campuran yang sama dengan ekspor.
    el.muted = true;
    el.preload = 'auto';
    el.disableRemotePlayback = true;
    host.append(el);
    const loop = (_: number, meta: VideoFrameCallbackMetadata) => {
      this.capture(meta.mediaTime + this.base);
      el.requestVideoFrameCallback(loop);
    };
    el.requestVideoFrameCallback(loop);
    el.addEventListener('seeked', () => {
      if (this.wanted !== null && Math.abs(this.wanted - el.currentTime) > SAME_FRAME) this.jump(this.wanted);
      else {
        this.wanted = null;
        if (this.frameTime < 0) this.capture(this.now);
        // requestVideoFrameCallback kadang tidak terpanggil setelah seek (terutama yang pertama); ambil sendiri frame-nya.
        clearTimeout(this.late);
        this.late = window.setTimeout(() => {
          if (el.paused && !el.seeking && Math.abs(this.frameTime - this.now) > ONE_FRAME) this.capture(this.now);
        }, 80);
        onFrame();
      }
    });
    el.addEventListener('loadeddata', () => { if (!el.seeking && this.wanted === null) this.capture(this.now); onFrame(); });
    el.addEventListener('error', () => { if (this.mediaId) { this.failed = true; onFrame(); } });
  }

  /** Detik rekaman pada awal file yang dimuat; waktu di luar kelas ini selalu waktu rekaman. */
  get base() { return this.cut?.from ?? 0; }
  /** Detik rekaman pada posisi elemen sekarang. */
  get now() { return this.el.currentTime + this.base; }
  plays(mediaId: string, cut: Cut | null) { return this.mediaId === mediaId && this.cut?.file === cut?.file; }

  /** Pisahkan gambar (atas) dan topeng (bawah) ke dua tekstur, supaya bagian lain tidak perlu tahu keduanya pernah satu frame. */
  private unstack() {
    const { gl, el } = this, w = el.videoWidth, h = (el.videoHeight - MATTE_PAD) / 2;
    const s = (this.stack ??= { tex: createTexture(gl), read: gl.createFramebuffer(), draw: gl.createFramebuffer(), width: 0, height: 0 });
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
    this.mask ??= { tex: createTexture(gl), width: w, height: h };
    if (s.width !== w || s.height !== h) for (const tex of [this.tex, this.mask.tex]) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
    s.width = this.mask.width = this.width = w; s.height = this.mask.height = this.height = h;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.read);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.tex, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, s.draw);
    for (const [tex, y] of [[this.tex, 0], [this.mask.tex, h + MATTE_PAD]] as const) {
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.blitFramebuffer(0, y, w, y + h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  private unmask() {
    const { gl, stack: s, mask } = this;
    if (mask) gl.deleteTexture(mask.tex);
    if (s) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.read); gl.deleteFramebuffer(s.draw); }
    this.mask = this.stack = null;
  }

  private capture(time: number) {
    const { gl, el } = this;
    if (!this.mediaId || el.readyState < 2 || !el.videoWidth) return;
    if (this.cut) this.unstack();
    else {
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
      this.width = el.videoWidth;
      this.height = el.videoHeight;
    }
    this.frameTime = time;
    this.onFrame();
  }

  load(mediaId: string, at: number, cut: Cut | null = null) {
    this.mediaId = mediaId;
    this.cut = cut;
    this.unmask();
    this.frameTime = -1;
    this.failed = false;
    this.wanted = null;
    this.seekedTo = -1;
    this.el.src = cut ? mediaUrl.matte(mediaId, cut.file) : mediaUrl.proxy(mediaId);
    this.seek(at);
  }

  /** Muat lagi setelah gagal, mis. server sudah hidup kembali atau preview selesai disiapkan ulang. */
  retry() { this.load(this.mediaId, Math.max(0, this.now), this.cut); }

  private jump(t: number) {
    this.seekedTo = t;
    this.el.currentTime = t;
  }
  /** Seek selalu ke permintaan terakhir: selama satu seek berjalan, permintaan baru hanya menggantikan tujuan. */
  seek(at: number) {
    const { el } = this, t = Math.max(0, at - this.base);
    if (el.seeking) { this.wanted = t; return; }
    if (Math.abs(this.seekedTo - t) < 1e-4 || (el.readyState >= 2 && Math.abs(el.currentTime - t) < 0.002)) return;
    this.wanted = t;
    this.jump(t);
  }
  /** Dipanggil saat mulai memutar: posisi elemen kini berjalan sendiri. */
  release() { this.seekedTo = -1; this.wanted = null; }

  get ready() { return this.failed || this.el.ended || (this.frameTime >= 0 && !this.el.seeking && this.el.readyState >= 3); }

  unload() {
    clearTimeout(this.late);
    this.el.pause();
    this.mediaId = this.clipId = '';
    this.cut = null;
    this.unmask();
    this.frameTime = -1;
    this.el.removeAttribute('src');
    this.el.load();
    // Tekstur 1x1 supaya memori GPU ikut lepas.
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
}

export class VideoPool {
  readonly slots: VideoSlot[] = [];
  private gl: WebGL2RenderingContext;
  private host: HTMLElement;
  private onFrame: () => void;

  constructor(gl: WebGL2RenderingContext, host: HTMLElement, onFrame: () => void) {
    this.gl = gl;
    this.host = host;
    this.onFrame = onFrame;
  }

  /** Slot untuk satu klip. busy = klip lain yang juga sedang dibutuhkan dan tidak boleh digusur. */
  acquire(clipId: string, mediaId: string, at: number, busy: ReadonlySet<string>, cut: Cut | null = null): VideoSlot | null {
    const free = this.slots.filter((s) => s.clipId === clipId || !busy.has(s.clipId));
    let slot = free.find((s) => s.clipId === clipId && s.plays(mediaId, cut))
      // Klip hasil potong yang bersambung: teruskan elemen yang sama, tanpa jeda.
      ?? free.find((s) => s.plays(mediaId, cut) && Math.abs(s.now - at) < 0.12)
      ?? free.find((s) => s.plays(mediaId, cut));
    if (!slot) {
      slot = free.find((s) => !s.mediaId);
      if (!slot && this.slots.length < MAX_SLOTS) {
        slot = new VideoSlot(this.gl, this.host, this.onFrame);
        this.slots.push(slot);
      }
      slot ??= free.sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!slot) return null;
      slot.el.pause();
      slot.load(mediaId, at, cut);
    }
    slot.clipId = clipId;
    slot.lastUsed = performance.now();
    return slot;
  }

  sweep(now: number, busy: ReadonlySet<string>) {
    for (const s of this.slots) if (s.mediaId && !busy.has(s.clipId) && now - s.lastUsed > IDLE_MS) s.unload();
  }
  dispose() {
    for (const s of this.slots) { s.unload(); s.el.remove(); this.gl.deleteTexture(s.tex); }
    this.slots.length = 0;
  }
}
