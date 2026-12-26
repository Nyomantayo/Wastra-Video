/**
 * Perangkat yang dibuka dan rekaman yang sedang berjalan. Hidup di luar halamannya: rekaman tidak boleh berhenti hanya
 * karena tampilannya digambar ulang.
 */
import { create } from 'zustand';
import type { RecLook, RecMark, RecPart } from '../../../../shared/rekam.ts';
import { toast, toastError } from '../../state/ui.ts';
import { recApi } from './api.ts';
import { bitrateFor, type Codec, type Quality } from './encoder.ts';
import type { FromWorker, ToWorker, TrackInput } from './worker.ts';

export type Mode = 'layar' | 'layar-kamera' | 'kamera' | 'suara';
/** hitung = hitung mundur; simpan = sisa kiriman dan penyusunan berkas */
export type Phase = 'siap' | 'hitung' | 'rekam' | 'jeda' | 'simpan';
export interface Settings {
  mode: Mode; mic: boolean; micId: string; cameraId: string; sound: boolean; echo: boolean; noise: boolean; gain: boolean;
  fps: 30 | 60; quality: Quality; mbps: number; codec: Codec; camera: '720' | '1080' | '2160'; countdown: 0 | 3 | 5 | 10; control: boolean; frame: boolean; shape: RecLook['camera']; zoom: boolean;
}
const DEFAULTS: Settings = {
  mode: 'layar-kamera', mic: true, micId: '', cameraId: '', sound: true, echo: false, noise: true, gain: true,
  fps: 30, quality: 'bagus', mbps: 12, codec: 'auto', camera: '1080', countdown: 3, control: true, frame: true, shape: 'bulat', zoom: false,
};
const KEY = 'editor360.rekam';
const saved = (): Settings => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return DEFAULTS; } };

export interface Screen { stream: MediaStream; label: string; surface: string; width: number; height: number; sound: boolean }
/** denied = perlu izin; missing = tidak ada perangkatnya */
export interface Problem { text: string; steps?: string }
interface State {
  settings: Settings;
  phase: Phase;
  screen: Screen | null;
  camera: MediaStream | null;
  mic: MediaStream | null;
  opening: Partial<Record<Device, boolean>>;
  devices: MediaDeviceInfo[];
  problems: Partial<Record<Device, Problem>>;
  count: number;
  seconds: number;
  bytes: number;
  dropped: number;
  stuck: boolean;
  marks: RecMark[];
  /** id rekaman yang sedang disimpan, lalu disiapkan server */
  id: string | null;
  projectId: string | null;
  control: Window | null;
}
export type Device = 'screen' | 'camera' | 'mic';
export const useRec = create<State>(() => ({
  settings: saved(), phase: 'siap', screen: null, camera: null, mic: null, opening: {}, devices: [], problems: {}, count: 0, seconds: 0, bytes: 0, dropped: 0, stuck: false, marks: [], id: null, projectId: null, control: null,
}));
const get = useRec.getState, set = useRec.setState;
const problem = (d: Device, p: Problem | null) => set((s) => { const problems = { ...s.problems }; if (p) problems[d] = p; else delete problems[d]; return { problems }; });

export const supported = () => typeof MediaStreamTrackProcessor === 'function' && typeof VideoEncoder === 'function' && !!navigator.mediaDevices?.getDisplayMedia;
export const uses = (s: Settings) => ({ screen: s.mode.startsWith('layar'), camera: s.mode.endsWith('kamera'), mic: s.mic || s.mode === 'suara' });

