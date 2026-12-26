/**
 * Mesin preview. Satu jam utama menggerakkan video, suara, dan gambar: performance.now, dirapikan supaya sama dengan suara yang sedang terdengar.
 * Berjalan di luar React: komponen berlangganan lewat onTime/onFrame, sedangkan `usePlayback`
 * hanya diperbarui saat perlu supaya panel tidak dirender ulang 60 kali per detik.
 */
import { create } from 'zustand';
import { cameraAt, steadyAt, viewRotation, type CameraState } from '../../../shared/camera.ts';
import { toningOf, type LutOf } from '../../../shared/color.ts';
import { anchorAt, captionAt, censorBlock, censorsFor } from '../../../shared/layers.ts';
import { clamp, DEG, mul, transpose, type Mat3 } from '../../../shared/math.ts';
import { maskBlock } from '../../../shared/mask.ts';
import { ColorPlus, Grade, type CameraKeyframe, type Censor, type Clip, type ImageOverlay, type ClipMatte, type Mask, type Matte, type Media, type Optics, type Overlay, type Project, type Steady, type VideoOverlay } from '../../../shared/project.ts';
import { clipsAt, frontAt, fronts, layoutClips, overlayState, projectDuration, speedAt, toSourceTime, toTimelineTime, type PlacedClip } from '../../../shared/timeline.ts';
import { exactRate, onFrames, type FramedClip } from '../../../shared/sound.ts';
import { warpOf } from '../../../shared/warp.ts';
import { onAir, videoHidden } from '../../../shared/tracks.ts';
import { getMedia } from '../state/app.ts';
import type { Look } from '../viewer/sphere.ts';
import { Assets } from './assets.ts';
import { follow } from './follow.ts';
import { Mixer } from './mixer.ts';
import { drawOverlays, needsBase, type Box, type Cut } from './overlays.ts';
import { boardSize, Renderer, type Board, type Content, type Scene } from './renderer.ts';
import { MAX_SLOTS, VideoPool, type Cut as Cutout, type VideoSlot } from './video-pool.ts';

/** rate = kecepatan putar preview (J/K/L): 1, 2, 4, atau negatif untuk mundur. Tidak memengaruhi hasil ekspor. */
export const usePlayback = create<{ playing: boolean; time: number; buffering: boolean; failed: boolean; rate: number }>(() => ({ playing: false, time: 0, buffering: false, failed: false, rate: 1 }));

const PRELOAD_SECONDS = 4, NOBODY: ReadonlySet<string> = new Set(), NO_GRADE = Grade.parse({}), NO_COLOR = ColorPlus.parse({});
/** Bagian klip atau video kecil yang menentukan gambarnya. */
type Shot = Pick<Clip, 'mediaId' | 'stabilization' | 'grade'> & { stepDamping?: number; camera: readonly CameraKeyframe[]; censors?: readonly Censor[]; color: ColorPlus; masks?: readonly Mask[]; group?: string | null; matte?: Matte | ClipMatte | null; steady?: Steady; optics?: Optics };
/** Satu video yang harus siap saat ini; id = id klip atau id overlay. */
interface Need { id: string; media: Media; src: number; cut: Cutout | null; speed: number; waiting: boolean }
const playable = (mediaId: string) => { const m = getMedia(mediaId); return m && m.kind !== 'image' && m.status === 'ready' ? m : null; };
/** Detik di tengah frame terakhir rekaman; lewat dari ini tidak ada gambar yang bisa ditampilkan. */
const lastOf = (m: Media) => m.duration - Math.min(0.02, 0.5 / (m.fps || 30));

/** Dari arah pandang penonton ke arah layar datar yang menghadap yaw, pitch. */
const boardRotation = (l: Look, yaw: number, pitch: number): Mat3 => mul(transpose(viewRotation({ yaw, pitch, roll: 0 }, 'off', null, 0, 1)), viewRotation({ yaw: l.yaw, pitch: l.pitch, roll: 0 }, 'off', null, 0, 1));

/** Salinan overlay tanpa jangkar; disimpan supaya gambarnya di preview tidak dibuat ulang tiap bingkai. */
const freed = new WeakMap<Overlay, Overlay>();
const loose = (o: Overlay) => { let c = freed.get(o); if (!c) freed.set(o, (c = { ...o, anchor: null })); return c; };

