/**
 * Waktu tiap kata yang diucapkan dalam sebuah rekaman, cukup teliti untuk memotong video di antara dua kata.
 * Whisper besar mengenali kalimatnya, scripts/align_worker.py mencari waktu tiap kata, lalu batasnya digeser
 * ke bagian paling sunyi di dekatnya. Hasilnya disimpan di folder medianya, per 5 menit rekaman.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MediaSpeech, SpokenWord } from '../../shared/speech.ts';
import { alignWords, guessLanguage, voicedRuns, type Lang } from './captions.ts';
import { mediaDir, mediaFile } from './mediadata.ts';
import { ROOT } from './paths.ts';
import { getMedia } from './store.ts';
import { VENV_PYTHON } from './tts.ts';
import type { Span } from './vad.ts';
import { ALIGN_MODEL, groupSpans, monoPcm, transcribe, type Language, type Transcript } from './whisper.ts';

const RATE = 16000, HOP = 160, PART = 300, PAD = 3, BATCH = 1200;
/** Perhatian model rata-rata mendahului bunyi katanya. */
const LEAD = 0.09;

// ---------- sunyi atau tidak ----------
export interface Level { db: Float32Array; quiet: Uint8Array }
/** Kenyaringan tiap 10 ms (tanpa gemuruh) dan apakah bagian itu sunyi atau di luar ucapan. */
export function levelOf(pcm: Float32Array, spans: readonly Span[]): Level {
  const n = Math.ceil(pcm.length / HOP), db = new Float32Array(n), quiet = new Uint8Array(n).fill(1), k = Math.exp((-2 * Math.PI * 180) / RATE);
  let x1 = 0, y1 = 0, z1 = 0, y0 = 0;
  for (let f = 0, i = 0; f < n; f++) {
    let sum = 0;
    for (const stop = Math.min(pcm.length, i + HOP); i < stop; i++) {
      const x = pcm[i]!, y = k * (y1 + x - x1), z = k * (z1 + y - y0);
      x1 = x; y1 = y; y0 = y; z1 = z;
      sum += z * z;
    }
    db[f] = 10 * Math.log10(sum / HOP + 1e-9);
  }
  for (const s of spans) {
    const a = Math.max(0, Math.floor(s.start * 100)), b = Math.min(n, Math.ceil(s.end * 100)), sorted = db.slice(a, b).sort(), loud = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
    // Batas sunyi mengikuti derau di sekitar ucapan ini; rekaman ramai punya lantai yang tinggi.
    const near = db.slice(Math.max(0, a - 100), Math.min(n, b + 100)).sort(), floor = Math.max(loud - 45, near[Math.floor(near.length * 0.06)] ?? 0), limit = floor + Math.max(3, 0.3 * (loud - floor));
    for (let i = a; i < b; i++) quiet[i] = db[i]! < limit ? 1 : 0;
  }
  return { db, quiet };
}
const runsOf = (quiet: Uint8Array, from: number, to: number, min: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = Math.max(0, from); i < Math.min(quiet.length, to);) {
    if (!quiet[i]) { i++; continue; }
    const a = i;
    while (i < Math.min(quiet.length, to) && quiet[i]) i++;
    if (i - a >= min) out.push([a, i]);
  }
  return out;
};

/** Kata yang diawali/diakhiri bunyi letup punya sunyi pendek di tepinya; pada kata lain sunyi pendek berarti letupan di TENGAH kata. */
const popsAtStart = (w: string) => /^[^\p{L}\p{N}]*[ptkbdgcjq\d]/iu.test(w), popsAtEnd = (w: string) => /[ptkbdgcq\d][^\p{L}\p{N}]*$/iu.test(w);
const letters = (w: string) => Math.max(1.5, w.replace(/[^\p{L}\p{N}]/gu, '').length + 2 * (w.match(/\d/g)?.length ?? 0));

interface Joint { x: number; y: number; cost: number }
/**
 * Rapikan waktu mentah (detik, mulai tiap kata) dalam jendela [from, to). Semua batas dipilih bersama-sama: dekat dengan perkiraan,
 * jatuh di bagian sunyi, panjang kata masuk akal, dan tidak ada jeda di tengah kata.
 * `sounds` = bunyi orang yang bukan bagian kata mana pun, misalnya "eee" yang tidak ditulis oleh pengenal ucapan.
 */
