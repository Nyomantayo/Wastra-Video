/**
 * Alat suara: penyaring nada, gerbang derau, kompresor, de-esser, serak, gema, ruang, dan pan.
 * Ditulis dengan JavaScript biasa supaya preview (Web Worker) dan ekspor (Node) menjalankan hitungan yang sama persis.
 * Semua tahap mengubah PCM stereo f32 48 kHz di tempat dan menyimpan keadaannya sendiri di antara dua potongan.
 */
import type { AudioFx, Clip } from './project.ts';
import { RATE } from './stretch.ts';

export interface Block { run(pcm: Float32Array): void }
const db = (v: number) => 10 ** (v / 20);
/** Pengejar satu kutub: bagian selisih yang dikejar tiap sampel bila 63% tercapai dalam `ms`. */
const chase = (ms: number) => 1 - Math.exp(-1000 / (Math.max(0.01, ms) * RATE));

type Shape = 'low-pass' | 'high-pass' | 'peak' | 'low-shelf' | 'high-shelf';
/** Penyaring orde dua (rumus Audio EQ Cookbook, Robert Bristow-Johnson). */
export class Biquad implements Block {
  #c: [number, number, number, number, number];
  #s = new Float64Array(4);
  constructor(shape: Shape, hz: number, q = Math.SQRT1_2, gain = 0) {
    const w = (2 * Math.PI * Math.min(hz, RATE * 0.49)) / RATE, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), A = 10 ** (gain / 40), k = 2 * Math.sqrt(A) * alpha;
    let b: [number, number, number], a: [number, number, number];
    if (shape === 'low-pass') { b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]; a = [1 + alpha, -2 * cos, 1 - alpha]; }
    else if (shape === 'high-pass') { b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]; a = [1 + alpha, -2 * cos, 1 - alpha]; }
    else if (shape === 'peak') { b = [1 + alpha * A, -2 * cos, 1 - alpha * A]; a = [1 + alpha / A, -2 * cos, 1 - alpha / A]; }
    else {
      const s = shape === 'low-shelf' ? 1 : -1;
      b = [A * (A + 1 - s * (A - 1) * cos + k), 2 * s * A * (A - 1 - s * (A + 1) * cos), A * (A + 1 - s * (A - 1) * cos - k)];
      a = [A + 1 + s * (A - 1) * cos + k, -2 * s * (A - 1 + s * (A + 1) * cos), A + 1 + s * (A - 1) * cos - k];
    }
    this.#c = [b[0] / a[0], b[1] / a[0], b[2] / a[0], a[1] / a[0], a[2] / a[0]];
  }
  run(pcm: Float32Array): void {
    const [b0, b1, b2, a1, a2] = this.#c, s = this.#s;
    for (let ch = 0; ch < 2; ch++) {
      let z1 = s[ch * 2]!, z2 = s[ch * 2 + 1]!;
      for (let i = ch; i < pcm.length; i += 2) {
        const x = pcm[i]!, y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y;
        pcm[i] = y;
      }
      // Angka yang sangat kecil membuat prosesor melambat; dibulatkan ke nol.
      s[ch * 2] = Math.abs(z1) < 1e-20 ? 0 : z1; s[ch * 2 + 1] = Math.abs(z2) < 1e-20 ? 0 : z2;
    }
  }
}

export interface Squeeze { /** ambang, dB */ threshold: number; ratio: number; attack: number; release: number; /** dB */ makeup: number; /** lebar peralihan, dB */ knee?: number }
/** Kompresor dengan peralihan halus; kerasnya diukur dari rata-rata kuadrat kedua sisi. */
export class Compressor implements Block {
  #o: Squeeze; #level = 0; #up: number; #down: number; #makeup: number; #start: number;
  constructor(o: Squeeze) {
    this.#o = o;
    // Rata-rata kuadrat bergerak dua kali lebih cepat dalam dB, jadi waktunya dihitung dengan skala itu.
    this.#up = Math.min(1, 4000 / (o.attack * RATE)); this.#down = Math.min(1, 4000 / (o.release * RATE));
    this.#makeup = db(o.makeup); this.#start = 10 ** ((o.threshold - (o.knee ?? 9.03) / 2) / 10);
  }
  /** Pengurangan (dB, <= 0) untuk suara sekeras `level` dB. */
  #cut(level: number): number {
    const { threshold: T, ratio, knee = 9.03 } = this.#o, slope = 1 / ratio, a = T - knee / 2, b = T + knee / 2;
    if (level >= b) return (level - T) * (slope - 1);
    // Kurva derajat tiga yang menyambung mulus dari kemiringan 1 ke 1/ratio.
    const u = (level - a) / knee, end = T + (knee / 2) * slope, y = (2 * u ** 3 - 3 * u ** 2 + 1) * a + (u ** 3 - 2 * u ** 2 + u) * knee + (3 * u ** 2 - 2 * u ** 3) * end + (u ** 3 - u ** 2) * knee * slope;
    return y - level;
  }
  run(pcm: Float32Array): void {
    let level = this.#level;
    for (let i = 0; i < pcm.length; i += 2) {
      const m = (Math.abs(pcm[i]!) + Math.abs(pcm[i + 1]!)) / 2, p = m * m;
      level += (p - level) * (p > level ? this.#up : this.#down);
      const g = level > this.#start ? this.#makeup * db(this.#cut(10 * Math.log10(level))) : this.#makeup;
      pcm[i]! *= g; pcm[i + 1]! *= g;
    }
    this.#level = level < 1e-20 ? 0 : level;
  }
}