// ---------- perangkat ----------
const NAME = { camera: { a: 'kamera', A: 'Kamera', other: 'Zoom, Meet, atau OBS' }, mic: { a: 'mikrofon', A: 'Mikrofon', other: 'aplikasi lain' } } as const;
function deviceProblem(d: 'camera' | 'mic', e: unknown): Problem {
  const { name = '', message = '' } = (e ?? {}) as DOMException, { a, A, other } = NAME[d];
  if (name === 'NotAllowedError' && /system/i.test(message)) return { text: `Windows memblokir ${a}.`, steps: `Buka Setelan Windows > Privasi & keamanan > ${A}, nyalakan “Izinkan aplikasi desktop mengakses ${a}”, lalu coba lagi.` };
  if (name === 'NotAllowedError') return { text: `Izin ${a} ditolak.`, steps: `Klik ikon di sebelah kiri alamat halaman ini, ubah ${A} menjadi “Izinkan”, lalu coba lagi.` };
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return { text: `${A} tidak ditemukan.`, steps: `Colokkan ${a}, tunggu beberapa detik, lalu coba lagi.` };
  if (name === 'NotReadableError') return { text: `${A} sedang dipakai aplikasi lain.`, steps: `Tutup ${other} yang memakainya, lalu coba lagi.` };
  return { text: `${A} tidak bisa dibuka.`, steps: message || undefined };
}
const stopStream = (s: MediaStream | null | undefined) => s?.getTracks().forEach((t) => t.stop());
export const refreshDevices = async () => { try { set({ devices: await navigator.mediaDevices.enumerateDevices() }); } catch { /* browser menolak; daftar tetap kosong */ } };

/** Nomor permintaan terakhir, supaya jawaban yang terlambat dari perangkat sebelumnya tidak menimpa yang baru. */
const asked = { camera: 0, mic: 0 };
async function openDevice(d: 'camera' | 'mic', constraints: (id: string) => MediaStreamConstraints, id: string): Promise<void> {
  const n = ++asked[d];
  stopStream(get()[d]);
  set((s) => ({ [d]: null, opening: { ...s.opening, [d]: true } }));
  problem(d, null);
  let stream: MediaStream | null = null, failed: unknown = null;
  // Perangkat yang tersimpan mungkin sudah dicabut: pakai yang bawaan.
  for (const x of id ? [id, ''] : ['']) {
    try { stream = await navigator.mediaDevices.getUserMedia(constraints(x)); failed = null; break; } catch (e) { failed = e; if ((e as DOMException).name !== 'OverconstrainedError' && (e as DOMException).name !== 'NotFoundError') break; }
  }
  if (n !== asked[d]) { stopStream(stream); return; }
  set((s) => ({ [d]: stream, opening: { ...s.opening, [d]: false } }));
  if (failed) problem(d, deviceProblem(d, failed));
  stream?.getTracks()[0]?.addEventListener('ended', () => { if (get()[d] === stream && get().phase === 'siap') { set({ [d]: null }); problem(d, { text: `${NAME[d].A} terputus.`, steps: 'Sambungkan lagi, lalu coba lagi.' }); } });
  if (d === 'mic') listenLevel(stream);
  void refreshDevices();
}
export function openCamera() {
  const s = get().settings, h = Number(s.camera);
  return openDevice('camera', (id) => ({ video: { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: Math.round((h * 16) / 9) }, height: { ideal: h }, frameRate: { ideal: s.mode === 'kamera' ? s.fps : 30 } } }), s.cameraId);
}
export function openMic() {
  const s = get().settings;
  return openDevice('mic', (id) => ({ audio: { ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: s.echo, noiseSuppression: s.noise, autoGainControl: s.gain, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 } } }), s.micId);
}
/**
 * Tanpa batas ini Chrome mengecilkan layar 4K menjadi sebesar layar tempat halaman ini berada. Tab justru sebaliknya: dengan batas
 * yang longgar ia digambar dua kali lebih besar daripada aslinya, jadi dibatasi sebesar layar.
 */