class Player {
  readonly mixer = new Mixer();
  time = 0;
  playing = false;
  rate = 1;
  /** proyek seperti yang terlihat dan terdengar: trek yang dibisukan atau disembunyikan sudah dilepas */
  project: Project | null = null;
  layout: PlacedClip[] = [];
  /** susunan yang sama pada frame bulat, seperti hasil ekspornya */
  private grid: FramedClip[] = [];
  duration = 0;
  /** kotak overlay yang sedang terlihat, piksel kanvas overlay */
  boxes = new Map<string, Box>();
  /** overlay yang sedang dipilih/diedit */
  editing: ReadonlySet<string> = NOBODY;
  /** dipakai perekam suara supaya jam tetap jalan walau tab tersembunyi */
  keepAlive = false;
  /** mode penonton: pandangan bebas terhadap arah depan video 360; null = kamera klip seperti biasa */
  look: Look | null = null;
  /** lihat aslinya: seluruh gambar ('all') atau bagian kiri selebar pecahan ini; null = tidak membandingkan */
  before: 'all' | number | null = null;
  /** area warna yang batasnya sedang diperlihatkan */
  showMask: { clip: string; mask: string } | null = null;
  /** garis miring pada bagian yang hilang detailnya */
  zebra = false;
  /** sedang menggambar versi sebelum diwarnai */
  private bare = false;
  /** sedang mengambil contoh warna: berhenti sebelum pipet putih ('white') atau sebelum area warna urutan ke sekian */
  private probe: 'white' | number | null = null;
  /** warna seluruh video atau grup yang sedang dicoba untuk gambar contoh gaya */
  private trial: { group: string | null; grade: Grade; color: ColorPlus } | null = null;

  private renderer: Renderer | null = null;
  private pool: VideoPool | null = null;
  private assets: Assets | null = null;
  private overlayCtx: CanvasRenderingContext2D | null = null;
  private minimap: CanvasRenderingContext2D | null = null;
  private minimapAt = 0;
  private boardCtx: CanvasRenderingContext2D | null = null;
  /** salinan gambar klip untuk mode campuran */
  private baseCtx: CanvasRenderingContext2D | null = null;
  private fronts = new Map<string, number>();
  private raf = 0;
  private last = 0;
  private dirty = true;
  private peekTime: number | null = null;
  private startedAt = 0;
  private holdSince = 0;
  private startPosition = -1;
  private publishedAt = 0;
  private timeListeners = new Set<(t: number) => void>();
  private frameListeners = new Set<() => void>();
  private stopAt: number | null = null;
  /** titik masuk dan keluar yang sedang diulang */
  private loop: { from: number; to: number } | null = null;
  /** slot video yang sedang terlihat, klip utama lebih dulu */
  private live: VideoSlot[] = [];
  /** id klip atau overlay -> slot yang menyediakan gambarnya */
  private sources = new Map<string, VideoSlot>();
  /** true sekali setelah seek: posisi elemen media harus persis, tidak cukup dikejar pelan */
  private exact = false;

