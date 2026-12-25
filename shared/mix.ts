/**
 * Pencampur suara: mengubah susunan dari shared/sound.ts menjadi PCM stereo f32 48 kHz, dimulai dari titik mana pun.
 * Preview menjalankannya di Web Worker dan ekspor di Node; bedanya hanya dari mana PCM rekamannya dibaca.
 * Urutan tiap bunyi: jalur dicampur -> pembersih derau -> kecepatan & nada -> alat suara -> volume -> gema -> ducking.
 */
import { AFTER_CLEAN, BEFORE_CLEAN, spaceOf, tailOf, toneOf, warmOf, type Block } from './dsp.ts';
import { DENOISE, Denoiser } from './denoise.ts';
import { duckAt, heardAt, levelAt, type Duck, type Sound, type SoundPlan } from './sound.ts';
import { HOP as WINDOW, RATE, Resampler, Stretcher } from './stretch.ts';
import { sourceAt } from './timeline.ts';

/** Pembaca PCM sebuah jalur rekaman. Mengembalikan tepat `count` sampel stereo; di luar rekaman = sunyi. */
export interface PcmReader { read(mediaId: string, track: number, from: number, count: number): Promise<Float32Array> }

/** Volume dihitung tiap GRID sampel lalu ditarik garis lurus di antaranya. Kisinya mutlak supaya hasilnya tidak bergantung titik mulai. */
const GRID = 64, READ = 9600;
/** Mulai di awal kisi, karena garis volumenya sudah naik sejak sana; kalau tidak, silang di potongan tidak genap 1. */
const firstOf = (s: Sound) => Math.floor((s.from * RATE) / GRID) * GRID;
const paced = (s: Sound) => s.course.speedCurve.length > 0 || Math.abs(s.course.speed - 1) > 1e-6;