const screenLimit = (surface: string | undefined, fps: number): MediaTrackConstraints => {
  const tab = surface === 'browser', k = devicePixelRatio || 1;
  return { frameRate: { ideal: fps, max: fps }, width: { max: tab ? Math.round(screen.width * k) : 7680 }, height: { max: tab ? Math.round(screen.height * k) : 4320 } };
};
/** Dialog pilihan Chrome. Harus dipanggil langsung dari klik. */
export async function pickScreen(): Promise<void> {
  const s = get().settings;
  problem('screen', null);
  set((x) => ({ opening: { ...x.opening, screen: true } }));
  try {
    const controller = typeof CaptureController === 'function' ? new CaptureController() : undefined;
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: screenLimit(undefined, s.fps), audio: s.sound ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
      // Tab editor ini sendiri tidak ditawarkan, dan tab yang direkam boleh diganti di tengah jalan.
      ...({ controller, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include', windowAudio: 'window' } as object),
    });
    // Tetap di halaman ini: rekamannya baru mulai setelah tombolnya ditekan.
    try { controller?.setFocusBehavior('no-focus-change'); } catch { /* layar penuh tidak punya fokus */ }
    stopStream(get().screen?.stream);
    const track = stream.getVideoTracks()[0]!, surface = track.getSettings().displaySurface;
    if (surface === 'browser') await track.applyConstraints(screenLimit(surface, s.fps)).catch(() => {});
    const set0 = track.getSettings();
    track.contentHint = 'detail';
    track.addEventListener('ended', () => { if (get().screen?.stream === stream) { set({ screen: null }); if (get().phase === 'rekam' || get().phase === 'jeda') stop(); } });
    set({ screen: { stream, label: track.label, surface: surface ?? '', width: set0.width ?? 0, height: set0.height ?? 0, sound: stream.getAudioTracks().length > 0 } });
  } catch (e) {
    const { name, message } = e as DOMException;
    // Menekan Batal di dialog Chrome juga dilaporkan sebagai izin ditolak.
    problem('screen', /system/i.test(message) ? { text: 'Sistem memblokir perekaman layar.', steps: 'Izinkan browser merekam layar di setelan privasi komputer ini, lalu coba lagi.' } : name === 'NotAllowedError' ? { text: 'Belum ada layar yang dipilih.' } : { text: 'Layar tidak bisa direkam.', steps: message });
  }
  set((x) => ({ opening: { ...x.opening, screen: false } }));
}
/** Ukuran gambar yang benar-benar datang; yang dilaporkan browser sebelum gambar pertama kadang ukuran layarnya. */
export const screenSize = (width: number, height: number) => { const { screen } = get(); if (screen && width && (screen.width !== width || screen.height !== height)) set({ screen: { ...screen, width, height } }); };
/** Buka perangkat yang dibutuhkan mode ini, tutup yang tidak: lampu kamera tidak boleh menyala tanpa alasan. */
export function matchDevices(ask = true) {
  if (get().phase !== 'siap') return;
  const s = get(), want = uses(s.settings);
  if (!want.screen && s.screen) { stopStream(s.screen.stream); set({ screen: null }); }
  for (const d of ['camera', 'mic'] as const) {
    if (!want[d]) { asked[d]++; stopStream(s[d]); set((x) => ({ [d]: null, opening: { ...x.opening, [d]: false } })); problem(d, null); if (d === 'mic') listenLevel(null); }
    else if (!s[d] && !s.opening[d]) void (ask ? Promise.resolve(true) : allowed(d)).then((ok) => { if (ok && !get()[d] && !get().opening[d] && uses(get().settings)[d]) return d === 'camera' ? openCamera() : openMic(); });
  }
}
const allowed = async (d: 'camera' | 'mic') => { try { return (await navigator.permissions.query({ name: (d === 'camera' ? 'camera' : 'microphone') as PermissionName })).state === 'granted'; } catch { return false; } };
export function closeDevices() {
  if (get().phase !== 'siap') return;
  asked.camera++; asked.mic++;
  const { screen, camera, mic } = get();
  for (const s of [screen?.stream, camera, mic]) stopStream(s);
  listenLevel(null);
  set({ screen: null, camera: null, mic: null, opening: {}, problems: {} });
}
export function setSettings(patch: Partial<Settings>) {
  const settings = { ...get().settings, ...patch };
  set({ settings });
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* penyimpanan penuh */ }
  if ('cameraId' in patch || 'camera' in patch || ('fps' in patch && settings.mode === 'kamera')) { if (get().camera) void openCamera(); }
  if ('micId' in patch || 'echo' in patch || 'noise' in patch || 'gain' in patch) { if (get().mic) void openMic(); }
  if ('fps' in patch) { const s = get().screen; void s?.stream.getVideoTracks()[0]?.applyConstraints(screenLimit(s.surface, settings.fps)).catch(() => {}); }
  if ('mode' in patch || 'mic' in patch) matchDevices();
}

