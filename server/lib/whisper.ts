/** Mengenali ucapan dengan Whisper (whisper.cpp di dalam FFmpeg, memakai GPU lewat Vulkan). Semua berjalan di komputer ini. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { UserError } from './errors.ts';
import { ffmpeg } from './ffmpeg.ts';
import { TOOLS } from './paths.ts';
import { speechProbability, speechSpans, type Span } from './vad.ts';

const REPO = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/', VAD_REPO = 'https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b/';
/** Alamat relatif terhadap folder TOOLS: filter FFmpeg sulit menerima spasi dan titik dua pada nama berkas. */
const FOLDER = 'assets/models/whisper';
export const WHISPER_FILES = [
  { name: 'ggml-large-v3-turbo-q5_0.bin', url: `${REPO}ggml-large-v3-turbo-q5_0.bin`, size: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', license: 'MIT (OpenAI Whisper, dikonversi oleh whisper.cpp)' },
  { name: 'ggml-silero-v6.2.0.bin', url: `${VAD_REPO}ggml-silero-v6.2.0.bin`, size: 885098, sha256: '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987', license: 'MIT (Silero VAD, dikonversi oleh whisper.cpp)' },
  // Model kecil khusus mencari waktu tiap kata (scripts/align_worker.py); teks otomatis tetap jalan tanpanya.
  { name: 'ggml-base-q5_1.bin', url: `${REPO}ggml-base-q5_1.bin`, size: 59707625, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898', license: 'MIT (OpenAI Whisper, dikonversi oleh whisper.cpp)' },
] as const;
export const WHISPER_DIR = join(TOOLS, FOLDER);
const MODEL = `${FOLDER}/${WHISPER_FILES[0].name}`, VAD = join(WHISPER_DIR, WHISPER_FILES[1].name);
export const whisperReady = () => WHISPER_FILES.slice(0, 2).every((f) => existsSync(join(WHISPER_DIR, f.name)));
export const ALIGN_MODEL = join(WHISPER_DIR, WHISPER_FILES[2].name);

const RATE = 16000, WINDOW = 30, MAX_SPAN = 28;
export type Language = 'id' | 'en' | 'auto';
export interface Said { start: number; end: number; text: string }

/** Decode ke mono, bawaan 16 kHz. */
export async function monoPcm(file: string, from: number, len: number, signal?: AbortSignal, rate = RATE): Promise<Float32Array> {
  const chunks: Buffer[] = [];
  await ffmpeg({ args: ['-ss', String(from), '-t', String(len), '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], signal, onStdout: (c) => chunks.push(c) });
  const all = Buffer.concat(chunks);
  return new Float32Array(new Uint8Array(all.subarray(0, all.length - (all.length % 4))).buffer);
}

/** Gabungkan rentang bicara yang berdekatan; kalimat utuh lebih mudah dikenali daripada potongan pendek. */
export function groupSpans(spans: readonly Span[], gap = 1, max = MAX_SPAN): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (last && s.start - last.end <= gap && s.end - last.start <= max) last.end = s.end;
    else for (let t = s.start; t < s.end; t += max) out.push({ start: t, end: Math.min(s.end, t + max) });
  }
  return out;
}

/** Kalimat yang sering "terdengar" oleh Whisper padahal tidak diucapkan (berasal dari takarir YouTube). */
const PHANTOM = /^(terima kasih( (telah|sudah|karena|atas))?( (menonton|perhatian\w*))?|jangan lupa (like|subscribe|untuk).*|subscribe.*|sampai jumpa.*|selamat menikmati|thanks?( you)?( (so much )?for watching)?|you|bye|.*(subtitle|sub ?by|terjemahan|amara\.org|takarir).*)$/i;
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
/** Buang hasil yang bukan ucapan: keterangan bunyi, kalimat berulang, dan kalimat hantu. */
export function dropPhantoms(list: readonly Said[], spoken: (s: Said) => number): Said[] {
  const out: Said[] = [];
  for (const s of list) {
    const text = s.text.replace(/[*[(♪][^*\])♪]*[*\])♪]/g, ' ').replace(/\s+/g, ' ').trim(), p = plain(text), voiced = spoken(s);
    if (!p || voiced < 0.2) continue;
    // Kalimat hantu biasanya jauh lebih pendek atau lebih panjang daripada waktu bicaranya.
    const pace = p.length / voiced;
    if (pace > 38 || (PHANTOM.test(p) && (pace < 7 || pace > 24))) continue;
    if (out.length >= 2 && out.slice(-2).every((x) => plain(x.text) === p)) continue;
    out.push({ ...s, text });
  }
  return out;
}

/** Kenali ucapan pada beberapa potongan audio (mono 16 kHz) sekaligus, supaya model cukup dimuat sekali. */
async function recognize(parts: readonly Float32Array[], language: Language, o: { signal?: AbortSignal; onPart?: (i: number) => void }): Promise<Said[][]> {
  const out: Said[][] = parts.map(() => []), silence = new Uint8Array(WINDOW * RATE * 4);
  // Tiap potongan diletakkan di awal jendela 30 detiknya sendiri; sisanya hening.
  const feed = function* () { for (const p of parts) { yield new Uint8Array(p.buffer, p.byteOffset, p.byteLength); yield silence.subarray(0, silence.length - p.byteLength); } };
  let text = '';
  const read = (line: string) => {
    if (!line.trim()) return;
    const s = JSON.parse(line) as { start: number; end: number; text: string }, i = Math.floor((s.start + 1) / (WINDOW * 1000)), at = i * WINDOW, len = (parts[i]?.length ?? 0) / RATE;
    const start = s.start / 1000 - at, end = Math.min(len, s.end / 1000 - at);
    if (len && start < len - 0.1 && end > start) out[i]!.push({ start, end, text: s.text.trim() });
    o.onPart?.(i);
  };
  await ffmpeg({
    args: ['-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-af', `asetnsamples=1600,whisper=model=${MODEL}:language=${language}:queue=${WINDOW}:destination=-:format=json`, '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'],
    cwd: TOOLS, signal: o.signal, input: feed(),
    onStdout: (c) => { const lines = (text + c.toString('utf8')).split('\n'); text = lines.pop()!; lines.forEach(read); },
  });
  read(text);
  return out;
}

export interface Transcript { said: Said[]; spans: Span[] }
/** Kenali ucapan dalam beberapa rekaman. Waktu hasil dihitung dari awal tiap rekaman. */
export async function transcribe(sources: readonly Float32Array[], language: Language, o: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<Transcript[]> {
  if (!whisperReady()) throw new UserError('Pengenal ucapan belum terpasang. Jalankan sekali: npm run setup-whisper (mengunduh sekitar 635 MB).', 503);
  const out: Transcript[] = [], jobs: { src: number; from: number; pcm: Float32Array }[] = [];
  for (const [src, pcm] of sources.entries()) {
    const prob = await speechProbability(pcm, VAD, { signal: o.signal, onProgress: (p) => o.onProgress?.((0.3 * (src + p)) / sources.length) });
    const spans = speechSpans(prob, pcm.length / RATE);
    out.push({ said: [], spans });
    for (const g of groupSpans(spans)) jobs.push({ src, from: g.start, pcm: pcm.slice(Math.round(g.start * RATE), Math.round(g.end * RATE)) });
  }
  if (!jobs.length) return out;
  const found = await recognize(jobs.map((j) => j.pcm), language, { signal: o.signal, onPart: (i) => o.onProgress?.(0.3 + (0.7 * (i + 1)) / jobs.length) });
  found.forEach((list, i) => { const { src, from } = jobs[i]!; for (const s of list) out[src]!.said.push({ ...s, start: s.start + from, end: s.end + from }); });
  for (const t of out) t.said = dropPhantoms(t.said, (s) => t.spans.reduce((a, x) => a + Math.max(0, Math.min(x.end, s.end) - Math.max(x.start, s.start)), 0));
  return out;
}
