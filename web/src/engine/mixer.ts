/** Suara preview: klip video, musik, dan voice over lewat WebAudio dengan aturan yang sama seperti ekspor. */
import type { AudioItem, Project } from '../../../shared/project.ts';
import { duckingGain } from '../../../shared/timeline.ts';
import { clamp } from '../../../shared/math.ts';
import { mediaUrl } from '../lib/api.ts';
import { getMedia } from '../state/app.ts';
import { follow } from './follow.ts';

interface Voice { el: HTMLAudioElement; gain: GainNode; mediaId: string; lastUsed: number }
const PRELOAD = 2;

export function itemGain(a: AudioItem, t: number): number {
  const local = t - a.start;
  if (local < 0 || local >= a.duration) return 0;
  const fin = a.fadeIn > 0 ? Math.min(1, local / a.fadeIn) : 1;
  const fout = a.fadeOut > 0 ? Math.min(1, (a.duration - local) / a.fadeOut) : 1;
  return a.volume * fin * fout;
}

export class Mixer {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices = new Map<string, Voice>();
  /** volume dengar di aplikasi ini saja, tidak memengaruhi hasil ekspor */
  level = 1;
  /** saat merekam suara: semua bunyi proyek dimatikan supaya tidak masuk mikrofon */
  silent = false;
  /** kecepatan putar preview (tombol L); 1 = biasa */
  rate = 1;

  /** Harus dipanggil dari gestur pengguna (klik/tombol). */
  start(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.applyLevel();
    return this.ctx;
  }
  applyLevel() {
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this.silent ? 0 : this.level, this.ctx.currentTime, 0.01);
  }
  attach(el: HTMLMediaElement): GainNode | null {
    if (!this.ctx || !this.master) return null;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    this.ctx.createMediaElementSource(el).connect(gain).connect(this.master);
    return gain;
  }
  setGain(gain: GainNode | null, value: number) {
    if (gain && this.ctx) gain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.015);
  }

  /** Samakan elemen audio dengan posisi timeline t. */
  sync(project: Project, t: number, playing: boolean, exact = false) {
    const now = performance.now();
    if (playing && this.ctx) {
      const duck = duckingGain(project, t);
      for (const a of project.audio) {
        const local = t - a.start;
        if (local < -PRELOAD || local >= a.duration) continue;
        const media = getMedia(a.mediaId);
        if (!media || media.status !== 'ready') continue;
        const length = media.duration || Infinity;
        let v = this.voices.get(a.id);
        if (v && v.mediaId !== a.mediaId) { this.drop(a.id, v); v = undefined; }
        if (!v) {
          const el = new Audio(mediaUrl.proxy(a.mediaId));
          el.preload = 'auto';
          v = { el, gain: this.attach(el)!, mediaId: a.mediaId, lastUsed: now };
          this.voices.set(a.id, v);
        }
        v.lastUsed = now;
        v.el.loop = a.loop;
        const want = Math.max(0, a.in + Math.max(0, local));
        const src = a.loop && Number.isFinite(length) ? want % length : want;
        if (local < 0 || (!a.loop && src >= length)) {
          v.el.pause();
          if (local < 0 && Math.abs(v.el.currentTime - src) > 0.02 && !v.el.seeking) v.el.currentTime = src;
          continue;
        }
        this.setGain(v.gain, itemGain(a, t) * (a.kind === 'voice' ? 1 : duck));
        follow(v.el, src, this.rate, exact);
      }
    }
    for (const [id, v] of this.voices) {
      if (v.lastUsed !== now) v.el.pause();
      if (now - v.lastUsed > 8000) this.drop(id, v);
    }
  }

  private drop(id: string, v: Voice) {
    v.el.pause();
    v.el.removeAttribute('src');
    v.el.load();
    v.gain.disconnect();
    this.voices.delete(id);
  }
  dispose() {
    for (const [id, v] of this.voices) this.drop(id, v);
    void this.ctx?.close();
    this.ctx = null;
  }
}

export const clipGain = (volume: number, duck: number, fade: number) => clamp(volume * duck * fade, 0, 3);