// ---------- meter ----------
let meter: { ctx: AudioContext; node: AnalyserNode; data: Float32Array<ArrayBuffer> } | null = null;
function listenLevel(stream: MediaStream | null) {
  void meter?.ctx.close();
  meter = null;
  if (!stream) return;
  const ctx = new AudioContext(), node = ctx.createAnalyser();
  node.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(node);
  void ctx.resume();
  meter = { ctx, node, data: new Float32Array(1024) };
}
/** Kekuatan suara mikrofon saat ini, 0..1 (skala desibel -55..-6). */
export function micLevel(): number {
  if (!meter) return 0;
  meter.node.getFloatTimeDomainData(meter.data);
  let sum = 0;
  for (const v of meter.data) sum += v * v;
  return Math.max(0, Math.min(1, (20 * Math.log10(Math.sqrt(sum / meter.data.length) + 1e-6) + 55) / 49));
}

// ---------- ukuran berkas ----------
export function bitrates(s: State): { screen: number; camera: number } {
  const rate = (w: number, h: number, fps: number) => (s.settings.quality === 'sendiri' ? s.settings.mbps * 1e6 : bitrateFor(w, h, fps, s.settings.quality)), want = uses(s.settings), c = s.camera?.getVideoTracks()[0]?.getSettings();
  const screen = want.screen ? rate(s.screen?.width || 1920, s.screen?.height || 1080, s.settings.fps) : 0, own = rate(c?.width ?? 1280, c?.height ?? 720, want.screen ? 30 : s.settings.fps);
  // Kamera di pojok tampil kecil, tidak perlu jatah sebesar layarnya.
  return { screen, camera: want.camera ? (want.screen ? Math.min(own, screen) : own) : 0 };
}
/** Perkiraan byte per detik, termasuk suara tanpa kompresi. */
export const bytesPerSecond = (s: State) => { const b = bitrates(s), want = uses(s.settings); return (b.screen + b.camera) / 8 + (want.mic ? 192e3 : 0) + (want.screen && s.settings.sound ? 192e3 : 0); };

// ---------- merekam ----------
let worker: Worker | null = null, ignore: number[] = [], onDone: (() => void) | null = null;
const tell = (m: ToWorker, move: Transferable[] = []) => worker?.postMessage(m, move);
/** Klik pada kendali perekam bukan bagian dari yang diperagakan, jadi tidak boleh menjadi zoom. */
export const ownClick = () => { if (get().phase !== 'siap') ignore.push(Date.now()); };

