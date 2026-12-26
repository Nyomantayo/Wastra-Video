/**
 * Jam rekaman. Gambar dan suara datang dari perangkat yang berbeda dengan jeda yang berbeda; semuanya dipasang menurut saat
 * terekamnya, bukan saat sampainya. Bagian ini tidak menyentuh browser supaya bisa diuji sendiri.
 */

/** Bagian waktu nyata yang ikut direkam; selama dijeda, waktu rekaman berhenti. Semua dalam detik. */
export class RecTimeline {
  private parts: { from: number; to: number; at: number }[] = [];

  start(now: number) { if (!this.running) this.parts.push({ from: now, to: Infinity, at: this.length(now) }); }
  pause(now: number) { const p = this.parts.at(-1); if (p && this.running) p.to = Math.max(p.from, now); }
  get running() { return this.parts.at(-1)?.to === Infinity; }
  get started() { return this.parts.length > 0; }
  /** Panjang rekaman sampai saat ini. */
  length(now: number): number {
    const p = this.parts.at(-1);
    return p ? p.at + Math.max(0, Math.min(p.to, now) - p.from) : 0;
  }
  /** Letak suatu saat di dalam rekaman; null bila saat itu tidak ikut terekam. */
  at(t: number): number | null {
    const p = this.parts.findLast((x) => t >= x.from);
    return p && t < p.to ? p.at + t - p.from : null;
  }
  /** Bagian dari [t, t + length) yang ikut terekam: `skip` detik pertama dibuang, lalu `take` detik dipakai mulai letak `at`. */
  overlap(t: number, length: number): { skip: number; take: number; at: number }[] {
    return this.parts.flatMap((p) => {
      const a = Math.max(t, p.from), b = Math.min(t + length, p.to);
      return b > a ? [{ skip: a - t, take: b - a, at: p.at + a - p.from }] : [];
    });
  }
}

/**
 * Jam milik sebuah sumber ke jam halaman. Suara memakai jam yang sama; waktu gambar dihitung sejak komputer menyala.
 * Selisihnya ditaksir dari kiriman yang paling cepat sampai, dan dipakai bersama oleh semua sumber gambar.
 */
export class SourceClock {
  private offset = Infinity;
  seen(stamp: number, now: number) { this.offset = Math.min(this.offset, Math.abs(now - stamp) < 1 ? 0 : now - stamp); }
  toPage(stamp: number) { return stamp + this.offset; }
}

/**
 * Jam suara. Suara dicap dengan jam konteks yang menerimanya, dan kiriman pertama bisa masih memakai jam halaman padahal sisanya
 * memakai jam worker. Jadi tiap kiriman dicocokkan sendiri; `shift` = selisih jam halaman ke jam worker.
 */
export class AudioClock {
  private other = new SourceClock();
  private shift: number;
  constructor(shift: number) { this.shift = shift; }
  toPage(stamp: number, now: number) {
    const moved = stamp + this.shift, near = Math.abs(now - stamp) <= Math.abs(now - moved) ? stamp : moved;
    if (Math.abs(now - near) < 20) return near;
    this.other.seen(stamp, now);
    return this.other.toPage(stamp);
  }
}

/** Laju frame tetap: tiap kotak waktu berisi gambar terakhir yang sudah ada saat itu, jadi layar yang diam pun tetap terisi. */
export class FrameGrid<F> {
  /** nomor kotak berikutnya yang belum terisi */
  next = 0;
  private held: F | null = null;
  private fps: number;
  private emit: (frame: F, n: number) => void;
  private drop: (frame: F) => void;

  constructor(fps: number, emit: (frame: F, n: number) => void, drop: (frame: F) => void) { this.fps = fps; this.emit = emit; this.drop = drop; }
  get ready() { return this.held !== null; }
  /** at = letak di rekaman; null = belum atau sedang tidak merekam, gambarnya disimpan untuk kotak berikutnya. */
  put(frame: F, at: number | null) {
    if (at !== null && this.held) this.fill(Math.round(at * this.fps) / this.fps);
    if (this.held) this.drop(this.held);
    this.held = frame;
  }
  /** Isi semua kotak sebelum detik `until` dengan gambar yang sedang dipegang. */
  fill(until: number) {
    const end = Math.round(until * this.fps);
    if (!this.held) return;
    while (this.next < end) this.emit(this.held, this.next++);
  }
  close() { if (this.held) this.drop(this.held); this.held = null; }
}

/** Selisih yang dianggap suara terputus; di bawahnya hanya beda laju jam mikrofon dan jam komputer. */
const GAP = 0.08;
/**
 * Suara tanpa celah yang tetap menempel pada jam rekaman. Jam mikrofon bisa meleset beberapa puluh milidetik per jam;
 * selisih itu dibayar satu sampel demi satu sampel supaya tidak terdengar.
 */
export class SteadyAudio {
  /** sampel per saluran yang sudah ditulis; saat `write` dipanggil, ini letak awal potongannya */
  written = 0;
  private drift = 0;
  private fixing = false;
  private last: number[];
  private rate: number;
  private channels: number;
  private write: (pcm: Int16Array) => void;

  constructor(rate: number, channels: number, write: (pcm: Int16Array) => void) {
    this.rate = rate; this.channels = channels; this.write = write;
    this.last = new Array<number>(channels).fill(0);
  }
  /** planes = satu larik per saluran, at = letak sampel pertamanya di rekaman (detik). */
  push(planes: readonly Float32Array[], at: number) {
    let n = planes[0]!.length, from = 0;
    if (!n) return;
    let late = at * this.rate - this.written;
    if (!this.written || late > GAP * this.rate) { this.silence(Math.round(late)); late = this.drift = 0; }
    else if (late < -GAP * this.rate) { from = Math.min(n, Math.round(-late)); n -= from; late = this.drift = 0; if (!n) return; }
    this.drift += (late - this.drift) * 0.02;
    const ms = this.rate / 1000;
    this.fixing = Math.abs(this.drift) > (this.fixing ? 0.3 : 2) * ms;
    const m = n + (this.fixing && n > 8 ? Math.sign(this.drift) : 0), out = new Int16Array(m * this.channels), step = n / m;
    for (let c = 0; c < this.channels; c++) {
      const src = planes[Math.min(c, planes.length - 1)]!, before = this.last[c]!;
      for (let i = 0; i < m; i++) {
        const x = (i + 1) * step - 1, k = Math.floor(x), a = k < 0 ? before : src[from + k]!, b = src[from + Math.min(n - 1, k + 1)]!;
        out[i * this.channels + c] = Math.round(Math.max(-1, Math.min(1, a + (b - a) * (x - k))) * 32767);
      }
      this.last[c] = src[from + n - 1]!;
    }
    // Yang sudah dibayar tidak dihitung lagi oleh rata-ratanya.
    this.drift -= m - n;
    this.write(out);
    this.written += m;
  }
  silence(samples: number) {
    for (let left = samples; left > 0; left -= this.rate) {
      const n = Math.min(left, this.rate);
      this.write(new Int16Array(n * this.channels));
      this.written += n;
    }
  }
  /** Panjangnya disamakan dengan gambar: yang kurang diisi hening. */
  finish(seconds: number) { this.silence(Math.round(seconds * this.rate) - this.written); }
}
