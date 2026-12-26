/**
 * Menerjemahkan teks Indonesia <-> Inggris di komputer ini memakai Hy-MT3 lewat llama.cpp.
 * Beberapa teks berurutan diterjemahkan sekaligus supaya kalimat yang terpotong tetap nyambung; jumlah barisnya diperiksa,
 * jadi tiap terjemahan selalu kembali ke teks (dan waktu) asalnya.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { cpus } from 'node:os';
import { join } from 'node:path';
import type { Lang } from './captions.ts';
import { UserError } from './errors.ts';
import { plainIndonesian } from './slang.ts';
import { TRANSLATE_DIR, TRANSLATE_HINT, TRANSLATE_MODEL, TRANSLATE_PROGRAM, translateReady } from './translate-models.ts';

const NAME: Record<Lang, string> = { id: 'Indonesian', en: 'English' };
/** Banyaknya teks dan huruf per permintaan: cukup panjang untuk konteks, cukup pendek supaya barisnya tidak tertukar. */
const LINES = 16, CHARS = 1100;
const ENDS = /[.!?…]["”’)]?$/;
export type Ask = (prompt: string, maxTokens: number) => Promise<string>;
export interface Run { signal?: AbortSignal; onProgress?: (part: number) => void }

/** Kelompok teks berurutan; sebisa mungkin berhenti di akhir kalimat. */
export function groupLines(texts: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  for (let from = 0; from < texts.length;) {
    let to = from, chars = 0, stop = 0;
    while (to < texts.length && to - from < LINES && (to === from || chars + texts[to]!.length <= CHARS)) { chars += texts[to]!.length; to++; if (ENDS.test(texts[to - 1]!.trim())) stop = to; }
    if (to < texts.length && stop > from + LINES / 3) to = stop;
    out.push([from, to]);
    from = to;
  }
  return out;
}
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Model kecil kadang mengulang-ulang satu kata; terjemahan yang jauh lebih panjang dari aslinya dianggap gagal. */
const sane = (from: string, to: string) => to.length > 0 && to.length <= from.length * 3 + 40;

/** Kata yang tidak enak berada di ujung baris. */
const HANG = /^(di|ke|yang|dan|dari|untuk|dengan|atau|pada|para|si|the|a|an|to|of|and|or|in|on|at|for|with|is|are|my|your|our)$/i;
/** Bagi satu kalimat ke n baris, sebanding panjang baris aslinya. null = katanya terlalu sedikit. */
export function spread(text: string, like: readonly string[]): string[] | null {
  const words = text.split(/\s+/).filter(Boolean), n = like.length, sum = like.reduce((s, x) => s + x.length, 0);
  if (words.length < n) return null;
  const ends: number[] = []; let len = 0; for (const w of words) ends.push((len += w.length + 1));
  const out: string[] = []; let from = 0, goal = 0;
  for (let i = 0; i < n; i++) {
    goal += (like[i]!.length / sum) * len;
    let to = words.length;
    if (i < n - 1) {
      let cost = Infinity;
      for (let k = from + 1; k <= words.length - (n - 1 - i); k++) { const c = Math.abs(ends[k - 1]! - goal) + (HANG.test(words[k - 1]!) ? 5 : 0) - (/[,;:.!?]$/.test(words[k - 1]!) ? 4 : 0); if (c < cost) { cost = c; to = k; } }
    }
    out.push(words.slice(from, to).join(' '));
    from = to;
  }
  return out;
}
const SEP = ' || ';
/**
 * Terjemahkan sekelompok baris yang berurutan. Pembatasnya harus kembali sama banyak; bila tidak, kelompoknya dibagi di akhir kalimat,
 * dan satu kalimat yang tetap gagal diterjemahkan utuh lalu dibagi ke baris-barisnya.
 */
export async function translateLines(lines: readonly string[], to: Lang, ask: Ask): Promise<string[]> {
  const src = lines.map((l) => { const t = tidy(l).replace(/\|/g, '/'); return to === 'en' ? plainIndonesian(t) : t; });
  if (!src.length) return [];
  if (!src.some((s) => /\p{L}/u.test(s))) return lines.map(tidy);
  const budget = Math.min(3500, 80 + Math.ceil(src.join(SEP).length * 0.9)), plain = async (text: string) => tidy(await ask(`Translate the following text into ${NAME[to]}. Note that you should only output the translated result without any additional explanation:\n\n${text}`, budget));
  if (src.length === 1) { const got = await plain(src[0]!); return [sane(src[0]!, got) ? got : tidy(lines[0]!)]; }
  const got = (await ask(`Please accurately translate the following text into ${NAME[to]}.\nYou must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, or translate these symbols, and pay close attention to their placement.\n\n${src.join(SEP)}`, budget)).split('||').map(tidy);
  if (got.length === src.length && got.every((g, i) => sane(src[i]!, g))) return got;
  const half = src.length / 2, ends = src.flatMap((s, i) => (i < src.length - 1 && ENDS.test(s) ? [i + 1] : [])), cut = ends.sort((a, b) => Math.abs(a - half) - Math.abs(b - half))[0];
  if (cut === undefined) {
    const whole = src.join(' '), got = await plain(whole), parts = sane(whole, got) ? spread(got, src) : null;
    if (parts) return parts;
  }
  const at = cut ?? Math.ceil(half);
  return [...await translateLines(lines.slice(0, at), to, ask), ...await translateLines(lines.slice(at), to, ask)];
}

const freePort = () => new Promise<number>((resolve, reject) => { const s = createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });
interface Engine { ask: Ask; stop: () => void }
/** Model dimuat hanya selama menerjemahkan. Proses anak ikut berakhir bersama aplikasi, dan hanya menerima permintaan dengan kunci acak ini. */
async function start(signal: AbortSignal | undefined, gpu: boolean): Promise<Engine> {
  const port = await freePort(), key = randomBytes(24).toString('hex'), at = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(TRANSLATE_PROGRAM, ['-m', join(TRANSLATE_DIR, TRANSLATE_MODEL.name), '--host', '127.0.0.1', '--port', String(port), '-c', '8192', '-np', '1', '--cache-ram', '0', '--no-ui', '--no-slots', '--offline',
    '-t', String(Math.max(2, Math.floor(cpus().length / 2))), ...(gpu ? [] : ['--device', 'none'])], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LLAMA_API_KEY: key } });
  let log = '', over = false;
  child.stderr!.on('data', (d) => { log = (log + d).slice(-3000); });
  const stop = () => { over = true; signal?.removeEventListener('abort', stop); process.off('exit', stop); child.kill(); };
  child.on('error', (e) => { over = true; log += e.message; });
  child.on('exit', () => { over = true; });
  signal?.addEventListener('abort', stop, { once: true });
  process.on('exit', stop);
  for (const until = Date.now() + 180_000; ; await new Promise((r) => setTimeout(r, 200))) {
    if (signal?.aborted) { stop(); throw new Error('Dibatalkan'); }
    if (over || Date.now() > until) { stop(); throw new Error(`Penerjemah gagal menyala: ${log.trim().slice(-400)}`); }
    try { if ((await fetch(`${at}/health`)).ok) break; } catch { /* model masih dimuat */ }
  }
  const ask: Ask = async (prompt, maxTokens) => {
    const r = await fetch(`${at}/v1/chat/completions`, {
      method: 'POST', signal: signal ?? null, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      // Suhu 0: kalimat yang sama selalu diterjemahkan sama.
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], temperature: 0, repeat_penalty: 1.05, max_tokens: maxTokens }),
    });
    if (!r.ok) throw new Error(`Penerjemah menolak permintaan (${r.status}): ${(await r.text()).slice(0, 200)}`);
    return ((await r.json()) as { choices: { message: { content: string } }[] }).choices[0]!.message.content;
  };
  return { ask, stop };
}

