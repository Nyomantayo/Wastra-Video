/**
 * Fitur pilihan yang diunduh belakangan dengan satu tombol di “Komputer & fitur”. Menambah fitur baru cukup menambah satu isian di EXTRAS
 * dan satu skrip scripts/setup-<nama>.ts yang memakai scripts/setup-lib.ts: kemajuan, pembatalan, dan melanjutkan unduhan sudah ikut.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ExtraInfo } from '../../shared/pc.ts';
import type { Job } from '../../shared/project.ts';
import { UserError } from './errors.ts';
import { publish } from './events.ts';
import { checkFfmpeg, FFMPEG_BUILD, forgetFfmpeg } from './ffmpeg-check.ts';
import { relocateFfmpeg } from './ffmpeg.ts';
import { CPU_OPENCL_DIR, gpu, recheckGpu } from './gpu.ts';
import { enqueue, listJobs } from './jobs.ts';
import { ROOT, TOOLS } from './paths.ts';
import { rifeReady } from './rife.ts';
import { MATTE_FILES, matteReady } from './matte-models.ts';
import { SUPERTONIC_FILES, supertonicReady } from './supertonic.ts';
import { TRANSLATE_ENGINE, TRANSLATE_MODEL, translateReady } from './translate-models.ts';
import { piperReady } from './tts.ts';
import { MODELS, PYTHON, visionReady } from './vision/models.ts';
import { ALIGN_MODEL, WHISPER_FILES, whisperReady } from './whisper.ts';

export interface Extra extends Omit<ExtraInfo, 'ready' | 'offered'> {
  /** nama file di scripts/ */
  script: string;
  ready(): boolean | Promise<boolean>;
  /** hanya ditawarkan bila berguna di komputer ini; bawaan: selalu */
  offered?(): boolean | Promise<boolean>;
  /** dijalankan setelah berhasil, misalnya membaca ulang kemampuan komputer */
  after?(): unknown;
}
const total = (files: readonly { size: number }[]) => files.reduce((n, f) => n + f.size, 0);
/** `bytes` = seluruh unduhan (dipakai menghitung kemajuan); `disk` = perkiraan ruang setelah terpasang. */
export const EXTRAS: Extra[] = [
  {
    id: 'ffmpeg', name: 'FFmpeg', text: 'Program gratis yang membaca rekaman dan membuat video. Wajib ada: tanpa ini aplikasi tidak bisa mengolah apa pun.', required: true,
    license: 'GPL 3, bebas dipakai termasuk untuk video komersial', source: 'github.com/GyanD', bytes: FFMPEG_BUILD.size, disk: 260e6, script: 'setup-ffmpeg.ts',
    ready: async () => (await checkFfmpeg()).state === 'ok', after: async () => { relocateFfmpeg(); forgetFfmpeg(); publish('health', await recheckGpu()); },
  },
  {
    id: 'opencl-cpu', name: 'Pengolah gambar tanpa kartu grafis', text: 'Untuk komputer yang kartu grafisnya tidak bisa dipakai. Ekspor dikerjakan prosesor: hasilnya sama, tetapi jauh lebih lama.',
    license: 'Intel, gratis untuk pemakaian pribadi dan usaha', licenseUrl: 'https://pypi.org/project/intel-opencl-rt/', source: 'pypi.org (Intel)', bytes: 119_882_587, disk: 330e6, script: 'setup-opencl.ts',
    ready: () => existsSync(join(CPU_OPENCL_DIR, 'intelocl64.dll')), offered: async () => { const g = await gpu(), f = await checkFfmpeg(); return f.state !== 'missing' && (!g.opencl || g.onCpu); }, after: async () => publish('health', await recheckGpu()),
  },
  {
    id: 'whisper', name: 'Pengenal ucapan', text: 'Membuat teks otomatis dari ucapan, dan mengedit video dengan menghapus kata-katanya.',
    license: 'MIT, bebas dipakai termasuk untuk video komersial', source: 'huggingface.co (whisper.cpp)', bytes: total(WHISPER_FILES) + 13e6, disk: total(WHISPER_FILES) + 60e6, script: 'setup-whisper.ts',
    ready: () => whisperReady() && existsSync(ALIGN_MODEL) && existsSync(join(TOOLS, '.venv/Lib/site-packages/numpy')),
  },
  {
    id: 'voices', name: 'Suara AI', text: 'Membacakan naskahmu dengan 10 pilihan suara buatan, bahasa Indonesia dan Inggris. Boleh untuk video yang menghasilkan uang.', note: 'Penonton harus diberi tahu bahwa suaranya buatan AI, misalnya di deskripsi video.',
    license: 'OpenRAIL-M (Supertonic 3), boleh komersial dengan batasan pemakaian', licenseUrl: 'https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE', source: 'huggingface.co (Supertone), pypi.org', bytes: total(SUPERTONIC_FILES) + 30e6, disk: total(SUPERTONIC_FILES) + 90e6, script: 'setup-voices.ts', ready: () => supertonicReady() && existsSync(PYTHON),
  },
  {
    id: 'matte', name: 'Penghapus latar', text: 'Mengganti latar di belakang orang atau benda, tanpa layar hijau.',
    license: 'MIT, bebas dipakai termasuk untuk video komersial', source: 'huggingface.co (Longpipe, BiRefNet), pypi.org', bytes: total(MATTE_FILES) + 95e6, disk: total(MATTE_FILES) + 420e6, script: 'setup-matte.ts', ready: matteReady,
  },
  {
    id: 'translate', name: 'Penerjemah teks', text: 'Menerjemahkan teks otomatis Indonesia ke Inggris dan sebaliknya, di komputer ini.',
    license: 'Apache 2.0 dan MIT, bebas dipakai termasuk untuk video komersial', source: 'huggingface.co (Tencent), github.com (llama.cpp)', bytes: TRANSLATE_MODEL.size + TRANSLATE_ENGINE.size, disk: 1.5e9, script: 'setup-translate.ts', ready: translateReady, offered: () => process.platform === 'win32',
  },
  {
    id: 'tts', name: 'Suara AI Piper', text: 'Suara tambahan yang lebih cepat dibuat, untuk komputer yang lambat.', note: 'Suara Indonesianya hanya untuk karya non-komersial. Suara Inggrisnya bebas dipakai.',
    license: 'Piper (GPL 3), suara Indonesia CC BY-NC-SA 4.0', source: 'huggingface.co, pypi.org', bytes: 200e6, disk: 420e6, script: 'setup-tts.ts', ready: piperReady,
  },
  {
    id: 'vision', name: 'Pelacak objek dan wajah', text: 'Kamera mengikuti orang atau benda, dan sensor yang mengikuti wajah.',
    license: 'Apache 2.0 dan MIT, bebas dipakai termasuk untuk video komersial', source: 'huggingface.co (OpenCV), pypi.org', bytes: total(MODELS) + 48e6, disk: 400e6, script: 'setup-vision.ts', ready: visionReady,
  },
  {
    id: 'slowmo', name: 'Gerak lambat lebih halus', text: 'Membuat gambar antara dengan AI saat video dilambatkan. Tanpa ini gerak lambat tetap bisa, dengan cara biasa.',
    license: 'MIT, bebas dipakai termasuk untuk video komersial', source: 'github.com/nihui', bytes: 12.2e6, disk: 18e6, script: 'setup-slowmo.ts', ready: rifeReady,
  },
];

