/**
 * Voice over offline dengan Supertonic (boleh untuk video berbayar) dan Piper. Satu proses Python (scripts/tts_worker.py) dibiarkan hidup antar permintaan
 * karena memuat model itu lambat, lalu ditutup setelah menganggur supaya RAM kembali.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { installHint } from './errors.ts';
import { ffmpeg } from './ffmpeg.ts';
import { guessLanguage, type Lang } from '../../shared/language.ts';
import { PACKAGED, ROOT, TOOLS } from './paths.ts';
import { ownSpeed, stylePath, SUPERTONIC_DIR, SUPERTONIC_VOICES, supertonicReady } from './supertonic.ts';
import { normalizeEnglish, normalizeIndonesian, splitSegments } from './tts-text.ts';

export const VENV_PYTHON = path.join(TOOLS, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
export const VOICES_DIR = path.join(TOOLS, 'assets', 'voices');
const WORKER = path.join(ROOT, 'scripts', 'tts_worker.py');
/** Folder kode paket siap pakai diganti utuh saat memperbarui versi, jadi tidak ditulisi. */
const TMP = path.join(PACKAGED ? TOOLS : ROOT, '.cache', 'tts');
const IDLE_MS = 5 * 60_000;
/** Naskah panjang di komputer lambat butuh waktu; batasnya ikut panjang naskah. */
const timeoutFor = (chars: number) => 180_000 + chars * 200;
const MAX_CHARS = 10_000;
const TARGET_LUFS = -16;
const HINT = installHint('Suara AI');

const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/6f75de497640247e030d7607ac2a5fe335b6f8e9';
export const PACKAGES = ['piper-tts==1.9.2', 'onnxruntime==1.32.0'];
/** Suara yang dipasang oleh scripts/setup-tts.ts. Suara Piper lain juga dikenali bila ditaruh di assets/voices/<id>/<id>.onnx(+.json). */
export const VOICES = [
  {
    id: 'id_ID-news_tts-medium', label: 'Indonesia', lang: 'id-ID', license: 'CC BY-NC-SA 4.0, hanya non-komersial', baseUrl: `${HF}/id/id_ID/news_tts/medium/`,
    files: [
      { name: 'id_ID-news_tts-medium.onnx', size: 63_221_984, sha256: '8c57c071ceef15308b56d7a6860b096d4c85d18195ad62fb118bfa7e7e48163f' },
      { name: 'id_ID-news_tts-medium.onnx.json', size: 6141, sha256: 'aaf5db003f2cfcd478340b52abe7cdea2f68dbdfe503c677f03470fa4f90b8fd' },
    ],
  },
  {
    id: 'en_US-kristin-medium', label: 'English (Kristin)', lang: 'en-US', license: 'domain publik', baseUrl: `${HF}/en/en_US/kristin/medium/`,
    files: [
      { name: 'en_US-kristin-medium.onnx', size: 63_531_379, sha256: '5849957f929cbf720c258f8458692d6103fff2f0e3d3b19c8259474bb06a18d4' },
      { name: 'en_US-kristin-medium.onnx.json', size: 4968, sha256: '5681426d4aead22195de70531eeeeddb46493cfaffc5764b2ea3db73428b651c' },
    ],
  },
];