/** Terjemahkan daftar teks ke bahasa `to`; hasilnya sebanyak dan seurutan masukannya. */
export async function translateTexts(texts: readonly string[], to: Lang, o: Run = {}): Promise<string[]> {
  if (!translateReady()) throw new UserError(TRANSLATE_HINT, 503, 'translate');
  if (!texts.length) return [];
  const groups = groupLines(texts), out: string[] = [], total = texts.reduce((s, t) => s + t.length + 5, 0);
  let engine = await start(o.signal, true).catch((e) => { if (o.signal?.aborted) throw e; return null; });
  // Driver GPU lama bisa membuat versi Vulkan gagal; prosesor selalu bisa, hanya lebih lambat.
  let gpu = !!engine, done = 0;
  engine ??= await start(o.signal, false);
  try {
    for (const [a, b] of groups) {
      const part = texts.slice(a, b);
      try { out.push(...await translateLines(part, to, engine.ask)); } catch (e) {
        if (!gpu || o.signal?.aborted) throw e;
        gpu = false;
        engine.stop();
        engine = await start(o.signal, false);
        out.push(...await translateLines(part, to, engine.ask));
      }
      done += part.reduce((s, t) => s + t.length + 5, 0);
      o.onProgress?.(done / total);
    }
  } finally { engine.stop(); }
  return out;
}