export function refineWords(texts: readonly string[], starts: readonly number[], from: number, to: number, level: Level): { words: SpokenWord[]; sounds: Span[] } {
  const n = texts.length, { db, quiet } = level, begin = Math.max(0, Math.round(from * 100)), end = Math.min(quiet.length, Math.round(to * 100));
  if (!n || end - begin < 5) return { words: [], sounds: [] };
  const guess = starts.map((s, i) => Math.min(end - 1, Math.max(begin, Math.round((s + (i ? LEAD : 0)) * 100))));
  const runs = runsOf(quiet, begin, end, 4), voiced = new Uint32Array(end + 1);
  for (let i = begin; i < end; i++) voiced[i + 1] = voiced[i]! + (quiet[i] ? 0 : 1);
  const pace = voiced[end]! / texts.reduce((t, w) => t + letters(w), 0);
  const lull = (k: number) => { let t = 0; for (let i = k - 6; i <= k + 6; i++) t += db[Math.min(end - 1, Math.max(begin, i))]!; return Math.min(1.5, Math.max(0, t / 13 - db[k]!) / 8); };

  const joints: Joint[][] = guess.map((b, i) => {
    const list: Joint[] = [], away = (x: number, y: number) => (b < x ? x - b : b > y ? b - y : 0), first = !i, spread = first ? 18 : 8, soft = first || popsAtStart(texts[i]!) || popsAtEnd(texts[i - 1]!);
    for (const [x, y] of runs) {
      const d = away(x, y), size = y - x;
      if (d > (first ? 60 : 32) || y >= end) continue;
      list.push({ x, y, cost: d ** 2 / (2 * spread ** 2) - (size >= 18 ? 5 : size >= 12 ? 3 : soft ? 1.6 : -0.8) });
    }
    if (first) list.push({ x: begin, y: b, cost: ((b - begin) / 25) ** 2 });
    else for (let k = Math.max(begin + 1, b - 14); k <= Math.min(end - 2, b + 14); k++) if (!quiet[k] && db[k]! <= db[k - 1]! && db[k]! <= db[k + 1]!) list.push({ x: k, y: k, cost: (k - b) ** 2 / 128 - lull(k) / 2 });
    if (!list.length) list.push({ x: b, y: b, cost: 0 });
    return list;
  });
  /** Harga kata i bila terbentang dari a sampai b. */
  const span = (i: number, a: number, b: number): number => {
    if (b - a < 4) return 50 + (4 - (b - a));
    let stop = b, cost = 0;
    for (const [x, y] of runs) { if (x < a + 6 || y > b) continue; if (y - x >= 18) { stop = x; cost += 2 + (voiced[b]! - voiced[y]!) / 8; break; } if (y - x >= 11) cost += (y - x - 9) / 3; }
    return cost + Math.log(Math.max(3, stop - a) / (pace * letters(texts[i]!))) ** 2 * 3.5;
  };
  const best: { cost: number; back: number }[][] = [joints[0]!.map((j) => ({ cost: j.cost, back: -1 }))];
  for (let i = 1; i < n; i++) best.push(joints[i]!.map((j) => {
    let cost = Infinity, back = 0;
    joints[i - 1]!.forEach((p, k) => { const c = best[i - 1]![k]!.cost + span(i - 1, p.y, j.x); if (c < cost) { cost = c; back = k; } });
    return { cost: cost + j.cost, back };
  }));
  let at = 0, low = Infinity;
  joints[n - 1]!.forEach((p, k) => { const c = best[n - 1]![k]!.cost + span(n - 1, p.y, end); if (c < low) { low = c; at = k; } });
  const cut: Joint[] = [];
  for (let i = n - 1; i >= 0; i--) { cut[i] = joints[i]![at]!; at = best[i]![at]!.back; }

  const words: SpokenWord[] = [], sounds: Span[] = [];
  const leftover = (a: number, b: number) => { let s = a; for (const [x, y] of [...runsOf(quiet, a, b, 12), [b, b]]) { if (x! - s >= 14) sounds.push({ start: s / 100, end: x! / 100 }); s = y!; } };
  leftover(begin, cut[0]!.y);
  for (let i = 0; i < n; i++) {
    const a = cut[i]!.y, limit = i + 1 < n ? cut[i + 1]!.x : end, gap = runsOf(quiet, a + 6, limit, 18)[0];
    let b = Math.max(a + 3, limit);
    // Sunyi panjang di dalam "kata" berarti katanya sudah selesai; bunyi sesudahnya milik yang lain.
    if (gap) { b = gap[0]; leftover(gap[1], limit); } else while (b > a + 5 && quiet[b - 1]) b--;
    words.push({ text: texts[i]!, start: a / 100, end: b / 100 });
  }
  return { words, sounds };
}

