/** Elemen <video> sebagai sumber tekstur. Jumlahnya dibatasi supaya hemat memori; yang lama tidak dipakai dilepas. */
import { mediaUrl } from '../lib/api.ts';
import { createTexture } from './gl.ts';
import type { Picture } from './renderer.ts';

export const MAX_SLOTS = 4;
const IDLE_MS = 12_000;
/** Selisih waktu yang masih dianggap frame yang sama (setengah frame 30 fps). */
const SAME_FRAME = 0.017;
/** Jarak terjauh antara posisi elemen dan waktu frame yang tampil, untuk video 24 fps ke atas. */
const ONE_FRAME = 0.045;

export class VideoSlot implements Picture {
  readonly el: HTMLVideoElement;
  readonly tex: WebGLTexture;
  mediaId = '';
  clipId = '';
  width = 2;
  height = 1;
  /** waktu media dari frame yang sedang ada di tekstur; -1 = belum ada frame */
  frameTime = -1;
  lastUsed = 0;
  gain: GainNode | null = null;
  failed = false;
  private gl: WebGL2RenderingContext;
  private onFrame: () => void;
  private wanted: number | null = null;
  private seekedTo = -1;
  private late = 0;

  constructor(gl: WebGL2RenderingContext, host: HTMLElement, onFrame: () => void) {
    this.gl = gl;
    this.onFrame = onFrame;
    this.tex = createTexture(gl, true);
    const el = (this.el = document.createElement('video'));
    el.playsInline = true;
    el.preload = 'auto';
    el.disableRemotePlayback = true;
    host.append(el);
    const loop = (_: number, meta: VideoFrameCallbackMetadata) => {
      this.capture(meta.mediaTime);
      el.requestVideoFrameCallback(loop);
    };
    el.requestVideoFrameCallback(loop);
    el.addEventListener('seeked', () => {
      if (this.wanted !== null && Math.abs(this.wanted - el.currentTime) > SAME_FRAME) this.jump(this.wanted);
      else {
        this.wanted = null;
        if (this.frameTime < 0) this.capture(el.currentTime);
        // requestVideoFrameCallback kadang tidak terpanggil setelah seek (terutama yang pertama); ambil sendiri frame-nya.
        clearTimeout(this.late);
        this.late = window.setTimeout(() => {
          if (el.paused && !el.seeking && Math.abs(this.frameTime - el.currentTime) > ONE_FRAME) this.capture(el.currentTime);
        }, 80);
        onFrame();
      }
    });
    el.addEventListener('loadeddata', () => { if (!el.seeking && this.wanted === null) this.capture(el.currentTime); onFrame(); });
    el.addEventListener('error', () => { if (this.mediaId) { this.failed = true; onFrame(); } });
  }

  private capture(time: number) {
    const { gl, el } = this;
    if (!this.mediaId || el.readyState < 2 || !el.videoWidth) return;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
    this.width = el.videoWidth;
    this.height = el.videoHeight;
    this.frameTime = time;
    this.onFrame();
  }

  load(mediaId: string, at: number) {
    this.mediaId = mediaId;
    this.frameTime = -1;
    this.failed = false;
    this.wanted = null;
    this.seekedTo = -1;
    this.el.src = mediaUrl.proxy(mediaId);
    this.seek(at);
  }

  private jump(t: number) {
    this.seekedTo = t;
    this.el.currentTime = t;
  }
  /** Seek selalu ke permintaan terakhir: selama satu seek berjalan, permintaan baru hanya menggantikan tujuan. */
  seek(t: number) {
    const { el } = this;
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
  onCreate: ((s: VideoSlot) => void) | null = null;

  constructor(gl: WebGL2RenderingContext, host: HTMLElement, onFrame: () => void) {
    this.gl = gl;
    this.host = host;
    this.onFrame = onFrame;
  }

  /** Slot untuk satu klip. busy = klip lain yang juga sedang dibutuhkan dan tidak boleh digusur. */
  acquire(clipId: string, mediaId: string, at: number, busy: ReadonlySet<string>): VideoSlot | null {
    const free = this.slots.filter((s) => s.clipId === clipId || !busy.has(s.clipId));
    let slot = free.find((s) => s.clipId === clipId && s.mediaId === mediaId)
      // Klip hasil potong yang bersambung: teruskan elemen yang sama, tanpa jeda.
      ?? free.find((s) => s.mediaId === mediaId && Math.abs(s.el.currentTime - at) < 0.12)
      ?? free.find((s) => s.mediaId === mediaId);
    if (!slot) {
      slot = free.find((s) => !s.mediaId);
      if (!slot && this.slots.length < MAX_SLOTS) {
        slot = new VideoSlot(this.gl, this.host, this.onFrame);
        this.slots.push(slot);
        this.onCreate?.(slot);
      }
      slot ??= free.sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!slot) return null;
      slot.el.pause();
      slot.load(mediaId, at);
    }
    slot.clipId = clipId;
    slot.lastUsed = performance.now();
    return slot;
  }

  sweep(now: number, busy: ReadonlySet<string>) {
    for (const s of this.slots) if (s.mediaId && !busy.has(s.clipId) && now - s.lastUsed > IDLE_MS) s.unload();
  }
  dispose() {
    for (const s of this.slots) { s.unload(); s.gain?.disconnect(); s.el.remove(); this.gl.deleteTexture(s.tex); }
    this.slots.length = 0;
  }
}