export const listExtras = (): Promise<ExtraInfo[]> => Promise.all(EXTRAS.map(async ({ script: _s, ready, offered, after: _a, ...info }) => ({ ...info, ready: await ready(), offered: offered ? await offered() : true })));

/** Baris "@kemajuan {json}" dari scripts/setup-lib.ts. */
export function readProgress(line: string): { p: number; text: string } | null {
  if (!line.startsWith('@kemajuan ')) return null;
  try { return JSON.parse(line.slice(10)) as { p: number; text: string }; } catch { return null; }
}
/** Hanya proses yang kita nyalakan sendiri, beserta anaknya (pip, FFmpeg). */
const stopTree = (pid: number) => (process.platform === 'win32' ? execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => {}) : process.kill(pid));

export function installExtra(id: string, list = EXTRAS): Job {
  const x = list.find((e) => e.id === id);
  if (!x) throw new UserError('Fitur ini tidak dikenal', 404);
  const running = listJobs().find((j) => j.type === 'install' && (j.result as { extra?: string } | undefined)?.extra === id && (j.status === 'queued' || j.status === 'running'));
  if (running) return running;
  return enqueue('install', `Memasang ${x.name}`, { result: { extra: id } }, async ({ signal, progress }) => {
    const p = spawn(process.execPath, [join(ROOT, 'scripts', x.script)], { cwd: ROOT, env: { ...process.env, WASTRA_TOOLS: TOOLS, WASTRA_BYTES: String(x.bytes) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const stop = () => { if (p.pid) stopTree(p.pid); };
    signal.addEventListener('abort', stop, { once: true });
    process.once('exit', stop);
    let buf = '', log = '';
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => {
      const lines = (buf + d).split(/\r?\n/);
      buf = lines.pop()!;
      for (const l of lines) { const now = readProgress(l); if (now) progress(now.p, now.text); else log = `${log}${l}\n`.slice(-4000); }
    });
    const code = await new Promise<number | null>((res, rej) => { p.on('error', rej); p.on('close', res); });
    process.off('exit', stop);
    if (signal.aborted) throw new UserError('Dibatalkan');
    if (code !== 0) throw new UserError((/GAGAL: ([\s\S]*)/.exec(log + buf)?.[1] ?? log).trim().slice(0, 900) || `Pemasangan berhenti (kode ${code}). Coba lagi; yang sudah terunduh tidak diulang.`);
    await x.after?.();
  });
}
