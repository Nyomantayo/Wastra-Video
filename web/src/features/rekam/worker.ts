/**
 * Mesin perekam. Berjalan di worker karena halaman yang tertutup jendela lain diperlambat oleh browser, sedangkan worker
 * tidak. Tiap trek: gambar atau suara dari perangkat -> jam rekaman -> penyandi -> potongan Matroska -> server.
 */
import type { RecMark, RecTrack } from '../../../../shared/rekam.ts';
import { AudioClock, FrameGrid, RecTimeline, SourceClock, SteadyAudio } from './clock.ts';
import { pickEncoder, type Codec } from './encoder.ts';
import { cluster, header, type Block } from './mkv.ts';
import { Refused, Uploader } from './uploader.ts';

export type TrackInput =
  | { track: RecTrack; kind: 'video'; readable: ReadableStream<VideoFrame>; width: number; height: number; fps: number; bitrate: number; codec: Codec }
  | { track: RecTrack; kind: 'audio'; readable: ReadableStream<AudioData> };
export type ToWorker = { type: 'open'; tracks: TrackInput[]; origin: number } | { type: 'start'; id: string } | { type: 'pause' } | { type: 'resume' } | { type: 'stop'; marks: RecMark[]; ignore: number[] } | { type: 'close' };
export type FromWorker =
  | { type: 'ready'; video: { track: RecTrack; codec: string; width: number; height: number }[] }
  | { type: 'state'; seconds: number; bytes: number; pending: number; dropped: number; stuck: boolean; low: boolean }
  | { type: 'ended'; track: RecTrack }
  | { type: 'stop'; reason: string }
  | { type: 'done'; seconds: number; error: string | null }
  | { type: 'error'; message: string };

const port = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
const now = () => performance.now() / 1000;
/** Gambar yang datang terlambat masih sempat masuk ke kotaknya sebelum kotak itu diisi gambar lama. */
const LATE = 0.25;
/** Penyandi yang tertinggal lebih dari ini membuang frame, daripada menghabiskan memori. */
const BACKLOG = 16;
/** Batas data yang menunggu server; di atas ini rekaman dihentikan dan yang sudah ada disimpan. */
const HOLD = 300e6;