/** Yang menghalangi rekaman mulai; null = siap. */
export function blocker(s: State): string | null {
  const want = uses(s.settings);
  if (want.screen && !s.screen) return 'Pilih dulu layar yang mau direkam';
  if (want.camera && !s.camera) return s.opening.camera ? 'Menunggu kamera…' : 'Kamera belum menyala';
  if (want.mic && !s.mic) return s.opening.mic ? 'Menunggu mikrofon…' : 'Mikrofon belum menyala. Sambungkan, atau matikan pilihan mikrofon';
  return null;
}
export async function begin(projectId: string | null): Promise<void> {
  const s = get(), { settings } = s, want = uses(settings), rates = bitrates(s);
  if (s.phase !== 'siap' || blocker(s)) return;
  ignore = [];
  set({ phase: 'hitung', count: settings.countdown, seconds: 0, bytes: 0, dropped: 0, stuck: false, marks: [], id: null, projectId });
  const tracks: TrackInput[] = [], parts: RecPart[] = [];
  const video = (track: 'layar' | 'kamera', stream: MediaStream, fps: number, bitrate: number) => {
    const t = stream.getVideoTracks()[0]!, { width = 1280, height = 720 } = t.getSettings();
    tracks.push({ track, kind: 'video', readable: new MediaStreamTrackProcessor<VideoFrame>({ track: t }).readable, width, height, fps, bitrate, codec: settings.codec });
    parts.push({ track, width, height, fps });
  };
  const audio = (track: 'mik' | 'sistem', t: MediaStreamTrack | undefined) => { if (t) { tracks.push({ track, kind: 'audio', readable: new MediaStreamTrackProcessor<AudioData>({ track: t, maxBufferSize: 100 }).readable }); parts.push({ track }); } };
  try {
    if (want.screen) { video('layar', s.screen!.stream, settings.fps, rates.screen); audio('sistem', s.screen!.stream.getAudioTracks()[0]); }
    if (want.camera) video('kamera', s.camera!, want.screen ? 30 : settings.fps, rates.camera);
    if (want.mic) audio('mik', s.mic!.getAudioTracks()[0]);
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const opened = new Promise<void>((ok, no) => { worker!.onmessage = ({ data }: MessageEvent<FromWorker>) => { if (data.type === 'ready') ok(); else if (data.type === 'error') no(new Error(data.message)); else heard(data); }; worker!.onerror = (e) => no(new Error(e.message || 'Mesin perekam gagal dimulai')); });
    tell({ type: 'open', tracks, origin: performance.timeOrigin }, tracks.map((t) => t.readable));
    const cursor = want.screen && settings.zoom && s.screen!.surface !== 'browser' ? { label: s.screen!.label, width: s.screen!.width, height: s.screen!.height } : undefined;
    const made = recApi.create({ parts, projectId, look: { frame: settings.frame, camera: settings.shape, zoom: settings.zoom }, ...(cursor ? { cursor } : {}) }).then((r) => { set({ id: r.id }); return r.id; });
    const [id] = await Promise.all([made, opened, countdown(settings.countdown)]);
    if (get().phase !== 'hitung') throw new Cancelled();
    tell({ type: 'start', id });
    set({ phase: 'rekam', count: 0 });
    guard(true);
  } catch (e) {
    const { id } = get();
    tell({ type: 'close' });
    worker?.terminate();
    worker = null;
    closeControl();
    if (id) void recApi.discard(id).catch(() => {});
    set({ phase: 'siap', count: 0, id: null });
    if (!(e instanceof Cancelled)) toastError(e);
  }
}
class Cancelled extends Error {}
let cancelCount: (() => void) | null = null;
const countdown = (n: number) => new Promise<void>((ok, no) => {
  if (!n) { ok(); return; }
  // Dihitung dari jam, bukan dari jumlah detak: pewaktu halaman yang tertutup jendela lain bisa tersendat.
  const end = performance.now() + n * 1000, timer = setInterval(() => {
    const left = Math.ceil((end - performance.now()) / 1000);
    if (left > 0) { if (left !== get().count) set({ count: left }); return; }
    clearInterval(timer);
    ok();
  }, 100);
  cancelCount = () => { clearInterval(timer); no(new Cancelled()); };
});
export const cancel = () => { if (get().phase === 'hitung') cancelCount?.(); };

