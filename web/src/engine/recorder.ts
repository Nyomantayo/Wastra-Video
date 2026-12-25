/** Perekam mikrofon untuk voice over. */
export interface Take { blob: Blob; seconds: number }

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export function micError(e: unknown): string {
  const name = (e as DOMException)?.name;
  if (name === 'NotAllowedError') return 'Izin mikrofon ditolak. Klik ikon gembok di bilah alamat browser, lalu izinkan mikrofon.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Mikrofon tidak ditemukan. Colokkan mikrofon atau headset, lalu coba lagi.';
  if (name === 'NotReadableError') return 'Mikrofon sedang dipakai aplikasi lain. Tutup aplikasi itu, lalu coba lagi.';
  return 'Mikrofon tidak bisa dibuka di browser ini.';
}

export class Recorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private samples = new Float32Array(1024);
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  /** performance.now() saat rekaman benar-benar mulai */
  startedAt = 0;

  get open() { return !!this.stream; }

  async connect(deviceId: string | null): Promise<MediaDeviceInfo[]> {
    this.close();
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    this.ctx = new AudioContext();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);
    void this.ctx.resume();
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId);
  }
  /** Kekuatan suara saat ini, 0..1 (skala desibel -55..-6). */
  level(): number {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / this.samples.length) + 1e-6);
    return Math.max(0, Math.min(1, (db + 55) / 49));
  }
  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.stream) { reject(new Error('Mikrofon belum siap')); return; }
      const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
      const r = (this.recorder = new MediaRecorder(this.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 160_000 }));
      this.chunks = [];
      r.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      r.onstart = () => { this.startedAt = performance.now(); resolve(); };
      r.onerror = () => reject(new Error('Perekaman gagal dimulai'));
      r.start(1000);
    });
  }
  stop(): Promise<Take> {
    return new Promise((resolve) => {
      const r = this.recorder!, seconds = (performance.now() - this.startedAt) / 1000;
      r.onstop = () => { this.recorder = null; resolve({ blob: new Blob(this.chunks, { type: r.mimeType }), seconds }); };
      r.stop();
    });
  }
  cancel() {
    if (this.recorder?.state === 'recording') { this.recorder.onstop = null; this.recorder.stop(); }
    this.recorder = null;
  }
  close() {
    this.cancel();
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    void this.ctx?.close();
    this.stream = this.ctx = this.analyser = null;
  }
}
export const extensionOf = (blob: Blob) => (blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm');
