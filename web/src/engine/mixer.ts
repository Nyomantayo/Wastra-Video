/**
 * Suara preview. Campurannya dibuat di Web Worker dengan hitungan yang sama seperti ekspor (shared/mix.ts), lalu dijadwalkan di sini
 * tepat pada jam WebAudio. Jam timeline di player.ts mengikuti position(), jadi gambar dan suara tidak saling menjauh.
 */
import { create } from 'zustand';
import { lufs } from '../../../shared/dsp.ts';
import type { Project } from '../../../shared/project.ts';
import { hurried, soundsOf, type SoundPlan } from '../../../shared/sound.ts';
import { RATE } from '../../../shared/stretch.ts';
import { getMedia } from '../state/app.ts';
import { speechFor } from './speech.ts';
import { BLOCK, LAG, type FromWorker, type Level, type ToWorker } from './sound-protocol.ts';

/** detik yang disiapkan di depan, jeda saat susunan berubah di tengah pemutaran, dan lamanya pergantian */
const AHEAD = 0.9, SWAP = 0.1, FADE = 0.012;
interface Take { gen: number; gain: GainNode; /** waktu ctx saat timeline 0 dijadwalkan; null = belum mulai */ anchor: number | null; /** sampel pertama yang dibuat, dan batas yang sudah diminta */ from: number; want: number; blocks: { at: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }[]; nodes: Set<AudioBufferSourceNode>; late: number }
export interface MeterView { left: number; right: number; /** kenyaringan 3 detik terakhir */ lufs: number; /** puncak tertinggi 2 detik terakhir */ top: number }
export const useSoundError = create<{ message: string | null }>(() => ({ message: null }));

export class Mixer {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  /** volume dengar di aplikasi ini saja, tidak memengaruhi hasil ekspor */
  level = 1;
  /** saat merekam suara: semua bunyi proyek dimatikan supaya tidak masuk mikrofon */
  silent = false;
  private worker: Worker | null = null;
  private project: Project | null = null;
  private plan: SoundPlan | null = null;
  private planKey = '';
  private stale = true;
  private gen = 0;
  private live: Take | null = null;
  /** susunan baru yang masih dihitung; yang lama tetap terdengar sampai potongan pertamanya jadi */
  private next: Take | null = null;
  private levels: { at: number; level: Level }[] = [];
  private warmed = '';
  /** kecepatan putar preview (tombol L); susunannya dimampatkan, jadi tinggi nada suaranya tetap */
  private speed = 1;
  get rate() { return this.speed; }
  set rate(v: number) { if (v !== this.speed) { this.stop(); this.speed = v; this.stale = true; } }