// ---------- mencari waktu kata ----------
interface Piece { pcm: Float32Array; lang: Lang; words: string[] }
/** Mulai tiap kata, dalam detik sejak awal potongan. null = alat penyelarasnya belum terpasang atau gagal. */
async function wordStarts(pieces: readonly Piece[], signal?: AbortSignal, onPiece?: (i: number) => void): Promise<number[][] | null> {
  if (!existsSync(ALIGN_MODEL) || !existsSync(VENV_PYTHON)) return null;
  const p = spawn(VENV_PYTHON, ['-I', '-X', 'utf8', join(ROOT, 'scripts', 'align_worker.py'), ALIGN_MODEL], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  const out: number[][] = [];
  let text = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => {
    const lines = (text + d).split('\n');
    text = lines.pop()!;
    for (const l of lines) { const r = JSON.parse(l) as { i: number; words: number[] }; out[r.i] = r.words; onPiece?.(r.i); }
  });
  p.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-2000)));
  p.stdin.on('error', () => {});
  p.stdin.write(`${JSON.stringify(pieces.map((x) => ({ samples: x.pcm.length, lang: x.lang, words: x.words })))}\n`);
  for (const x of pieces) p.stdin.write(new Uint8Array(x.pcm.buffer, x.pcm.byteOffset, x.pcm.byteLength));
  p.stdin.end();
  const code = await new Promise<number | null>((res, rej) => { p.on('error', rej); p.on('close', res); });
  if (code === 0 && out.length === pieces.length) return out;
  console.error('[waktu kata]', err.trim().split('\n').at(-1) ?? `kode ${code}`);
  return null;
}

/** Kata dan bunyi dari satu atau beberapa potongan audio mono 16 kHz. */
export async function listen(pcms: readonly Float32Array[], language: Language, o: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<MediaSpeech[]> {
  const heard = await transcribe(pcms, language, { signal: o.signal, onProgress: (p) => o.onProgress?.(p * 0.75) });
  const pieces: (Piece & { src: number; from: number; to: number })[] = [], levels = heard.map((t, i) => levelOf(pcms[i]!, t.spans)), mute: Span[][] = pcms.map(() => []);
  heard.forEach((t: Transcript, src) => {
    const lang = language === 'auto' ? guessLanguage(t.said.map((s) => s.text).join(' ')) : language;
    for (const g of groupSpans(t.spans)) {
      const words = t.said.filter((s) => (s.start + s.end) / 2 >= g.start && (s.start + s.end) / 2 < g.end).flatMap((s) => s.text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)));
      if (words.length) pieces.push({ src, from: g.start, to: g.end, lang, words, pcm: pcms[src]!.slice(Math.round(g.start * RATE), Math.round(g.end * RATE)) });
      // Ada suara orang tetapi tidak dikenali: tetap dicatat supaya tidak dikira jeda.
      else mute[src]!.push(...t.spans.filter((s) => s.start >= g.start - 0.01 && s.end <= g.end + 0.01 && s.end - s.start >= 0.2).map((s) => ({ start: s.start, end: s.end })));
    }
  });
  const starts = pieces.length ? await wordStarts(pieces, o.signal, (i) => o.onProgress?.(0.75 + (0.25 * (i + 1)) / pieces.length)) : [];
  const out: MediaSpeech[] = pcms.map((_, i) => ({ words: [], sounds: mute[i]!, exact: starts !== null }));
  pieces.forEach((p, i) => {
    const rough = starts?.[i] ?? alignWords(p.words, 0, p.to - p.from, p.lang, voicedRuns(p.pcm, RATE, 0, p.to - p.from)).map((w) => w.start - LEAD);
    const r = refineWords(p.words, rough.map((s) => s + p.from), p.from, p.to, levels[p.src]!);
    out[p.src]!.words.push(...r.words);
    out[p.src]!.sounds.push(...r.sounds);
  });
  for (const o of out) o.sounds.sort((a, b) => a.start - b.start);
  return out;
}