  attach(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, host: HTMLElement) {
    this.renderer = new Renderer(canvas);
    this.overlayCtx = overlay.getContext('2d');
    this.assets = new Assets(this.renderer.gl, this.invalidate);
    this.pool = new VideoPool(this.renderer.gl, host, this.invalidate);

    document.addEventListener('visibilitychange', this.onVisibility);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  detach() {
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.pause();
    this.pool?.dispose();
    this.assets?.dispose();
    this.mixer.dispose();
    this.renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.renderer = null;
    this.pool = null;
    this.assets = null;
    this.overlayCtx = this.minimap = null;
    this.project = null;
    this.layout = [];
    this.grid = [];
    this.time = 0;
    this.look = null;
    usePlayback.setState({ playing: false, time: 0, buffering: false, failed: false, rate: 1 });
  }
  private onVisibility = () => { if (document.hidden && this.playing && !this.keepAlive) this.pause(); };

  invalidate = () => { this.dirty = true; };
  /** Coba lagi semua yang gagal dimuat (atau hanya milik satu media). Tanpa ini preview tetap hitam sampai halaman dimuat ulang. */
  retry(mediaId?: string) {
    for (const s of this.pool?.slots ?? []) if (s.failed && s.mediaId && (!mediaId || s.mediaId === mediaId)) s.retry();
    this.lost.clear();
    this.assets?.retry();
    this.dirty = true;
  }
  onTime(fn: (t: number) => void) { this.timeListeners.add(fn); fn(this.time); return () => { this.timeListeners.delete(fn); }; }
  onFrame(fn: () => void) { this.frameListeners.add(fn); return () => { this.frameListeners.delete(fn); }; }
  setMinimap(ctx: CanvasRenderingContext2D | null) { this.minimap = ctx; this.dirty = true; }

  setProject(p: Project | null) {
    this.project = p && onAir(p);
    this.layout = p ? layoutClips(p.clips) : [];
    this.grid = p ? onFrames(this.layout, p.canvas.fps) : [];
    this.fronts = fronts(p?.clips ?? []);
    this.duration = p ? projectDuration(p) : 0;
    if (this.time > this.duration) this.seek(this.duration);
    this.mixer.setProject(this.project);
    this.dirty = true;
  }

  resize(w: number, h: number) {
    if (!this.renderer || !this.overlayCtx) return;
    const { canvas } = this.renderer;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const o = this.overlayCtx.canvas;
    if (o.width !== w || o.height !== h) { o.width = w; o.height = h; }
    this.dirty = true;
    // Ukuran baru mengosongkan kanvas: gambar sekarang juga supaya tidak berkedip hitam.
    this.render(performance.now(), true);
  }

  // ---- transport ----
  play(until: number | null = null, rate = 1) {
    if (this.playing || !this.project || this.duration <= 0) return;
    this.mixer.start();
    // Mulai dari dalam bagian yang ditandai: bagian itu diulang terus. Mulai dari luarnya: diputar seperti biasa.
    const r = this.project.range, to = r && Math.min(r.to, this.duration);
    this.loop = until === null && rate > 0 && !this.keepAlive && r && to! - r.from > 0.1 && this.time > r.from - 0.02 && this.time < to! + 0.02 ? { from: r.from, to: to! } : null;
    if (this.loop ? this.time >= this.loop.to - 0.02 : rate > 0 && this.time >= this.duration - 0.02) this.setTime(this.loop?.from ?? 0);
    if (rate < 0 && this.time <= 0.02) this.setTime(this.duration);
    this.mixer.rate = Math.max(1, rate);
    this.playing = true;
    this.rate = rate;
    this.stopAt = until;
    this.peekTime = null;
    this.startedAt = this.last = performance.now();
    this.startPosition = -1;
    this.exact = true;
    this.dirty = true;
    usePlayback.setState({ playing: true, rate });
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    for (const s of this.pool?.slots ?? []) { s.el.pause(); s.release(); }
    this.mixer.stop();
    this.dirty = true;
    usePlayback.setState({ playing: false, buffering: false, time: this.time });
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  /** J dan L: maju atau mundur 1x, ditekan lagi menjadi 2x lalu 4x. Berbalik arah mulai lagi dari 1x. */
  shuttle(direction: 1 | -1) {
    const next = this.playing && Math.sign(this.rate) === direction ? clamp(this.rate * 2, -4, 4) : direction;
    if (this.playing && next === this.rate) return;
    this.pause();
    this.play(null, next);
  }

  seek(t: number) {
    this.setTime(clamp(t, 0, this.duration));
    this.exact = true;
    this.startPosition = -1;
    this.startedAt = performance.now();
    usePlayback.setState({ time: this.time });
  }
  /** Geser sekian frame. */
  step(frames: number) {
    if (!this.project) return;
    this.pause();
    const fps = this.project.canvas.fps;
    this.seek((Math.round(this.time * fps) + frames) / fps);
  }
  /** Tampilkan frame lain tanpa memindahkan playhead (mis. saat memotong ujung klip). */
  peek(t: number | null) {
    this.peekTime = t === null ? null : clamp(t, 0, this.duration);
    this.dirty = true;
  }
  setLook(l: Look | null) { this.look = l; this.dirty = true; }
  setBefore(b: 'all' | number | null) { this.before = b; this.dirty = true; }
  setShowMask(m: { clip: string; mask: string } | null) { this.showMask = m; this.dirty = true; }
  setZebra(on: boolean) { this.zebra = on; this.dirty = true; }
  frontOf(clip: Clip, src: number) { return frontAt(clip, this.fronts.get(clip.id) ?? 0, src); }
  get peeking() { return this.peekTime !== null; }
  /**
   * Detik untuk meminta gambar yang sedang tampil ini ke mesin ekspor. Diarahkan ke tengah framenya, supaya pembulatan tidak jatuh ke
   * frame sebelumnya. Klip yang mulai di antara dua frame sudah terlihat di sini, padahal di hasil ekspor baru ada di frame berikutnya.
   */
  get frameTime() {
    const fps = exactRate(this.project?.canvas.fps ?? 30), { to } = clipsAt(this.grid, this.time);
    return (Math.max(Math.floor(this.time * fps + 1e-6), to?.first ?? 0) + 0.5) / fps;
  }
  /** Sisi terpanjang kanvas preview dalam piksel. */
  get longSide() { const c = this.overlayCtx?.canvas; return c ? Math.max(c.width, c.height) : 0; }
  private setTime(t: number) {
    this.time = t;
    this.dirty = true;
    for (const fn of this.timeListeners) fn(t);
  }

  // ---- jam & sinkronisasi ----
  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.max(0, now - this.last) / 1000;
    this.last = now;
    if (!this.project) return;
    if (this.playing) {
      const waiting = this.holding(now), jump = this.exact;
      // Mundur tidak bersuara.
      if (this.rate > 0) this.mixer.run(this.time, waiting, jump);
      // Suara boleh ditunggu sebentar saja; video yang sudah berjalan tidak ditahan karena sambungan yang lambat.
      const hold = waiting || (!this.mixer.ready && now - this.startedAt < 1200);
      if (hold) { if (!this.holdSince) this.holdSince = now; } else this.holdSince = 0;
      const buffering = hold && now - this.holdSince > 250;
      if (buffering !== usePlayback.getState().buffering) usePlayback.setState({ buffering });
      if (!hold) {
        const next = this.time + (this.keepAlive ? dt : Math.min(dt, 0.25)) * this.rate, heard = jump || this.rate < 0 ? null : this.mixer.position(), off = heard === null ? 0 : heard - next;
        // Jam suara dan jam layar berbeda tipis; dikejar pelan supaya gerakan gambarnya tetap mulus.
        const to = next + (Math.abs(off) > 0.06 * Math.abs(this.rate) ? off : off * 0.1);
        this.setTime(clamp(this.rate > 0 ? Math.max(this.time, to) : to, 0, this.duration));
      }
      if (now - this.publishedAt > 125) { this.publishedAt = now; usePlayback.setState({ time: this.time }); }
      if (this.loop && this.time >= this.loop.to) this.seek(this.loop.from);
      if (this.rate < 0 ? this.time <= 0 : this.time >= this.duration || (this.stopAt !== null && this.time >= this.stopAt)) { this.pause(); return; }
    }
    this.syncVideos(now);
    if (this.playing) this.exact = false; else this.mixer.warm(this.time);
    if (this.playing || this.dirty) this.render(now);
  };

  /** Jam ditahan sampai video benar-benar bergerak, supaya gambar dan suara mulai bersamaan. */
  private holding(now: number): boolean {
    const slots = this.live;
    if (this.rate < 0 || !slots.length) { this.startPosition = Infinity; return false; }
    const waited = now - this.startedAt;
    if (waited < 4000 && slots.some((s) => !s.ready)) return true;
    const el = slots[0]!.el;
    if (this.startPosition < 0) { this.startPosition = el.currentTime; return waited < 600; }
    if (this.startPosition === Infinity) return slots.some((s) => !s.failed && !s.el.ended && s.el.readyState < 3);
    if (el.currentTime !== this.startPosition || waited > 600 || el.ended) this.startPosition = Infinity;
    return this.startPosition !== Infinity;
  }

  /** Topeng yang tidak bisa dibuka; gambarnya kembali memakai rekaman biasa daripada kosong. */
  private lost = new Set<string>();
  /** Video bertopeng untuk detik rekaman ini; null = pakai rekaman biasa. */
  private cutOf(matte: Matte | null, media: Media, src: number): Cutout | null {
    if (!matte || media.is360 || src < matte.from || src >= matte.to - 0.5 / media.fps || this.lost.has(matte.file)) return null;
    return { file: matte.file, from: matte.from };
  }

  /** Daftar video yang dibutuhkan pada waktu t, terpenting lebih dulu. */
  private needs(t: number): { list: Need[]; twins: Map<string, string> } {
    const project = this.project!, { from, to } = clipsAt(this.grid, t), fps = exactRate(project.canvas.fps);
    const list: Need[] = [], twins = new Map<string, string>();
    for (const p of [to, from]) {
      const media = p && playable(p.clip.mediaId);
      if (!p || !media) continue;
      // Klip sambungan boleh melewati titik potongnya kurang dari satu frame, karena isinya memang menyambung; klip lain ditahan di batasnya.
      const low = Math.min(p.clip.in, toSourceTime(p, p.first / fps)), high = Math.max(p.clip.out - 0.001, toSourceTime(p, (p.last - 1) / fps));
      const src = clamp(toSourceTime(p, t), Math.max(0, low), Math.max(0, low, Math.min(high, lastOf(media))));
      list.push({ id: p.clip.id, media, src, cut: this.cutOf(p.clip.matte, media, src), speed: speedAt(p.clip, src), waiting: false });
    }
    for (const o of project.overlays) {
      const media = o.type === 'video' && playable(o.mediaId), local = t - o.start;
      if (o.type !== 'video' || !media || local >= o.duration || local < (this.playing ? -PRELOAD_SECONDS / 2 : 0)) continue;
      const src = clamp(o.in + Math.max(0, local) * o.speed, 0, Math.max(0, lastOf(media)));
      // Sudut lain dari rekaman dan detik yang sama cukup memakai satu elemen video.
      const cut = this.cutOf(o.matte, media, src), twin = list.find((n) => n.media.id === media.id && n.cut?.file === cut?.file && Math.abs(n.src - src) < 0.03 && Math.abs(n.speed - o.speed) < 0.01);
      if (twin) twins.set(o.id, twin.id);
      else list.push({ id: o.id, media, src, cut, speed: o.speed, waiting: local < 0 });
    }
    const next = this.playing && this.rate > 0 && to && to.end - t < PRELOAD_SECONDS ? this.grid[to.index + 1] : undefined;
    if (next && next !== from) {
      // Potongan yang bersambung diteruskan elemen yang sama, jadi tidak perlu disiapkan.
      const a = to!.clip, b = next.clip, contiguous = a.mediaId === b.mediaId && a.matte?.file === b.matte?.file && next.transition === 0 && Math.abs(speedAt(b, b.in) - speedAt(a, a.out)) < 0.01 && Math.abs(b.in - a.out) < 0.05;
      const media = playable(b.mediaId), info = getMedia(b.mediaId);
      if (info?.kind === 'image') this.assets?.image(info.id, info.is360);
      else if (media && !contiguous) list.push({ id: b.id, media, src: b.in, cut: this.cutOf(b.matte, media, b.in), speed: 1, waiting: true });
    }
    return { list: list.slice(0, MAX_SLOTS), twins };
  }

  private syncVideos(now: number) {
    const { pool } = this;
    if (!pool || !this.project) return;
    const { list, twins } = this.needs(this.peekTime ?? this.time), busy = new Set(list.map((n) => n.id));
    this.live = [];
    this.sources.clear();
    let failed = false;
    for (const n of list) {
      const slot = pool.acquire(n.id, n.media.id, n.src, busy, n.cut);
      if (!slot) continue;
      this.sources.set(n.id, slot);
      if (slot.failed && slot.cut) { this.lost.add(slot.cut.file); this.dirty = true; continue; }
      if (slot.failed) { failed ||= !n.waiting; continue; }
      const run = this.playing && this.rate > 0 && !n.waiting;
      if (run) follow(slot.el, n.src - slot.base, n.speed * this.rate, this.exact);
      else { if (!slot.el.paused) slot.el.pause(); slot.seek(n.src); }
      if (!n.waiting) this.live.push(slot);
    }
    for (const [id, twin] of twins) { const s = this.sources.get(twin); if (s) this.sources.set(id, s); }
    for (const s of pool.slots) if (!busy.has(s.clipId) && !s.el.paused) { s.el.pause(); s.release(); }
    pool.sweep(now, busy);
    if (failed !== usePlayback.getState().failed) usePlayback.setState({ failed });
  }

  // ---- gambar ----
  /** Gambar milik klip atau video kecil. src = waktu sumber yang seharusnya tampil. */
  private content(id: string, c: Shot, src: number, small = false): Content {
    const media = getMedia(c.mediaId), assets = this.assets!, slot = this.sources.get(id);
    const live = slot && slot.mediaId === c.mediaId && slot.frameTime >= 0 ? slot : null;
    const picture = media?.kind === 'image' ? assets.image(media.id, media.is360) : live;
    const marks = c.censors ?? [], { bare, probe } = this, grade = bare ? NO_GRADE : probe === null ? c.grade : { ...c.grade, vignette: 0, sharpness: 0 };
    const toning = bare ? toningOf({}, { color: NO_COLOR }, media, small) : probe !== null ? toningOf({}, probe === 'white' ? { color: NO_COLOR } : { color: c.color, masks: c.masks?.slice(0, probe) }, media, small) : toningOf(this.layers(), c, media, small), peek = !bare && this.showMask?.clip === id ? c.masks?.find((m) => m.id === this.showMask!.mask) : undefined;
    const paint = (at: number, view: Mat3 | null) => {
      const tall = media ? media.height / media.width : 1, block = maskBlock(toning.masks, at, view, tall);
      // Area yang sedang diatur ikut dikirim sekali lagi sebagai area terakhir, hanya untuk memperlihatkan batasnya.
      return this.renderer!.paint(toning, peek ? [...block, ...maskBlock([{ ...peek, on: true, amount: 1, from: null, to: null }], at, view, tall)] : block, this.lutOf, peek ? block.length / 32 : -1);
    };
    // Klip yang latar aslinya dipertahankan tetap digambar utuh; topengnya hanya dipakai lapisan di belakang orang.
    const mask = live?.mask && c.matte && !('background' in c.matte && !c.matte.background) ? { picture: live.mask, edge: c.matte.edge } : null;
    if (!media?.is360) { const at = live && this.playing ? live.frameTime : src; return { picture, mask, view: null, pan: cameraAt(c.camera, at), warp: media && warpOf(c, media, live ? live.frameTime : src), grade, paint: paint(at, null), censors: marks.length && media ? censorBlock(marks, at, null, media.height / media.width) : [] }; }
    // Gyro selalu memakai waktu frame yang benar-benar tampil; kamera ikut frame saat diputar dan ikut playhead saat berhenti.
    const frame = live ? live.frameTime : src, at = this.playing ? frame : src, cam = cameraAt(c.camera, at), still = viewRotation(cam, 'off', null, 0, 1), motion = media.hasMotion ? assets.motion(media.id) : null;
    return { picture, grade, paint: paint(at, still), censors: marks.length ? censorBlock(marks, at, still) : [], view: { rotation: viewRotation(cam, c.stabilization, motion, frame, media.fps), steady: steadyAt(c.stabilization, c.stepDamping ?? 1, motion, frame, media.fps), fov: cam.fov, lens: cam.lens } };
  }
  /** Warna bersama (seluruh video dan grup) yang berlaku sekarang. */
  private layers(): Pick<Project, 'master' | 'groups'> {
    const { master, groups } = this.project!, t = this.trial;
    if (!t) return { master, groups };
    const look = { grade: t.grade, color: t.color, amount: 1 };
    return t.group === null ? { master: { ...master, ...look }, groups } : { master, groups: groups.map((g) => (g.id === t.group ? { ...g, ...look } : g)) };
  }
  private lutOf: LutOf = (name) => this.assets!.lut(name);
  /** Gambar tempelan dengan warnanya sendiri, disalin ke kanvas kecil supaya tidak dihitung ulang tiap frame. */
  private tints = new Map<string, { key: string; ctx: CanvasRenderingContext2D }>();
  private tint = (o: ImageOverlay, from: Cut, w: number, h: number): HTMLCanvasElement | null => {
    const { renderer } = this;
    if (!renderer || this.before === 'all') return null;
    const k = Math.min(1, renderer.canvas.width / w, renderer.canvas.height / h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    const key = JSON.stringify([from.image.src, from.x, from.y, W, H, o.grade, o.tone, o.tone.lut && this.lutOf(o.tone.lut.name) ? 1 : 0]), had = this.tints.get(o.id);
    if (had?.key === key) { this.tints.delete(o.id); this.tints.set(o.id, had); return had.ctx.canvas; }
    const ctx = had?.ctx ?? document.createElement('canvas').getContext('2d')!;
    ctx.canvas.width = W; ctx.canvas.height = H;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(from.image, from.x, from.y, from.width, from.height, 0, 0, W, H);
    if (!renderer.tinted(ctx.canvas, o, this.lutOf)) return null;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(renderer.canvas, 0, renderer.canvas.height - H, W, H, 0, 0, W, H);
    this.tints.set(o.id, { key, ctx });
    if (this.tints.size > 16) this.tints.delete(this.tints.keys().next().value!);
    return ctx.canvas;
  };
  private sceneFor(p: PlacedClip, t: number): Scene {
    const { canvas } = this.project!, { look } = this, is360 = !!getMedia(p.clip.mediaId)?.is360, clip = look ? this.seen(p.clip, look, is360, toSourceTime(p, t)) : p.clip;
    const seen = this.content(clip.id, clip, toSourceTime(p, t)), bg = (seen.mask && clip.matte?.background) || canvas.background;
    return {
      wall: look && !is360 ? { rot: boardRotation(look, 0, 0), fov: look.fov } : null,
      ...seen, clip, since: Math.max(0, t - (p.origin ?? p.start)), frame: Math.max(0, Math.floor((t - (p.origin ?? p.start)) * exactRate(canvas.fps) + 0.001)), size: getMedia(clip.mediaId) ?? { is360: false, width: 16, height: 9 },
      under: canvas.background.type === 'color' ? canvas.background.color : '#000000', background: bg, backgroundPicture: bg.type === 'image' ? this.assets!.image(bg.mediaId) : null, canvasWidth: canvas.width, blurBase: 8 / Math.min(canvas.width, canvas.height),
    };
  }
  /** Klip seperti pada hasil 360: tanpa bingkai dan gerakan kamera, dilihat ke arah penonton. Video biasa tampil utuh di layar depan. */
  private seen(c: Clip, l: Look, is360: boolean, src: number): Clip {
    if (!is360) return { ...c, fit: 'contain' };
    return { ...c, scale: 1, x: 0, y: 0, radius: 0, fx: { ...c.fx, shake: 0 }, camera: [{ t: 0, yaw: this.frontOf(c, src) + l.yaw, pitch: l.pitch, roll: 0, fov: l.fov, lens: 0, ease: 'linear' }] };
  }
  /** Teks dan gambar untuk mode penonton: berdiri di layar depan, atau di arah jangkarnya. Urutannya sama dengan ekspor. */
  private boards(l: Look, t: number, shown: number): Board[] {
    const project = this.project!, renderer = this.renderer!, ctx = (this.boardCtx ??= document.createElement('canvas').getContext('2d')!), [w, h] = boardSize(renderer.canvas.width);
    if (ctx.canvas.width !== w) { ctx.canvas.width = w; ctx.canvas.height = h; }
    const groups: { yaw: number; pitch: number; pinned: boolean; items: Overlay[] }[] = [];
    for (const o of project.overlays) {
      if (!overlayState(o, t).visible) continue;
      const at = o.anchor && anchorAt(o, this.grid, shown), last = groups.at(-1);
      if (o.anchor && !at) continue;
      if (at) groups.push({ yaw: at.yaw - this.frontOf(at.clip, at.src), pitch: at.pitch, pinned: true, items: [loose(o)] });
      else if (last && !last.pinned) last.items.push(o);
      else groups.push({ yaw: 0, pitch: 0, pinned: false, items: [o] });
    }
    const said = !!captionAt(project.captions, t);
    if (said && groups.at(-1)?.pinned !== false) groups.push({ yaw: 0, pitch: 0, pinned: false, items: [] });
    return groups.map((g, i) => {
      const captions = said && i === groups.length - 1 ? project.captions : { ...project.captions, visible: false };
      drawOverlays(ctx, { ...project, overlays: g.items, captions }, t, { assets: this.assets!, inset: this.inset, tint: this.tint, layout: this.grid, shown, editing: NOBODY });
      return { tex: renderer.upload(i, ctx.canvas), rot: boardRotation(l, g.yaw, g.pitch) };
    });
  }
  /** Video kecil digambar di kanvas WebGL lalu disalin, supaya urutan tumpukannya dengan teks dan gambar tetap benar. */
  private inset = (o: VideoOverlay, w: number, h: number, t: number): HTMLCanvasElement | null => {
    this.bare = this.before === 'all';
    const c = this.content(o.id, { ...o, color: o.tone, censors: censorsFor(this.project!.clips, o.mediaId) }, o.in + (t - o.start) * o.speed, true);
    this.bare = false;
    if (!c.picture) return null;
    this.renderer!.inset(c, w, h, o.chroma);
    return this.renderer!.canvas;
  };

  private render(now: number, force = false) {
    const { renderer, project, overlayCtx } = this;
    if (!renderer || !project || !overlayCtx || !this.assets) return;
    this.dirty = false;
    const t = this.peekTime ?? this.time, { from, to, mix } = clipsAt(this.grid, t);
    if (this.minimap && to && (!this.playing || now - this.minimapAt > 160 || force)) this.drawMinimap(to, now);
    // Jangkar mengikuti frame yang tampil supaya tidak tertinggal dari gambarnya.
    const slot = to && this.sources.get(to.clip.id), shown = this.playing && to && slot && slot.frameTime >= 0 ? toTimelineTime(to, slot.frameTime) : t;
    const { look } = this;
    if (look) { overlayCtx.clearRect(0, 0, overlayCtx.canvas.width, overlayCtx.canvas.height); this.boxes = new Map(); }
    else {
      const mixed = needsBase(project.overlays, t), scenes = () => renderer.draw(from ? this.sceneFor(from, t) : null, to ? this.sceneFor(to, t) : null, mix, [], undefined);
      // Mode campuran memerlukan warna di bawahnya: gambar klipnya disalin dulu, baru dipakai lagi oleh video kecil.
      if (mixed) { scenes(); const c = (this.baseCtx ??= document.createElement('canvas').getContext('2d')!), { width, height } = renderer.canvas; if (c.canvas.width !== width || c.canvas.height !== height) { c.canvas.width = width; c.canvas.height = height; } c.drawImage(renderer.canvas, 0, 0); }
      this.boxes = drawOverlays(overlayCtx, project, t, { assets: this.assets, inset: this.inset, tint: this.tint, layout: this.grid, shown, editing: this.playing ? NOBODY : this.editing, base: mixed ? this.baseCtx!.canvas : null });
    }
    // Video kecil memakai kanvas utama sebagai tempat menggambar, jadi semua layar disiapkan sebelum frame utama.
    const boards = look ? this.boards(look, t, shown) : [];
    renderer.zebra = this.zebra;
    const draw = (bare: boolean, left?: number) => {
      this.bare = bare;
      // Trek video disembunyikan: hanya latarnya yang digambar, sama dengan ekspor.
      if (videoHidden(project)) renderer.draw(null, to ? { ...this.sceneFor(to, t), picture: null, wall: null } : null, mix, boards, look?.fov, left);
      else renderer.draw(from ? this.sceneFor(from, t) : null, to ? this.sceneFor(to, t) : null, mix, boards, look?.fov, left);
      this.bare = false;
    };
    draw(this.before === 'all');
    if (typeof this.before === 'number' && this.before > 0) draw(true, this.before);
    for (const fn of this.frameListeners) fn();
  }

  /** Cuplikan kecil frame sekarang dengan beberapa setelan warna; false bila klipnya sedang tidak tampil. `layer` = contoh untuk warna seluruh video ('master') atau satu grup. */
  swatches(clipId: string, items: { ctx: CanvasRenderingContext2D; grade: Grade; color: ColorPlus }[], layer?: string): boolean {
    const { from, to } = clipsAt(this.grid, this.time), p = [to, from].find((x) => x?.clip.id === clipId), { renderer } = this;
    const scene = p && renderer && this.assets ? this.sceneFor(p, this.time) : null;
    if (!renderer || !p || !scene?.picture) return false;
    const media = getMedia(p.clip.mediaId), { showMask } = this;
    this.showMask = null;
    for (const { ctx, grade, color } of items) {
      const w = Math.min(ctx.canvas.width, renderer.canvas.width), h = Math.min(ctx.canvas.height, renderer.canvas.height);
      // Contoh gaya klip hanya memperlihatkan gayanya: area dan warna seluruh video tidak ikut, tetapi rekaman log tetap diubah dulu.
      if (layer) this.trial = { group: layer === 'master' ? null : layer, grade, color };
      renderer.inset(layer ? this.sceneFor(p, this.time) : { ...scene, grade, paint: renderer.paint(toningOf({}, { color }, media), [], this.lutOf) }, w, h);
      this.trial = null;
      ctx.drawImage(renderer.canvas, 0, renderer.canvas.height - h, w, h, 0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    this.showMask = showMask;
    // Kanvas utama barusan dipakai menggambar cuplikan: kembalikan sebelum sempat terlihat.
    this.render(performance.now(), true);
    return true;
  }
  /** Warna rata-rata (0..1) di sekitar titik x,y (0..1 dari kiri atas), sebelum langkah warna `upTo`. Dipakai pipet. */
  sample(x: number, y: number, upTo: 'white' | number): [number, number, number] | null {
    const { renderer, before, showMask, zebra } = this;
    if (!renderer) return null;
    const { canvas } = renderer, n = 7, ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    ctx.canvas.width = n; ctx.canvas.height = n;
    this.probe = upTo; this.before = null; this.showMask = null; this.zebra = false;
    this.render(performance.now(), true);
    ctx.drawImage(canvas, clamp(Math.round(x * canvas.width) - 3, 0, canvas.width - n), clamp(Math.round(y * canvas.height) - 3, 0, canvas.height - n), n, n, 0, 0, n, n);
    Object.assign(this, { probe: null, before, showMask, zebra });
    this.render(performance.now(), true);
    const px = ctx.getImageData(0, 0, n, n).data, sum: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += px[i + k]! / 255 / (n * n);
    return sum;
  }

  /** Salin frame yang baru digambar (tanpa teks) ke kanvas lain; hanya sah di dalam onFrame. */
  copy(ctx: CanvasRenderingContext2D) { if (this.renderer) ctx.drawImage(this.renderer.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height); }

  private drawMinimap(p: PlacedClip, now: number) {
    const media = getMedia(p.clip.mediaId), slot = this.sources.get(p.clip.id);
    if (!this.minimap || !media?.is360 || !slot || slot.frameTime < 0) return;
    this.minimapAt = now;
    const out = this.minimap.canvas, main = this.renderer!.canvas;
    const w = Math.min(out.width, main.width), h = Math.min(out.height, main.height);
    const flat: CameraState = { yaw: 0, pitch: 0, roll: 0, fov: 90, lens: 0 };
    const motion = media.hasMotion ? this.assets!.motion(media.id) : null, { stabilization } = p.clip;
    this.renderer!.panorama(slot, viewRotation(flat, stabilization, motion, slot.frameTime, media.fps), steadyAt(stabilization, p.clip.stepDamping, motion, slot.frameTime, media.fps), w, h);
    this.minimap.drawImage(main, 0, main.height - h, w, h, 0, 0, out.width, out.height);
  }

  /** Ukuran kanvas overlay, satuan yang dipakai `boxes`. */
  get size() { const c = this.overlayCtx?.canvas; return { width: c?.width || 1, height: c?.height || 1 }; }
  /** Overlay teratas di titik (piksel kanvas overlay). */
  hit(x: number, y: number): string | null {
    let found: string | null = null;
    for (const [id, b] of this.boxes) {
      const c = Math.cos(b.turn * DEG), s = Math.sin(b.turn * DEG), dx = x - b.x - b.width / 2, dy = y - b.y - b.height / 2;
      if (Math.abs(dx * c + dy * s) <= b.width / 2 && Math.abs(dy * c - dx * s) <= b.height / 2) found = id;
    }
    return found;
  }
  imageSize(mediaId: string) {
    const a = this.assets?.image(mediaId);
    return a ? { width: a.width, height: a.height } : null;
  }
  /** Untuk diagnosis dan uji otomatis. */
  stats() {
    return {
      time: this.time, playing: this.playing, startPosition: this.startPosition,
      slots: (this.pool?.slots ?? []).map((s) => ({ clip: s.clipId, media: s.mediaId, frame: s.frameTime, el: s.el.currentTime, paused: s.el.paused, ready: s.el.readyState, rate: s.el.playbackRate })),
    };
  }
}

export const player = new Player();
