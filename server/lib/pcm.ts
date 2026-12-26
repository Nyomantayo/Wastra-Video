/**
 * Membaca suara rekaman sebagai PCM stereo f32 48 kHz dari titik mana pun, tepat per sampel.
 * Satu proses FFmpeg dibiarkan membaca maju selama permintaannya berurutan, karena membuka file baru tiap potongan jauh lebih lambat.
 */
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { PcmReader } from '../../shared/mix.ts';
import { RATE } from '../../shared/stretch.ts';
import { UserError } from './errors.ts';
import { startFfmpeg } from './ffmpeg.ts';
import { mediaFile } from './mediadata.ts';

export const trackFile = (track: number) => (track ? `audio-${track + 1}.m4a` : 'audio.m4a');
export const peaksFile = (track: number) => (track ? `peaks-${track + 1}.json` : 'peaks.json');

/** AAC perlu beberapa potongan sebelum titik mulai supaya bunyinya sudah benar sejak sampel pertama. */
const PREROLL = 4096;
/** simpan sebentar yang sudah lewat (klip yang bersambung membaca sedikit mundur), baca sekian di depan, dan lebih baik lompat bila jaraknya lebih dari JUMP */
const KEEP = RATE * 3, AHEAD = RATE * 4, JUMP = RATE * 20, IDLE = 20_000;

class Tape {
  used = Date.now(); busy = 0;
  #p: ChildProcess; #chunks: Float32Array[] = []; #base: number; #end: number; #skip: number; #rest: Buffer = Buffer.alloc(0);
  #done = false; #error: Error | null = null; #wake = new Set<() => void>(); #wants = new Map<symbol, number>(); #ask: number;

  constructor(file: string, from: number) {
    this.#skip = Math.min(PREROLL, from); this.#base = this.#end = this.#ask = from;
    const p = startFfmpeg([...(from > PREROLL ? ['-ss', ((from - PREROLL) / RATE).toFixed(6)] : []), '-i', file, '-map', '0:a:0', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'], 'pipe');
    this.#p = p;
    let log = '';
    p.stderr!.on('data', (d: Buffer) => (log = (log + d).slice(-1000)));
    p.stdout!.on('data', (d: Buffer) => this.#take(d));
    const stop = (e: Error | null) => { this.#done = true; this.#error ??= e; this.#ring(); };
    p.on('error', stop);
    p.on('close', (code) => stop(code ? new Error(`Suara rekaman tidak bisa dibaca: ${log.trim().slice(-300)}`) : null));
  }
  #ring() { for (const w of this.#wake) w(); this.#wake.clear(); }
  #take(chunk: Buffer) {
    const all = this.#rest.length ? Buffer.concat([this.#rest, chunk]) : chunk, size = all.length - (all.length % 8);
    this.#rest = Buffer.from(all.subarray(size));
    // Salin supaya awal datanya rata 4 byte.
    let pcm = new Float32Array(new Uint8Array(all.subarray(0, size)).buffer);
    if (this.#skip) { const cut = Math.min(this.#skip, pcm.length / 2); this.#skip -= cut; pcm = pcm.subarray(cut * 2); }
    if (!pcm.length) return;
    this.#chunks.push(pcm); this.#end += pcm.length / 2;
    if (this.#end > this.#ask + AHEAD) this.#p.stdout!.pause();
    this.#ring();
  }
  /** Permintaan ini bisa dilayani tanpa membuka file lagi. */
  fits(from: number) { return !this.#error && from >= this.#base && (this.#done || from <= this.#end + JUMP); }
  async read(from: number, count: number): Promise<Float32Array> {
    const me = Symbol(), out = new Float32Array(count * 2);
    this.used = Date.now(); this.busy++; this.#wants.set(me, from); this.#ask = Math.max(this.#ask, from + count);
    try {
      while (!this.#done && this.#end < from + count) { this.#p.stdout!.resume(); await new Promise<void>((r) => this.#wake.add(r)); }
      if (this.#error) throw this.#error;
      let at = this.#base;
      for (const c of this.#chunks) {
        const n = c.length / 2, a = Math.max(from, at), b = Math.min(from + count, at + n);
        if (b > a) out.set(c.subarray((a - at) * 2, (b - at) * 2), (a - from) * 2);
        at += n;
        if (at >= from + count) break;
      }
      return out;
    } finally {
      this.#wants.delete(me); this.busy--;
      const keep = Math.min(from + count, ...this.#wants.values()) - KEEP;
      while (this.#chunks.length && this.#base + this.#chunks[0]!.length / 2 <= keep) this.#base += this.#chunks.shift()!.length / 2;
    }
  }
  close() { if (!this.#done) { this.#error ??= new Error('Pembacaan suara dihentikan'); this.#p.kill(); } }
}

export class PcmPool implements PcmReader {
  #tapes: { key: string; tape: Tape }[] = []; #limit: number; #timer: NodeJS.Timeout;
  constructor(limit = 10) {
    this.#limit = limit;
    this.#timer = setInterval(() => this.#drop((t) => Date.now() - t.used > IDLE), 5000);
    this.#timer.unref();
  }
  #drop(old: (t: Tape) => boolean) {
    const gone = this.#tapes.filter((x) => !x.tape.busy && old(x.tape));
    for (const x of gone) x.tape.close();
    this.#tapes = this.#tapes.filter((x) => !gone.includes(x));
  }
  read(mediaId: string, track: number, from: number, count: number): Promise<Float32Array> {
    const key = `${mediaId}/${track}`;
    let hit = this.#tapes.find((x) => x.key === key && x.tape.fits(from));
    if (!hit) {
      const file = mediaFile(mediaId, trackFile(track));
      if (!existsSync(file)) return Promise.reject(new UserError(track ? `Jalur suara ${track + 1} belum disiapkan. Buka klipnya sekali di editor, atau impor ulang videonya.` : 'Data suara media ini tidak ada. Impor ulang medianya.', 404));
      const idle = this.#tapes.filter((x) => !x.tape.busy).sort((a, b) => a.tape.used - b.tape.used);
      if (this.#tapes.length >= this.#limit && idle[0]) { const last = idle[0].tape; this.#drop((t) => t === last); }
      this.#tapes.push(hit = { key, tape: new Tape(file, from) });
    }
    return hit.tape.read(from, count);
  }
  /** Tutup pembaca satu media (sebelum filenya diganti atau dihapus). */
  release(mediaId: string) { const mine = new Set(this.#tapes.filter((x) => x.key.startsWith(`${mediaId}/`)).map((x) => x.tape)); for (const t of mine) t.close(); this.#tapes = this.#tapes.filter((x) => !mine.has(x.tape)); }
  close() { clearInterval(this.#timer); for (const x of this.#tapes) x.tape.close(); this.#tapes = []; }
}
/** Dipakai bersama oleh pratinjau semua proyek. */
export const previewPcm = new PcmPool(12);