// ---------- simpanan per media ----------
interface Stored { v: number; parts: Record<string, MediaSpeech> }
const VERSION = 1;
const fileOf = (id: string, language: Language) => mediaFile(id, `words-${language}.json`);
function read(id: string, language: Language): Stored {
  try { const s = JSON.parse(readFileSync(fileOf(id, language), 'utf8')) as Stored; if (s.v === VERSION) return s; } catch { /* belum ada */ }
  return { v: VERSION, parts: {} };
}
const partsFor = (ranges: readonly [number, number][]) => [...new Set(ranges.flatMap(([a, b]) => { const out: number[] = []; for (let k = Math.floor(a / PART); k * PART < b - 0.01; k++) out.push(k); return out; }))].sort((a, b) => a - b);

/** Kata yang sudah tersimpan untuk bagian-bagian ini, dan berapa detik yang belum pernah didengarkan. */
export function knownSpeech(id: string, ranges: readonly [number, number][], language: Language): MediaSpeech & { missing: number } {
  const s = read(id, language), m = getMedia(id), all = partsFor(ranges).map((k) => ({ k, part: s.parts[k] })), found = all.flatMap((x) => (x.part ? [x.part] : []));
  return {
    words: found.flatMap((p) => p.words), sounds: found.flatMap((p) => p.sounds), exact: found.every((p) => p.exact),
    missing: all.reduce((t, x) => t + (x.part ? 0 : Math.min(PART, m.duration - x.k * PART)), 0),
  };
}
/** Dengarkan bagian yang belum tersimpan. */
export async function learnSpeech(need: readonly { id: string; ranges: [number, number][] }[], language: Language, o: { signal: AbortSignal; progress: (p: number, message?: string) => void }): Promise<void> {
  const todo = need.flatMap(({ id, ranges }) => { const s = read(id, language), m = getMedia(id); return partsFor(ranges).filter((k) => !s.parts[k]).map((k) => ({ id, k, from: Math.max(0, k * PART - PAD), to: Math.min(m.duration, (k + 1) * PART + PAD) })); });
  const total = todo.reduce((t, x) => t + x.to - x.from, 0);
  let done = 0;
  while (todo.length) {
    const batch = [todo.shift()!];
    let size = batch[0]!.to - batch[0]!.from;
    while (todo.length && size + todo[0]!.to - todo[0]!.from <= BATCH) { size += todo[0]!.to - todo[0]!.from; batch.push(todo.shift()!); }
    const pcms: Float32Array[] = [];
    for (const b of batch) pcms.push(await monoPcm(mediaFile(b.id, 'audio.m4a'), b.from, b.to - b.from, o.signal));
    const found = await listen(pcms, language, { signal: o.signal, onProgress: (p) => o.progress((done + p * size) / total, 'Mendengarkan ucapan') });
    batch.forEach((b, i) => {
      // Tiap kata dimiliki satu bagian saja, yaitu tempat titik tengahnya berada.
      const mine = <T extends Span>(x: T): T[] => { const s = Math.round((x.start + b.from) * 1000) / 1000, e = Math.round((x.end + b.from) * 1000) / 1000, k = Math.floor((s + e) / 2 / PART); return k === b.k ? [{ ...x, start: s, end: e }] : []; };
      if (!existsSync(mediaDir(b.id))) return;
      const s = read(b.id, language), file = fileOf(b.id, language);
      s.parts[b.k] = { words: found[i]!.words.flatMap(mine), sounds: found[i]!.sounds.flatMap(mine), exact: found[i]!.exact };
      writeFileSync(`${file}.tmp`, JSON.stringify(s));
      renameSync(`${file}.tmp`, file);
    });
    done += size;
  }
}