/** paid: boleh di video yang menghasilkan uang; null = lisensinya tidak diketahui. */
export interface Voice { id: string; label: string; lang: string; license: string; paid: boolean | null }
const paid = (license: string) => (/tidak diketahui/.test(license) ? null : !/\bNC\b|non-?komersial/i.test(license));
/** Nama dan lisensi suara yang dikenal aplikasi, juga bila sudah tidak terpasang. */
export function voiceInfo(id: string): Voice {
  const v = [...SUPERTONIC_VOICES, ...VOICES].find((x) => x.id === id), license = v?.license ?? 'tidak diketahui, cek sumber suaranya';
  return { id, label: v?.label ?? id, lang: v?.lang ?? (/^([a-z]{2,3})_([A-Z]{2})/.exec(id)?.slice(1).join('-')) ?? 'und', license, paid: paid(license) };
}
async function installedVoices(): Promise<Voice[]> {
  const dirs = await readdir(VOICES_DIR, { withFileTypes: true }).catch(() => []);
  const ids = dirs.filter((d) => d.isDirectory() && existsSync(modelPath(d.name)) && existsSync(`${modelPath(d.name)}.json`)).map((d) => d.name);
  const known = VOICES.filter((v) => ids.includes(v.id)).map((v) => v.id), extra = ids.filter((id) => !known.includes(id));
  // Yang boleh untuk video berbayar di depan, karena suara pertama dipakai bila pemakai tidak memilih.
  const super3 = supertonicReady() ? SUPERTONIC_VOICES.filter((v) => existsSync(stylePath(v.style))).map((v) => v.id) : [];
  return [...super3, ...known, ...extra].map(voiceInfo);
}
const modelPath = (id: string) => path.join(VOICES_DIR, id, `${id}.onnx`);
export const piperReady = () => existsSync(VENV_PYTHON) && VOICES.every((v) => existsSync(modelPath(v.id)));

export async function ttsStatus(): Promise<{ ready: boolean; hint: string; voices: Voice[] }> {
  const voices = existsSync(VENV_PYTHON) ? await installedVoices() : [];
  return voices.length ? { ready: true, hint: '', voices } : { ready: false, hint: HINT, voices: [] };
}

// --- Proses pekerja -------------------------------------------------------------------------------------------

type Proc = ChildProcessByStdio<Writable, Readable, Readable>;
type Reply = { ok: boolean; error?: string; duration: number; segments: { start: number; duration: number }[] };
let proc: Proc | null = null;
let idle: NodeJS.Timeout | undefined;
let nextId = 1;
let waiting: { id: number; from: Proc; resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;

/** Saat menganggur, pekerja tidak boleh menahan proses Node agar tetap hidup. */
function hold(p: Proc, busy: boolean) {
  for (const h of [p, p.stdin, p.stdout, p.stderr] as unknown as { ref?(): void; unref?(): void }[]) (busy ? h.ref : h.unref)?.call(h);
}

function startWorker(): Proc {
  const p = spawn(VENV_PYTHON, ['-I', '-X', 'utf8', WORKER], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buf = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => {
    const lines = (buf + d).split('\n');
    buf = lines.pop()!;
    for (const line of lines) {
      const msg = JSON.parse(line) as Reply & { id?: number };
      if (waiting && msg.id === waiting.id) waiting.resolve(msg);
    }
  });
  p.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-2000)));
  p.stdin.on('error', () => {});
  const gone = (why: string) => {
    if (proc === p) proc = null;
    // Pekerja lama yang ditutup karena menganggur bisa baru selesai saat pekerja baru sudah mengerjakan permintaan berikutnya.
    if (waiting?.from === p) waiting.reject(new Error(`Mesin suara berhenti: ${why}. Bila berulang, pasang ulang Suara AI di “Komputer & fitur”`));
  };
  p.on('error', (e) => gone(e.message));
  p.on('close', (code) => gone(err.trim().split('\n').at(-1) || `kode ${code}`));
  return p;
}

/** Tutup pekerja sekarang (dipakai skrip & tes); permintaan berikutnya menyalakannya lagi. */
export function stopTts() {
  clearTimeout(idle);
  proc?.stdin.end();
  proc = null;
}

async function ask(req: object, timeout: number): Promise<Reply> {
  clearTimeout(idle);
  const p = (proc ??= startWorker()), id = nextId++;
  hold(p, true);
  let timer: NodeJS.Timeout | undefined;
  try {
    const r = await new Promise<Reply>((resolve, reject) => {
      waiting = { id, from: p, resolve, reject };
      timer = setTimeout(() => { p.kill(); reject(new Error('Mesin suara terlalu lama menjawab; coba teks yang lebih pendek.')); }, timeout);
      p.stdin.write(`${JSON.stringify({ id, ...req })}\n`);
    });
    if (!r.ok) throw new Error(`Gagal membuat suara: ${r.error}`);
    return r;
  } finally {
    clearTimeout(timer);
    waiting = null;
    hold(p, false);
    idle = setTimeout(stopTts, IDLE_MS).unref();
  }
}

// --- Sintesis --------------------------------------------------------------------------------------------------