  /** Harus dipanggil dari gestur pengguna (klik/tombol). */
  start(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: RATE });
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
  setProject(p: Project | null) { this.project = p; this.stale = true; }

  private post(m: ToWorker) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./sound.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    }
    this.worker.postMessage(m);
  }
  /** Susunan suara terbaru; true bila berbeda dari yang sedang diputar. */
  private refresh(): boolean {
    if (!this.project || !this.stale) return false;
    this.stale = false;
    const plan = hurried(soundsOf(this.project, getMedia, speechFor(this.project, () => { this.stale = true; })), this.speed), key = JSON.stringify(plan);
    if (key === this.planKey) return false;
    this.plan = plan; this.planKey = key;
    return true;
  }
  private stamps() { return Object.fromEntries([...new Set(this.plan!.sounds.map((s) => s.mediaId))].map((id) => [id, getMedia(id)?.createdAt ?? ''])); }

  private begin(t: number): Take {
    const gain = this.ctx!.createGain(), from = Math.max(0, Math.round(t * RATE)), want = from + Math.round(AHEAD * RATE);
    gain.gain.value = 0;
    gain.connect(this.master!);
    const take: Take = { gen: ++this.gen, gain, anchor: null, from, want, blocks: [], nodes: new Set(), late: 0 };
    this.post({ type: 'start', gen: take.gen, plan: this.plan!, at: from, until: want, stamps: this.stamps() });
    return take;
  }
  private drop(take: Take | null, at?: number) {
    if (!take || !this.ctx) return;
    const now = Math.max(this.ctx.currentTime, at ?? 0), g = take.gain.gain;
    g.cancelScheduledValues(now); g.setValueAtTime(at === undefined ? g.value : 1, now); g.linearRampToValueAtTime(0, now + FADE);
    for (const n of take.nodes) n.stop(now + FADE);
    setTimeout(() => take.gain.disconnect(), (now - this.ctx.currentTime + FADE) * 1000 + 100);
  }
  private receive(m: FromWorker) {
    const take = [this.next, this.live].find((x) => x?.gen === m.gen);
    if (!take) return;
    if (m.type === 'error') { console.warn('Suara preview:', m.message); useSoundError.setState({ message: m.message }); return; }
    if (useSoundError.getState().message) useSoundError.setState({ message: null });
    take.blocks.push({ at: m.at, left: m.left, right: m.right });
    this.levels = [...this.levels.filter((x) => x.at < take.from || x.at < m.at).slice(-60), { at: m.at, level: m.level }];
    if (take === this.next) this.swap();
    this.schedule(take);
  }
  /** Ganti ke susunan baru begitu potongan pertamanya jadi, dengan silang pendek di titik yang sama. */
  private swap() {
    const { next, live, ctx } = this;
    if (!next || !ctx || live?.anchor === null || !live) return;
    const at = Math.max(live.anchor! + next.from / RATE, ctx.currentTime + 0.01);
    this.drop(live, at);
    this.open(next, live.anchor!, at);
    this.live = next; this.next = null;
  }
  private open(take: Take, anchor: number, at: number) {
    take.anchor = anchor;
    take.gain.gain.setValueAtTime(0, at); take.gain.gain.linearRampToValueAtTime(1, at + FADE);
  }
  private schedule(take: Take) {
    const ctx = this.ctx!;
    if (take.anchor === null) return;
    for (const b of take.blocks.splice(0)) {
      const when = take.anchor + (b.at - LAG) / RATE, skip = Math.max(0, ctx.currentTime + 0.004 - when);
      if (skip >= BLOCK / RATE) { take.late++; continue; }
      const buffer = ctx.createBuffer(2, BLOCK, RATE), node = ctx.createBufferSource();
      buffer.copyToChannel(b.left, 0); buffer.copyToChannel(b.right, 1);
      node.buffer = buffer;
      node.connect(take.gain);
      node.start(when + skip, skip);
      take.nodes.add(node); take.late = 0;
      node.onended = () => take.nodes.delete(node);
    }
  }
  /** Jarak dari jadwal WebAudio sampai benar-benar terdengar (besar pada earphone Bluetooth). */
  private get latency() { const c = this.ctx!; return c.outputLatency || c.baseLatency || 0; }
  /** Detik timeline yang sedang terdengar; null = suara belum berjalan. */
  position(): number | null { const at = this.clock(); return at === null ? null : at * this.speed; }
  /** Sama, dalam detik susunan yang dimampatkan. */
  private clock(): number | null {
    const a = this.live?.anchor;
    return a === null || a === undefined || this.ctx?.state !== 'running' ? null : this.ctx.currentTime - this.latency - a;
  }

  /**
   * Dipanggil tiap frame saat memutar. `t` = detik timeline sekarang; `hold` = jam sedang menunggu video;
   * `jump` = playhead baru dipindahkan.
   */
  run(t: number, hold: boolean, jump: boolean) {
    const { ctx } = this;
    if (!ctx || !this.project || ctx.state !== 'running') return;
    t /= this.speed;
    const changed = this.refresh(), at = this.clock();
    if (!this.plan) return;
    if (this.live && (jump || hold && this.live.anchor !== null || at !== null && Math.abs(at - t) > 0.25 || this.live.late > 5)) {
      this.drop(this.live); if (this.next) this.drop(this.next);
      this.live = this.next = null;
    }
    if (!this.live) { this.live = this.begin(t); this.levels = []; }
    else if (this.live.anchor === null) { if (changed) { this.drop(this.live); this.live = this.begin(t); } }
    // Selama penggeser ditarik, perubahan berikutnya menunggu yang ini jadi dulu.
    else if (changed && !this.next) this.next = this.begin(t + SWAP);
    else if (changed) this.stale = true, this.planKey = '';
    const { live } = this;
    if (live.anchor === null && !hold && live.blocks.length) {
      const now = ctx.currentTime;
      this.open(live, now - t - this.latency, now + 0.004);
      this.schedule(live);
    }
    for (const take of [this.next, live]) if (take) {
      const want = Math.round((t + AHEAD) * RATE);
      if (want - take.want > BLOCK) { take.want = want; this.post({ type: 'want', gen: take.gen, until: want }); }
    }
  }
  /** Potongan pertama sudah siap, jadi suara bisa mulai bersama gambar. */
  get ready() { return !this.ctx || this.ctx.state !== 'running' || !this.live || this.live.anchor !== null || this.live.blocks.length > 0; }
  stop() {
    if (!this.live) return;
    this.drop(this.live); if (this.next) this.drop(this.next);
    this.live = this.next = null; this.levels = [];
    this.post({ type: 'stop' });
  }
  /** Saat berhenti: ambil dulu suara di sekitar playhead supaya tombol putar langsung berbunyi. */
  warm(t: number) {
    if (!this.project || this.live) return;
    this.rate = 1;
    this.refresh();
    const key = `${this.planKey.length}/${this.gen}/${Math.floor(t * 2)}`;
    if (!this.plan || key === this.warmed) return;
    this.warmed = key;
    this.post({ type: 'warm', plan: this.plan, at: Math.round(t * RATE), stamps: this.stamps() });
  }

  /** Level di titik yang sedang terdengar; null = tidak sedang memutar. */
  meter(): MeterView | null {
    const at = this.clock();
    if (at === null) return null;
    const s = at * RATE, near = this.levels.filter((x) => x.at <= s && x.at > s - 3 * RATE), last = near.at(-1);
    if (!last) return null;
    const k = Math.min(3, Math.floor((s - last.at) / (BLOCK / 4))), p = last.level.peaks;
    const recent = near.filter((x) => x.at > s - 2 * RATE), power = near.reduce((a, x) => a + x.level.power, 0) / near.length;
    return { left: p[Math.max(0, k) * 2]!, right: p[Math.max(0, k) * 2 + 1]!, lufs: lufs(power), top: Math.max(...recent.map((x) => Math.max(...x.level.peaks))) };
  }
  dispose() {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
    void this.ctx?.close();
    this.ctx = this.master = null;
    this.project = this.plan = null; this.planKey = ''; this.stale = true; this.warmed = '';
  }
}