/** Menyenyapkan jeda: suara di bawah ambang dikecilkan, dibuka lagi dalam beberapa milidetik saat ucapan mulai. */
class Gate implements Block {
  #open: number; #shut: number; #floor: number; #env = 0; #gain = 1; #hold = 0;
  #fall = chase(60); #up = chase(3); #down = chase(110);
  constructor(amount: number) { this.#open = db(-62 + 32 * amount); this.#shut = this.#open * 0.5; this.#floor = db(-8 - 24 * amount); }
  run(pcm: Float32Array): void {
    for (let i = 0; i < pcm.length; i += 2) {
      const x = Math.max(Math.abs(pcm[i]!), Math.abs(pcm[i + 1]!));
      this.#env = x > this.#env ? x : this.#env + (x - this.#env) * this.#fall;
      if (this.#env > this.#open) this.#hold = 0.15 * RATE; else if (this.#env < this.#shut && this.#hold > 0) this.#hold--;
      const want = this.#hold > 0 ? 1 : this.#floor;
      this.#gain += (want - this.#gain) * (want > this.#gain ? this.#up : this.#down);
      pcm[i]! *= this.#gain; pcm[i + 1]! *= this.#gain;
    }
  }
}

/** Mengecilkan nada tinggi hanya saat desis "s" lebih menonjol dari suara lainnya. */
class DeEsser implements Block {
  #limit: number; #most: number; #high = new Biquad('high-pass', 5200); #hiss = 0; #all = 0; #gain = 1;
  #fast = chase(1); #slow = chase(45);
  constructor(amount: number) { this.#limit = 0.75 - 0.5 * amount; this.#most = db(-16 * amount); }
  run(pcm: Float32Array): void {
    const top = pcm.slice();
    this.#high.run(top);
    for (let i = 0; i < pcm.length; i += 2) {
      const h = top[i]! ** 2 + top[i + 1]! ** 2, a = pcm[i]! ** 2 + pcm[i + 1]! ** 2;
      this.#hiss += (h - this.#hiss) * (h > this.#hiss ? this.#fast : this.#slow);
      this.#all += (a - this.#all) * (a > this.#all ? this.#fast : this.#slow);
      const share = Math.sqrt(this.#hiss / (this.#all + 1e-9)), want = share > this.#limit ? Math.max(this.#most, (this.#limit / share) ** 3) : 1;
      this.#gain += (want - this.#gain) * (want < this.#gain ? this.#fast : this.#slow);
      const cut = 1 - this.#gain;
      pcm[i]! -= top[i]! * cut; pcm[i + 1]! -= top[i + 1]! * cut;
    }
    if (this.#all < 1e-20) this.#all = this.#hiss = 0;
  }
}

class Drive implements Block {
  #k: number; #out: number;
  constructor(amount: number) { this.#k = 1 + 14 * amount * amount; this.#out = this.#k ** -0.72; }
  run(pcm: Float32Array): void { for (let i = 0; i < pcm.length; i++) pcm[i] = Math.tanh(pcm[i]! * this.#k) * this.#out; }
}

/** Menggeser suara ke satu sisi. Isi sisi yang mengecil dipindahkan, bukan dibuang, dan kerasnya tetap. */
class Pan implements Block {
  #p: number;
  constructor(p: number) { this.#p = p; }
  run(pcm: Float32Array): void {
    const p = Math.abs(this.#p), near = this.#p > 0 ? 1 : 0, far = 1 - near, keep = Math.cos((p * Math.PI) / 2), own = 1 - (1 - Math.SQRT1_2) * p, move = Math.SQRT1_2 * p;
    for (let i = 0; i < pcm.length; i += 2) { const f = pcm[i + far]!, n = pcm[i + near]!; pcm[i + near] = n * own + f * move; pcm[i + far] = f * keep; }
  }
}

const ECHO = 0.32;
/** Gema berulang yang makin pelan dan makin redup. */
class Echo implements Block {
  #buf = new Float32Array(Math.round(ECHO * RATE) * 2); #at = 0; #soft = [0, 0]; #amount: number;
  constructor(amount: number) { this.#amount = amount; }
  run(pcm: Float32Array): void {
    const k = chase(0.05), back = 0.25 + 0.3 * this.#amount, wet = 0.75 * this.#amount;
    for (let i = 0; i < pcm.length; i++) {
      const ch = i & 1, old = this.#buf[this.#at]!, low = (this.#soft[ch]! += (old - this.#soft[ch]!) * k);
      this.#buf[this.#at] = pcm[i]! + low * back;
      pcm[i]! += low * wet;
      this.#at = (this.#at + 1) % this.#buf.length;
    }
  }
}

const LINES = [1123, 1327, 1531, 1787, 1987, 2213, 2477, 2719];
const lasts = (size: number) => 0.35 + 2.6 * size * size;
/** Pantulan ruangan: delapan jalur tunda yang saling bertukar (feedback delay network). */
class Room implements Block {
  #lines: Float32Array[]; #at = new Uint32Array(8); #gain: Float64Array; #soft = new Float64Array(8); #damp: number; #wet: number; #dry: number; #pre: Float32Array; #p = 0;
  constructor(amount: number, size: number) {
    const scale = 0.45 + 1.15 * size, last = lasts(size);
    this.#lines = LINES.map((n) => new Float32Array(Math.round(n * scale)));
    this.#gain = Float64Array.from(this.#lines, (l) => 10 ** ((-3 * l.length) / (RATE * last)));
    this.#damp = chase(0.018 + 0.03 * size);
    this.#pre = new Float32Array(Math.round((0.004 + 0.024 * size) * RATE) * 2);
    // Makin lama gaungnya makin banyak pantulan yang menumpuk; dinormalkan supaya ukuran ruang tidak mengubah kerasnya.
    const power = this.#gain.reduce((s, g) => s + g * g, 0) / 8;
    this.#wet = amount * 0.72 * Math.sqrt(1 - power); this.#dry = 1 - 0.3 * amount;
  }
  run(pcm: Float32Array): void {
    const L = this.#lines, at = this.#at, out = new Float64Array(8);
    for (let i = 0; i < pcm.length; i += 2) {
      const l = this.#pre[this.#p]!, r = this.#pre[this.#p + 1]!;
      this.#pre[this.#p] = pcm[i]!; this.#pre[this.#p + 1] = pcm[i + 1]!;
      this.#p = (this.#p + 2) % this.#pre.length;
      let sum = 0;
      for (let k = 0; k < 8; k++) { const v = L[k]![at[k]!]!; this.#soft[k]! += (v - this.#soft[k]!) * this.#damp; sum += out[k] = this.#soft[k]! * this.#gain[k]!; }
      sum /= 4;
      for (let k = 0; k < 8; k++) { L[k]![at[k]!] = out[k]! - sum + (k & 1 ? r : l) * 0.5; at[k] = at[k]! + 1 === L[k]!.length ? 0 : at[k]! + 1; }
      pcm[i] = pcm[i]! * this.#dry + (out[0]! - out[2]! + out[4]! - out[7]!) * this.#wet;
      pcm[i + 1] = pcm[i + 1]! * this.#dry + (out[1]! - out[3]! + out[5]! - out[6]!) * this.#wet;
    }
    for (let k = 0; k < 8; k++) if (Math.abs(this.#soft[k]!) < 1e-20) this.#soft[k] = 0;
  }
}

/** Saringan sebelum dan sesudah pembersih derau (shared/denoise.ts). */
export const BEFORE_CLEAN = { voice: () => [new Biquad('high-pass', 80)], wind: () => [new Biquad('high-pass', 100)] };
export const AFTER_CLEAN = { voice: () => [new Biquad('peak', 260, 1, -2), new Biquad('peak', 3200, 0.8, 3), new Compressor({ threshold: -20, ratio: 2, attack: 10, release: 200, makeup: 20 * Math.log10(1.3) })], wind: () => [] as Block[] };

const steep = (shape: 'low-pass' | 'high-pass', hz: number) => [new Biquad(shape, hz, 0.5412), new Biquad(shape, hz, 1.3066)];
/** Tahap sebelum volume: nada, kejernihan, dan keras-pelan. */
export function toneOf(fx: AudioFx): Block[] {
  const out: Block[] = [];
  if (fx.lowCut > 0) out.push(...steep('high-pass', fx.lowCut));
  if (fx.gate > 0) out.push(new Gate(fx.gate));
  if (fx.bass) out.push(new Biquad('low-shelf', 130, 0.7, fx.bass));
  if (fx.mid) out.push(new Biquad('peak', 1200, 0.7, fx.mid));
  if (fx.treble) out.push(new Biquad('high-shelf', 5500, 0.7, fx.treble));
  if (fx.deess > 0) out.push(new DeEsser(fx.deess));
  if (fx.compress > 0) { const threshold = -14 - 16 * fx.compress, ratio = 1.6 + 3.4 * fx.compress; out.push(new Compressor({ threshold, ratio, attack: 8, release: 180, makeup: -threshold * (1 - 1 / ratio) * 0.42 })); }
  if (fx.drive > 0) out.push(new Drive(fx.drive));
  if (fx.highCut > 0 && fx.highCut < 20000) out.push(...steep('low-pass', fx.highCut));
  if (fx.pan) out.push(new Pan(fx.pan));
  return out;
}
/** Tahap sesudah volume: gemanya tetap terdengar walaupun bunyi aslinya sudah berhenti. */
export function spaceOf(fx: AudioFx): Block[] {
  return [...(fx.echo > 0 ? [new Echo(fx.echo)] : []), ...(fx.room > 0 ? [new Room(fx.room, fx.roomSize)] : [])];
}
/** Lamanya gema sesudah bunyi berakhir, detik. */
export const tailOf = (fx: AudioFx) => Math.max(fx.echo > 0 ? 2.2 : 0, fx.room > 0 ? lasts(fx.roomSize) : 0);
/** Tahap yang perlu mendengar sedikit sebelumnya supaya keadaannya benar saat mulai dari tengah, detik. */
export const warmOf = (fx: AudioFx, enhance: Clip['audioEnhance']) => Math.max(enhance === 'none' ? 0 : 1.5, fx.compress > 0 || fx.gate > 0 || fx.deess > 0 ? 0.6 : 0, fx.lowCut > 0 || fx.bass ? 0.1 : 0, Math.min(2.2, tailOf(fx)));

/** Preset sekali klik; semuanya hanya kumpulan nilai, jadi tetap bisa disetel lagi. */
export const SOUND_PRESETS: Record<string, { label: string; hint: string; fx: Partial<AudioFx>; enhance?: Clip['audioEnhance'] }> = {
  asli: { label: 'Asli', hint: 'Tanpa perubahan', fx: {}, enhance: 'none' },
  podcast: { label: 'Podcast jernih', hint: 'Suara bersih, rata, dan jelas', fx: { lowCut: 80, bass: 1.5, mid: 1, treble: 2.5, compress: 0.5, deess: 0.4 }, enhance: 'voice' },
  tebal: { label: 'Suara tebal', hint: 'Lebih berat dan dekat, seperti penyiar', fx: { lowCut: 60, bass: 5, mid: -1.5, treble: 1.5, compress: 0.65, deess: 0.4 } },
  lembut: { label: 'Lembut', hint: 'Hangat dan tidak menusuk telinga', fx: { lowCut: 70, bass: 2, treble: -4, compress: 0.3, deess: 0.5 } },
  telepon: { label: 'Telepon', hint: 'Seperti menelepon', fx: { lowCut: 350, highCut: 3300, mid: 4, compress: 0.7, drive: 0.35 } },
  radio: { label: 'Radio lama', hint: 'Serak dan sempit', fx: { lowCut: 250, highCut: 4500, mid: 5, compress: 0.9, drive: 0.75 } },
  kamar: { label: 'Kamar', hint: 'Pantulan ruangan kecil', fx: { room: 0.35, roomSize: 0.2 } },
  aula: { label: 'Aula', hint: 'Bergaung seperti di gedung besar', fx: { room: 0.6, roomSize: 0.85, lowCut: 90 } },
  gua: { label: 'Gema', hint: 'Suara berulang makin pelan', fx: { echo: 0.6, room: 0.25, roomSize: 0.7 } },
  tetangga: { label: 'Balik dinding', hint: 'Teredam, seperti dari ruangan sebelah', fx: { highCut: 700, bass: 2, room: 0.15, roomSize: 0.3 } },
  raksasa: { label: 'Raksasa', hint: 'Suara sangat rendah', fx: { pitch: -5, bass: 4, compress: 0.4 } },
  tupai: { label: 'Tupai', hint: 'Suara sangat tinggi', fx: { pitch: 7, bass: -2 } },
};

// ---------- kenyaringan ----------
/** Saringan pendengaran BS.1770 untuk 48 kHz: rak nada tinggi lalu potong rendah. */
class Hearing implements Block {
  #z = new Float64Array(8);
  run(pcm: Float32Array): void {
    const z = this.#z;
    for (let ch = 0; ch < 2; ch++) {
      const o = ch * 4;
      let a = z[o]!, b = z[o + 1]!, c = z[o + 2]!, d = z[o + 3]!;
      for (let i = ch; i < pcm.length; i += 2) {
        const x = pcm[i]!, y = 1.53512485958697 * x + a;
        a = -2.69169618940638 * x + 1.69065929318241 * y + b; b = 1.19839281085285 * x - 0.73248077421585 * y;
        const w = y + c;
        c = -2 * y + 1.99004745483398 * w + d; d = y - 0.99007225036621 * w;
        pcm[i] = w;
      }
      z[o] = a; z[o + 1] = b; z[o + 2] = c; z[o + 3] = d;
    }
  }
}
const STEP = RATE / 10;
export const lufs = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity);
/** Mengukur kenyaringan (LUFS) sambil jalan; `steps` = rata-rata kuadrat tiap 100 ms. */
export class LoudnessMeter {
  readonly steps: number[] = [];
  peak = 0;
  #hear = new Hearing(); #sum = 0; #n = 0;
  push(pcm: Float32Array): void {
    for (let i = 0; i < pcm.length; i++) { const v = Math.abs(pcm[i]!); if (v > this.peak) this.peak = v; }
    const x = pcm.slice();
    this.#hear.run(x);
    for (let i = 0; i < x.length; i += 2) {
      this.#sum += x[i]! ** 2 + x[i + 1]! ** 2;
      if (++this.#n === STEP) { this.steps.push(this.#sum / STEP); this.#sum = 0; this.#n = 0; }
    }
  }
  /** Rata-rata seluruhnya dengan dua gerbang BS.1770: jeda sunyi tidak ikut dihitung. */
  integrated(): number {
    const blocks: number[] = [];
    for (let i = 3; i < this.steps.length; i++) blocks.push((this.steps[i - 3]! + this.steps[i - 2]! + this.steps[i - 1]! + this.steps[i]!) / 4);
    // Bunyi yang lebih pendek dari 0,4 detik tetap punya ukuran.
    if (!blocks.length && this.#n + this.steps.length > 0) blocks.push((this.steps.reduce((a, b) => a + b * STEP, 0) + this.#sum) / (this.steps.length * STEP + this.#n));
    const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length), loud = blocks.filter((p) => lufs(p) > -70);
    return lufs(mean(loud.filter((p) => lufs(p) > lufs(mean(loud)) - 10)));
  }
}

/** Penahan puncak untuk preview: di bawah 0 dB tidak menyentuh apa pun, di atasnya mengecilkan sesaat sebelum puncaknya tiba. */
export class SafetyLimiter implements Block {
  #wait = new Float32Array(240 * 2); #at = 0; #gain = 1; #hold = 0; #back = chase(80); #want = 1;
  run(pcm: Float32Array): void {
    const w = this.#wait, drop = 1 / 120;
    for (let i = 0; i < pcm.length; i += 2) {
      const l = pcm[i]!, r = pcm[i + 1]!, top = Math.max(Math.abs(l), Math.abs(r)), need = top > 0.98 ? 0.98 / top : 1;
      if (need <= this.#want) { this.#want = need; this.#hold = 480; } else if (this.#hold > 0) this.#hold--; else this.#want += (1 - this.#want) * this.#back;
      this.#gain = this.#gain > this.#want ? Math.max(this.#want, this.#gain - drop) : this.#want;
      pcm[i] = Math.max(-1, Math.min(1, w[this.#at]! * this.#gain)); pcm[i + 1] = Math.max(-1, Math.min(1, w[this.#at + 1]! * this.#gain));
      w[this.#at] = l; w[this.#at + 1] = r;
      this.#at = (this.#at + 2) % w.length;
    }
  }
}