/** Kenyaringan terpadu (LUFS); hening ditambahkan di belakang supaya kata yang sangat pendek tetap terukur. */
async function loudness(file: string): Promise<number> {
  let out = '';
  await ffmpeg({ args: ['-i', file, '-af', 'aformat=channel_layouts=stereo,apad=pad_dur=1,ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-', '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'], onStdout: (d) => (out += d) });
  return Number([...out.matchAll(/lavfi\.r128\.I=(-?[\d.]+)/g)].at(-1)?.[1] ?? -70);
}

/** Catatan tentang suara buatan aplikasi, disimpan sebagai <file>.json. */
export interface Spoken { voice: string; lang: string; speed: number; segments: { start: number; duration: number }[] }
const sidecar = (wav: string) => `${wav}.json`;
export function spokenInfo(wav: string): Spoken | null {
  try { return JSON.parse(readFileSync(sidecar(wav), 'utf8')) as Spoken; } catch { return null; }
}

let queue: Promise<unknown> = Promise.resolve();

/** Buat WAV 48 kHz stereo (suara di tengah), sekitar -16 LUFS. Permintaan dikerjakan bergantian. */
export function synthesize(text: string, opts: { voice?: string; lang?: Lang; speed?: number; outFile: string }): Promise<{ duration: number }> {
  const job = queue.then(() => run(text, opts));
  queue = job.catch(() => {});
  return job;
}

async function run(text: string, { voice, lang, speed = 1, outFile }: { voice?: string; lang?: Lang; speed?: number; outFile: string }) {
  const { ready, hint, voices } = await ttsStatus();
  if (!ready) throw new Error(hint);
  if (text.length > MAX_CHARS) throw new Error(`Teks terlalu panjang (${text.length} karakter, maksimal ${MAX_CHARS}). Bagi per scene.`);
  if (!(speed >= 0.5 && speed <= 2)) throw new Error('speed harus antara 0.5 dan 2');
  const v = voice ? voices.find((x) => x.id === voice) : voices[0]!;
  if (!v) throw new Error(`Suara "${voice}" tidak terpasang. Pilihan: ${voices.map((x) => x.id).join(', ')}`);
  // Suara dwibahasa membaca sesuai bahasa naskahnya; suara lain hanya bisa satu bahasa.
  const tone = SUPERTONIC_VOICES.find((x) => x.id === v.id), spoken = tone ? lang ?? guessLanguage(text) : v.lang.slice(0, 2), normalize = spoken === 'id' ? normalizeIndonesian : normalizeEnglish;
  const own = tone ? ownSpeed(speed) : speed, rest = speed / own;
  const segments = splitSegments(normalize(text)).map((s) => ({ ...s, pause: s.pause / own }));
  if (!segments.length) throw new Error('Teks voice over kosong');
  await mkdir(TMP, { recursive: true });
  const raw = path.join(TMP, `mentah-${process.pid}.wav`);
  try {
    const said = await ask({ model: tone ? SUPERTONIC_DIR : modelPath(v.id), ...(tone && { style: stylePath(tone.style), lang: spoken }), speed: own, out: raw, segments }, timeoutFor(text.length));
    const duration = said.duration / rest, timing = said.segments.map((s) => ({ start: s.start / rest, duration: s.duration / rest }));
    const gain = Math.max(-20, Math.min(24, TARGET_LUFS - (await loudness(raw))));
    await ffmpeg({ args: ['-i', raw, '-af', `${rest === 1 ? '' : `atempo=${rest.toFixed(5)},`}aformat=channel_layouts=stereo,volume=${gain.toFixed(2)}dB,aresample=48000,alimiter=limit=0.84:level=disabled`, '-ar', '48000', '-c:a', 'pcm_s16le', '-map_metadata', '-1', outFile] });
    // Catatan waktu tiap kalimat di samping filenya, dipakai teks otomatis supaya pas dengan suaranya.
    await writeFile(sidecar(outFile), JSON.stringify({ voice: v.id, lang: spoken, speed, segments: timing } satisfies Spoken));
    return { duration: Math.round(duration * 1000) / 1000 };
  } finally {
    await unlink(raw).catch(() => {});
  }
}