function heard(m: Exclude<FromWorker, { type: 'ready' } | { type: 'error' }>) {
  if (m.type === 'state') {
    if (m.stuck && !get().stuck) toast('Server aplikasi tidak menjawab. Rekaman jalan terus dan dikirim begitu tersambung lagi. Jangan tutup tab ini.', { tone: 'error', key: 'rekam-putus' });
    if (m.dropped > 30 && get().dropped <= 30) toast('Komputer kewalahan, sebagian gambar terlewat. Untuk rekaman berikutnya, coba 30 fps atau kualitas Hemat.', { tone: 'error', key: 'rekam-berat' });
    set({ seconds: m.seconds, bytes: m.bytes, dropped: m.dropped, stuck: m.stuck });
  }
  if (m.type === 'ended' && m.track === 'layar') stop();
  else if (m.type === 'ended' && m.track !== 'sistem' && (get().phase === 'rekam' || get().phase === 'jeda')) toast(m.track === 'kamera' ? 'Kamera terputus. Rekaman tetap jalan dengan gambar kamera terakhir.' : 'Mikrofon terputus. Rekaman tetap jalan tanpa suaramu.', { tone: 'error' });
  if (m.type === 'stop') { toast(m.reason, { tone: 'error' }); stop(); }
  if (m.type === 'done') {
    worker?.terminate();
    worker = null;
    guard(false);
    if (m.error) toast(m.error, { tone: 'error' });
    set({ phase: 'siap', seconds: m.seconds, id: m.error ? null : get().id });
    closeDevices();
    onDone?.();
  }
}
/** Dipanggil halaman rekaman: apa yang dilakukan setelah berkasnya terkirim semua. */
export const whenDone = (fn: (() => void) | null) => { onDone = fn; };
export function pause() { if (get().phase === 'rekam') { ownClick(); tell({ type: 'pause' }); set({ phase: 'jeda' }); } }
export function resume() { if (get().phase === 'jeda') { ownClick(); tell({ type: 'resume' }); set({ phase: 'rekam' }); } }
export function mark() {
  const { phase, seconds, marks, id } = get();
  if (phase !== 'rekam' && phase !== 'jeda') return;
  ownClick();
  const next = [...marks, { t: Math.round(seconds * 100) / 100 }];
  set({ marks: next });
  if (id) void recApi.patch(id, { marks: next, ignore }).catch(() => {});
}
export function stop() {
  const { phase, marks } = get();
  if (phase !== 'rekam' && phase !== 'jeda') return;
  ownClick();
  set({ phase: 'simpan' });
  closeControl();
  tell({ type: 'stop', marks, ignore });
}

// ---------- penjaga ----------
const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
/** Tab ditutup: server diminta menyiapkan yang sudah terkirim. */
const pageHide = () => { const { id, marks } = get(); if (id) navigator.sendBeacon(`/api/rekam/${id}/selesai`, JSON.stringify({ marks, ignore })); };
const hash = () => { if (!location.hash.startsWith('#/rekam')) { history.back(); toast('Rekaman masih berjalan. Tekan Selesai dulu.', { key: 'rekam-jalan' }); } };
function guard(on: boolean) {
  const f = on ? 'addEventListener' : 'removeEventListener';
  window[f]('beforeunload', beforeUnload as EventListener);
  window[f]('pagehide', pageHide);
  window[f]('hashchange', hash);
}

// ---------- jendela kendali ----------
export function closeControl() { get().control?.close(); set({ control: null }); }
/** Harus dipanggil langsung dari klik. Tanpa dukungan browser, kendalinya cukup di halaman ini. */
export async function openControl(): Promise<void> {
  if (get().control || !window.documentPictureInPicture) return;
  try {
    const w = await window.documentPictureInPicture.requestWindow({ width: 330, height: 132 });
    for (const el of document.querySelectorAll('link[rel="stylesheet"], style')) w.document.head.append(el.cloneNode(true));
    w.document.title = 'Rekaman';
    w.document.body.className = 'rec-control-body';
    w.document.addEventListener('pointerdown', ownClick, true);
    w.addEventListener('pagehide', () => { if (get().control === w) set({ control: null }); });
    set({ control: w });
  } catch { /* ditolak browser: kendali di halaman tetap ada */ }
}