const timeline = new RecTimeline(), clock = new SourceClock(), segments: [number, number | null][] = [];
let id = '', dropped = 0, low = false, bytes = 0, timer = 0, beat = 0, stopping = false, sentStop = false;
const api = (path: string, method: string, body: unknown) => fetch(`/api/rekam/${id}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** Minta halaman menghentikan rekaman; yang sudah terekam tetap disimpan. */
const askStop = (reason: string) => { if (!sentStop) port.postMessage({ type: 'stop', reason }); sentStop = true; };

abstract class Track {
  readonly name: RecTrack;
  up: Uploader | null = null;
  private blocks: Block[] = [];
  constructor(name: RecTrack) { this.name = name; }
  connect() {
    this.up = new Uploader(`/api/rekam/${id}/${this.name}`, (r) => { low = r.low; if (low) askStop('Ruang disk hampir habis, jadi rekaman dihentikan. Yang sudah terekam aman.'); }, (e: Refused) => askStop(e.message));
  }
  protected send(piece: Uint8Array) { bytes += piece.length; this.up?.add(piece); }
  protected block(b: Block) {
    if (this.blocks.length && b.t - this.blocks[0]!.t >= 1) this.flush();
    this.blocks.push(b);
  }
  protected flush() { if (this.blocks.length) this.send(cluster(this.blocks)); this.blocks = []; }
  abstract tick(length: number): void;
  abstract finish(length: number): Promise<void>;
  abstract close(): void;
}

class VideoTrack extends Track {
  readonly input: Extract<TrackInput, { kind: 'video' }>;
  readonly width: number;
  readonly height: number;
  config!: VideoEncoderConfig;
  private encoder: VideoEncoder | null = null;
  private grid: FrameGrid<VideoFrame>;
  private lastKey = -1e9;
  private restarts = 0;
  private headed = false;
  private canvas: OffscreenCanvas | null = null;
  constructor(input: Extract<TrackInput, { kind: 'video' }>, width: number, height: number) {
    super(input.track);
    this.input = input; this.width = width; this.height = height;
    this.grid = new FrameGrid<VideoFrame>(input.fps, (f, n) => this.encode(f, n), (f) => f.close());
  }
  async prepare() {
    const c = await pickEncoder({ ...this.input, width: this.width, height: this.height });
    if (!c) throw new Error('Browser ini tidak bisa menyimpan video sebesar ini. Pilih resolusi yang lebih kecil, atau pakai Chrome atau Edge terbaru.');
    this.config = c;
    this.boot();
  }
  private boot() {
    this.lastKey = -1e9;
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (!this.headed) {
          const d = meta?.decoderConfig;
          this.headed = true;
          this.send(header({
            kind: 'video', codec: d?.codec ?? this.config.codec, width: this.width, height: this.height, fps: this.input.fps, ...(d?.colorSpace ? { color: d.colorSpace } : {}),
            ...(d?.description ? { config: ArrayBuffer.isView(d.description) ? new Uint8Array(d.description.buffer, d.description.byteOffset, d.description.byteLength) : new Uint8Array(d.description as ArrayBuffer) } : {}),
          }));
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.block({ t: chunk.timestamp / 1e6, key: chunk.type === 'key', data });
      },
      // Penyandi di kartu grafis bisa gugur sesaat (mis. komputer bangun dari tidur): dicoba lagi beberapa kali.
      error: (e) => { this.encoder = null; if (this.restarts++ < 3 && !stopping) this.boot(); else askStop(`Penyandi video berhenti (${e.message}). Yang sudah terekam aman.`); },
    });
    this.encoder.configure(this.config);
  }
  put(frame: VideoFrame) {
    clock.seen(frame.timestamp / 1e6, now());
    this.grid.put(frame, timeline.at(clock.toPage(frame.timestamp / 1e6)));
  }
  get ready() { return this.grid.ready; }
  private encode(f: VideoFrame, n: number) {
    if (this.encoder?.state !== 'configured') return;
    if (this.encoder.encodeQueueSize > BACKLOG) { dropped++; return; }
    const { fps } = this.input, init = { timestamp: Math.round((n * 1e6) / fps), duration: Math.round(1e6 / fps) }, out = f.displayWidth === this.width && f.displayHeight === this.height ? new VideoFrame(f, init) : this.fit(f, init), keyFrame = n - this.lastKey >= 2 * fps;
    if (keyFrame) this.lastKey = n;
    try { this.encoder.encode(out, { keyFrame }); } finally { out.close(); }
  }
  /** Jendela yang direkam berubah ukuran: gambarnya dimuat utuh di ukuran semula. */
  private fit(f: VideoFrame, init: VideoFrameInit): VideoFrame {
    const { width: W, height: H } = this, k = Math.min(W / f.displayWidth, H / f.displayHeight), w = Math.round(f.displayWidth * k), h = Math.round(f.displayHeight * k);
    const c = (this.canvas ??= new OffscreenCanvas(W, H)).getContext('2d', { alpha: false })!;
    if (w < W || h < H) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); }
    c.imageSmoothingQuality = 'high';
    c.drawImage(f, (W - w) >> 1, (H - h) >> 1, w, h);
    return new VideoFrame(this.canvas, init as VideoFrameInit & { timestamp: number });
  }
  tick(length: number) { this.grid.fill(length - LATE); }
  async finish(length: number) {
    this.grid.fill(length);
    if (this.encoder?.state === 'configured') await this.encoder.flush().catch(() => {});
    this.flush();
  }
  close() { this.grid.close(); if (this.encoder && this.encoder.state !== 'closed') this.encoder.close(); }
}

class AudioTrack extends Track {
  private steady: SteadyAudio | null = null;
  private rate = 0;
  private clock: AudioClock;
  constructor(name: RecTrack, shift: number) { super(name); this.clock = new AudioClock(shift); }
  put(a: AudioData) {
    const seconds = a.numberOfFrames / a.sampleRate, stamp = a.timestamp / 1e6;
    const spans = timeline.overlap(this.clock.toPage(stamp, now()), seconds);
    if (spans.length) {
      if (!this.steady) this.open(a.sampleRate, Math.min(2, a.numberOfChannels));
      const planes = Array.from({ length: Math.min(2, a.numberOfChannels) }, (_, planeIndex) => { const p = new Float32Array(a.numberOfFrames); a.copyTo(p, { planeIndex, format: 'f32-planar' }); return this.resample(p, a.sampleRate); });
      for (const s of spans) this.steady!.push(planes.map((p) => p.subarray(Math.round(s.skip * this.rate), Math.round((s.skip + s.take) * this.rate))), s.at);
    }
    a.close();
  }
  /** Laju perangkat bisa berganti di tengah jalan (mis. pindah ke headset); berkasnya tetap memakai laju pertama. */
  private resample(p: Float32Array, rate: number): Float32Array {
    if (rate === this.rate) return p;
    const n = Math.round((p.length * this.rate) / rate), step = p.length / n;
    return Float32Array.from({ length: n }, (_, i) => { const x = i * step, k = Math.floor(x), a = p[k]!; return a + ((p[k + 1] ?? a) - a) * (x - k); });
  }
  private open(rate: number, channels: number) {
    this.rate = rate;
    this.send(header({ kind: 'audio', rate, channels }));
    this.steady = new SteadyAudio(rate, channels, (pcm) => this.block({ t: this.steady!.written / rate, key: true, data: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) }));
  }
  /** Sumber yang diam atau tercabut diisi hening supaya berkasnya tidak tertinggal dari gambar. */
  tick(length: number) { if (this.steady && length - this.steady.written / this.rate > 1.5) this.steady.finish(length - 0.5); }
  finish(length: number) { this.steady?.finish(length); this.flush(); return Promise.resolve(); }
  close() {}
}

const tracks: Track[] = [], readers: ReadableStreamDefaultReader<VideoFrame | AudioData>[] = [];
/** Baca terus sejak dibuka: jam sumbernya sudah tenang dan gambar pertamanya sudah ada saat rekaman mulai. */
async function open(inputs: TrackInput[], origin: number) {
  const video: VideoTrack[] = [], shift = (origin - performance.timeOrigin) / 1000;
  await Promise.all(inputs.map(async (input) => {
    const reader = (input.readable as ReadableStream<VideoFrame | AudioData>).getReader();
    readers.push(reader);
    let put: (x: VideoFrame | AudioData) => void;
    if (input.kind === 'video') {
      // Ukuran sebenarnya baru pasti dari gambar pertama. Tab yang diam bisa butuh waktu untuk mengirimnya.
      const first = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(r, 8000, null))]);
      if (!first?.value) throw new Error(input.track === 'kamera' ? 'Kamera tidak mengirim gambar. Tutup aplikasi lain yang memakainya, lalu coba lagi.' : 'Layar yang dipilih tidak mengirim gambar. Pastikan jendelanya tidak diperkecil, lalu pilih lagi.');
      const f = first.value as VideoFrame, even = (v: number) => Math.max(2, Math.floor(v / 2) * 2), t = new VideoTrack(input, even(f.displayWidth), even(f.displayHeight));
      t.put(f);
      await t.prepare();
      video.push(t); tracks.push(t);
      put = (x) => t.put(x as VideoFrame);
    } else { const t = new AudioTrack(input.track, shift); tracks.push(t); put = (x) => t.put(x as AudioData); }
    void (async () => {
      for (;;) { const { value, done } = await reader.read(); if (done) break; put(value); }
      if (!stopping) port.postMessage({ type: 'ended', track: input.track });
    })().catch(() => {});
  }));
  port.postMessage({ type: 'ready', video: video.map((t) => ({ track: t.name, codec: t.config.codec, width: t.width, height: t.height })) });
}
const pendingBytes = () => tracks.reduce((n, t) => n + (t.up?.pending ?? 0), 0);
function report() {
  port.postMessage({ type: 'state', seconds: timeline.length(now()), bytes, pending: pendingBytes(), dropped, stuck: tracks.some((t) => t.up?.stuck), low });
}
function tick() {
  const length = timeline.length(now());
  for (const t of tracks) t.tick(length);
  if (pendingBytes() > HOLD) askStop('Server aplikasi tidak menerima rekaman, jadi rekaman dihentikan.');
  // Kabar berkala: dari sini server tahu perekam masih hidup, juga selama dijeda.
  if (Date.now() - beat > 3000) { beat = Date.now(); void api('', 'PATCH', { seconds: length, segments }).catch(() => {}); }
  report();
}
function go() { timeline.start(now()); segments.push([Date.now(), null]); }
function hold() { if (timeline.running) { timeline.pause(now()); segments.at(-1)![1] = Date.now(); } }
async function stop(own: { marks: RecMark[]; ignore: number[] }) {
  if (stopping) return;
  hold();
  stopping = true;
  clearInterval(timer);
  // Gambar dan suara dari saat terakhir masih di perjalanan.
  await new Promise((r) => setTimeout(r, LATE * 1000 + 100));
  const seconds = timeline.length(now());
  for (const r of readers) void r.cancel().catch(() => {});
  await Promise.all(tracks.map((t) => t.finish(seconds)));
  report();
  const waiting = setInterval(report, 250), sent = Promise.all(tracks.map((t) => t.up?.drained()));
  // Server yang mati ditunggu dua menit; sesudah itu sisanya dilepas dan rekaman bisa dipulihkan dari yang sudah tersimpan.
  const whole = await Promise.race([sent.then(() => true), new Promise<boolean>((r) => setTimeout(r, 120_000, false))]);
  clearInterval(waiting);
  let error: string | null = whole ? null : 'Server aplikasi tidak bisa dihubungi. Jalankan lagi aplikasinya; rekaman ini bisa dipulihkan dari daftar rekaman.';
  if (whole) try { const r = await api('/selesai', 'POST', { seconds, segments, ...own }); if (!r.ok) error = ((await r.json()) as { error?: string }).error ?? 'Rekaman gagal disimpan'; } catch { error = 'Server aplikasi tidak bisa dihubungi. Rekaman ini bisa dipulihkan dari daftar rekaman.'; }
  shut();
  port.postMessage({ type: 'done', seconds, error });
}
function shut() { stopping = true; clearInterval(timer); for (const r of readers) void r.cancel().catch(() => {}); for (const t of tracks) { t.up?.drop(); t.close(); } tracks.length = 0; }

port.onmessage = ({ data: m }) => {
  if (m.type === 'open') open(m.tracks, m.origin).catch((e: Error) => { shut(); port.postMessage({ type: 'error', message: e.message }); });
  if (m.type === 'start') { id = m.id; for (const t of tracks) t.connect(); go(); beat = Date.now(); timer = setInterval(tick, 100) as unknown as number; }
  if (m.type === 'pause') hold();
  if (m.type === 'resume') go();
  if (m.type === 'stop') void stop({ marks: m.marks, ignore: m.ignore });
  if (m.type === 'close') shut();
};