/** Antrean PCM keluaran sebuah bunyi. */
class Queue {
  #list: Float32Array[] = []; #head = 0; size = 0;
  push(pcm: Float32Array) { if (pcm.length) { this.#list.push(pcm); this.size += pcm.length / 2; } }
  take(count: number): Float32Array {
    const out = new Float32Array(count * 2);
    for (let at = 0; at < out.length;) {
      const first = this.#list[0]!, n = Math.min(out.length - at, first.length - this.#head);
      out.set(first.subarray(this.#head, this.#head + n), at);
      at += n; this.#head += n;
      if (this.#head === first.length) { this.#list.shift(); this.#head = 0; }
    }
    this.size -= count;
    return out;
  }
}

class Runner {
  readonly sound: Sound;
  /** sampel timeline setelah gemanya habis */
  readonly end: number;
  /** sampel timeline pertama yang belum diambil, dan sampel sumber pertama yang belum dibaca */
  #at: number; #src: number;
  #reader: PcmReader;
  #queue = new Queue();
  #feed: (pcm: Float32Array) => void;
  #tone: Block[]; #space: Block[];

  constructor(s: Sound, from: number, reader: PcmReader) {
    const { fx, enhance, course } = s, ratio = 2 ** (fx.pitch / 12), stretch = paced(s) || Math.abs(ratio - 1) > 1e-6;
    this.sound = s; this.#reader = reader;
    this.end = Math.ceil((s.to + tailOf(fx)) * RATE);
    // Mulai sedikit lebih awal supaya pembersih, kompresor, dan gema sudah berada di keadaan yang benar.
    // Pemanasan tidak boleh berisi sunyi sebelum rekaman dimulai: pembersih akan mengira rekamannya tanpa derau.
    const begin = Math.max(from, firstOf(s)), zero = s.loop ? -Infinity : Math.ceil(heardAt(s, 0) * RATE);
    // Pembersih mengenali derau dari 1,7 dtk terakhir; mulai dari tengah harus mendengar semuanya dulu.
    const warm = Math.max(stretch ? 0.6 : 0, warmOf(fx, enhance)) + (enhance !== 'none' && from > firstOf(s) ? 1 : 0);
    this.#at = Math.min(begin, Math.max(zero, begin - Math.ceil(warm * RATE)));
    // Jendela pengubah kecepatan selalu jatuh di kisi yang sama, jadi memutar dari tengah menghasilkan gelombang yang sama dengan dari awal.
    const grid = Math.round(s.start * RATE), step = WINDOW / ratio, snap = grid + Math.ceil((this.#at - grid) / step) * step;
    let phase = 0, since = this.#at / RATE - s.start;
    if (stretch && Math.ceil(snap) <= begin) { this.#at = Math.ceil(snap - 1e-6); phase = Math.max(0, this.#at - snap) * ratio; since = snap / RATE - s.start; }
    this.#src = stretch ? Math.round(course.in * RATE) + Math.round((sourceAt(course, since) - course.in) * RATE) : this.#at + Math.round((course.in - s.start) * RATE);
    this.#tone = [...(enhance === 'none' ? [] : AFTER_CLEAN[enhance]()), ...toneOf(fx)];
    this.#space = spaceOf(fx);

    let next = (pcm: Float32Array) => this.#queue.push(pcm);
    if (stretch) {
      const turn = Math.abs(ratio - 1) > 1e-6 ? new Resampler(ratio, next, phase) : null;
      const pace = new Stretcher({ ...course, out: Infinity }, turn ? (pcm) => turn.push(pcm) : next, ratio, since);
      next = (pcm) => pace.push(pcm);
    }
    if (enhance !== 'none') {
      const before = BEFORE_CLEAN[enhance](), clean = new Denoiser(DENOISE[enhance], next);
      next = (pcm) => { for (const b of before) b.run(pcm); clean.push(pcm); };
    }
    this.#feed = next;
  }

  async #source(from: number, count: number): Promise<Float32Array> {
    const s = this.sound, size = Math.max(1, Math.round(s.length * RATE)), out = new Float32Array(count * 2);
    for (let i = 0; i < count;) {
      let at = from + i, n = count - i;
      if (s.loop) { at = ((at % size) + size) % size; n = Math.min(n, size - at); }
      else if (at < 0) { i += Math.min(n, -at); continue; }
      else if (at >= size) break;
      else n = Math.min(n, size - at);
      const parts = await Promise.all(s.mix.map((v, track) => (v > 0 ? this.#reader.read(s.mediaId, track, at, n) : null)));
      parts.forEach((pcm, track) => { if (!pcm) return; const v = s.mix[track]!; for (let k = 0, o = i * 2; k < pcm.length; k++) out[o + k]! += pcm[k]! * v; });
      i += n;
    }
    return out;
  }
  /** Siapkan sampai sampel timeline `until`. Sesudah bunyinya selesai hanya gemanya yang dijalankan. */
  async fill(until: number): Promise<void> {
    const need = Math.min(until, Math.ceil(this.sound.to * RATE) + GRID) - this.#at;
    while (this.#queue.size < need) {
      const pcm = await this.#source(this.#src, READ);
      this.#src += READ;
      this.#feed(pcm);
    }
  }
  /** Tambahkan bunyi ini ke `out`, yang dimulai di sampel timeline `from`. */
  add(out: Float32Array, from: number, duck: Duck | null): void {
    const until = from + out.length / 2, count = until - this.#at;
    if (count <= 0) return;
    const have = Math.min(count, this.#queue.size), pcm = have === count ? this.#queue.take(count) : new Float32Array(count * 2);
    if (have < count) pcm.set(this.#queue.take(have));
    for (const b of this.#tone) b.run(pcm);
    this.#shape(pcm, (t) => levelAt(this.sound, t));
    for (const b of this.#space) b.run(pcm);
    if (duck && this.sound.group !== 'voice') this.#shape(pcm, (t) => duckAt(duck, this.sound.group, t));
    // Bagian sebelum `from` hanya pemanasan; bunyi yang baru mulai di tengah potongan tidak punya pemanasan yang perlu dibuang.
    const skip = Math.max(0, from - this.#at), put = Math.max(0, this.#at - from);
    for (let i = skip * 2, o = put * 2; i < pcm.length; i++, o++) out[o]! += pcm[i]!;
    this.#at = until;
  }
  #shape(pcm: Float32Array, gain: (t: number) => number): void {
    const count = pcm.length / 2;
    let i = 0, cell = Math.floor(this.#at / GRID), a = gain((cell * GRID) / RATE);
    while (i < count) {
      const b = gain(((cell + 1) * GRID) / RATE), stop = Math.min(count, (cell + 1) * GRID - this.#at), step = (b - a) / GRID;
      for (let g = a + (this.#at + i - cell * GRID) * step; i < stop; i++, g += step) { pcm[i * 2]! *= g; pcm[i * 2 + 1]! *= g; }
      cell++; a = b;
    }
  }
}

export class Mixdown {
  #plan: SoundPlan; #reader: PcmReader; #wait: Sound[]; #live: Runner[] = [];
  /** sampel timeline berikutnya */
  at: number;
  constructor(plan: SoundPlan, reader: PcmReader, at = 0) {
    this.#plan = plan; this.#reader = reader; this.at = at;
    this.#wait = plan.sounds.filter((s) => (s.to + tailOf(s.fx)) * RATE > at).sort((a, b) => a.from - b.from);
  }
  /** `count` sampel berikutnya, belum dibatasi: jumlah beberapa bunyi boleh melewati 0 dB. */
  async next(count: number): Promise<Float32Array> {
    const from = this.at, until = from + count, out = new Float32Array(count * 2);
    this.at = until;
    while (this.#wait.length && firstOf(this.#wait[0]!) < until) this.#live.push(new Runner(this.#wait.shift()!, from, this.#reader));
    await Promise.all(this.#live.map((r) => r.fill(until)));
    for (const r of this.#live) r.add(out, from, this.#plan.duck);
    this.#live = this.#live.filter((r) => r.end > until);
    const stop = Math.round(this.#plan.duration * RATE) - from;
    if (stop < count) out.fill(0, Math.max(0, stop) * 2);
    return out;
  }
}
